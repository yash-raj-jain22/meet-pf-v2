import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import {
  EmailLog,
  MeetingReminder,
  ScheduledMeeting,
  User,
} from '../database/models/index.js';
import { emitToUser, hasConnectedUserSockets } from '../socket/emitter.js';
import { WORKER_ID } from './jobQueueService.js';
import { createNotification } from './notificationService.js';
import { getRawReminderConfig } from './reminderConfigService.js';
import { renderTemplateByKey } from './email/emailTemplateService.js';
import { buildMeetingReminderEmail, sendEmail } from './emailService.js';
import {
  formatDateTimeInZone,
  formatReminderOffsetLabel,
  normalizeTimeZone,
} from '../utils/timezone.js';

const REMINDER_LEASE_MS = 2 * 60 * 1000;

function renderSimpleTemplate(tpl, vars) {
  return String(tpl || '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k) =>
    vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : ''
  );
}

/**
 * Resolves the effective reminder timings and enabled channels for a specific recipient,
 * enforcing priority:
 *   1. Admin global reminder policy (enable/disable system, channels, available timings)
 *   2. User personal preferences (channel opt-outs, meetingRemindersEnabled, default timings, timezone)
 *   3. Meeting-specific override (`mode`: 'disabled' | 'custom' | 'default')
 */
export function resolveEffectiveRecipientSchedule({
  scheduled,
  user = null,
  recipientEmail = '',
  adminCfg,
}) {
  if (!adminCfg?.enabled || !scheduled || scheduled.status !== 'upcoming') {
    return { enabled: false, timings: [], channels: [], timezone: 'UTC' };
  }

  const meetingMode =
    scheduled.reminderConfig?.mode ||
    (scheduled.reminderMinutesBefore === 0 ? 'disabled' : 'default');

  if (meetingMode === 'disabled') {
    return { enabled: false, timings: [], channels: [], timezone: 'UTC' };
  }

  const notifPrefs = user?.preferences?.notifications || null;
  if (notifPrefs && notifPrefs.meetingRemindersEnabled === false) {
    return { enabled: false, timings: [], channels: [], timezone: 'UTC' };
  }

  const allowedSet = new Set(adminCfg.availableTimings || [15]);
  let resolvedTimings = [];

  if (meetingMode === 'custom') {
    const customList = Array.isArray(scheduled.reminderConfig?.timings) &&
      scheduled.reminderConfig.timings.length > 0
      ? scheduled.reminderConfig.timings
      : scheduled.reminderMinutesBefore > 0
        ? [scheduled.reminderMinutesBefore]
        : [];
    resolvedTimings = customList
      .map((n) => Math.round(Number(n)))
      .filter((n) => Number.isFinite(n) && n >= 1 && (allowedSet.size === 0 || allowedSet.has(n)));
  } else {
    const userTimings = Array.isArray(notifPrefs?.reminderTimings) &&
      notifPrefs.reminderTimings.length > 0
      ? notifPrefs.reminderTimings
      : adminCfg.defaultTimings;
    const filtered = userTimings
      .map((n) => Math.round(Number(n)))
      .filter((n) => Number.isFinite(n) && n >= 1 && (allowedSet.size === 0 || allowedSet.has(n)));
    resolvedTimings = filtered.length > 0 ? filtered : [...(adminCfg.defaultTimings || [15])];
  }

  resolvedTimings = [...new Set(resolvedTimings)].sort((a, b) => b - a);
  if (!resolvedTimings.length) {
    return { enabled: false, timings: [], channels: [], timezone: 'UTC' };
  }

  const meetingChannels = scheduled.reminderConfig?.channels || {
    email: true,
    inApp: true,
    browser: true,
  };
  const allowEmailMeeting = meetingMode === 'custom' ? meetingChannels.email !== false : true;
  const allowInAppMeeting = meetingMode === 'custom' ? meetingChannels.inApp !== false : true;
  const allowBrowserMeeting = meetingMode === 'custom' ? meetingChannels.browser !== false : true;

  const channels = [];
  if (
    adminCfg.channels?.email !== false &&
    allowEmailMeeting &&
    recipientEmail &&
    (!notifPrefs || notifPrefs.emailEnabled !== false)
  ) {
    channels.push('email');
  }
  if (
    adminCfg.channels?.inApp !== false &&
    allowInAppMeeting &&
    user?._id &&
    (!notifPrefs || notifPrefs.inAppEnabled !== false)
  ) {
    channels.push('in_app');
  }
  if (
    adminCfg.channels?.browser !== false &&
    allowBrowserMeeting &&
    user?._id &&
    Boolean(notifPrefs?.browserNotifications || notifPrefs?.desktopNotifications)
  ) {
    channels.push('browser');
  }

  const timezone = normalizeTimeZone(
    notifPrefs?.timezone && notifPrefs.timezone !== 'UTC'
      ? notifPrefs.timezone
      : scheduled.timezone || notifPrefs?.timezone || 'UTC',
    'UTC'
  );

  return {
    enabled: channels.length > 0,
    timings: resolvedTimings,
    channels,
    timezone,
  };
}

/**
 * Synchronizes persistent MeetingReminder documents for a ScheduledMeeting.
 * - Cancels obsolete pending/processing reminders when meeting is cancelled, rescheduled,
 *   invitees are removed, or reminder settings change.
 * - Creates/reactivates future reminders idempotently without duplicating delivered alerts.
 */
export async function syncMeetingReminders(
  scheduled,
  { cancelReason = 'meeting_updated', now = new Date() } = {}
) {
  if (mongoose.connection.readyState !== 1 || !scheduled?._id) {
    return { scheduledCount: 0, cancelledCount: 0 };
  }

  if (scheduled.status !== 'upcoming') {
    const res = await MeetingReminder.updateMany(
      {
        scheduledMeetingId: scheduled._id,
        status: { $in: ['pending', 'processing'] },
      },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: now,
          cancelReason: scheduled.status === 'cancelled' ? 'meeting_cancelled' : cancelReason,
          leaseExpiresAt: null,
          nextRetryAt: null,
        },
      }
    );
    return { scheduledCount: 0, cancelledCount: res.modifiedCount || 0 };
  }

  const adminCfg = await getRawReminderConfig();
  const host = await User.findById(scheduled.hostId).select(
    'name email preferences.notifications'
  );
  if (!host) {
    return { scheduledCount: 0, cancelledCount: 0 };
  }

  const inviteeEmails = [
    ...new Set(
      (scheduled.invitees || [])
        .map((i) => String(i.email || '').trim().toLowerCase())
        .filter((e) => e && e !== String(host.email || '').toLowerCase())
    ),
  ];
  const inviteeUsers = inviteeEmails.length
    ? await User.find({ email: { $in: inviteeEmails } }).select(
        'name email preferences.notifications'
      )
    : [];
  const inviteeUserMap = new Map(
    inviteeUsers.map((u) => [String(u.email).toLowerCase(), u])
  );
  const inviteeNameMap = new Map(
    (scheduled.invitees || []).map((i) => [
      String(i.email || '').toLowerCase(),
      i.name || '',
    ])
  );

  const recipients = [
    {
      role: 'host',
      user: host,
      email: String(host.email || '').toLowerCase(),
      name: host.name || host.email,
      key: `u:${host._id}`,
    },
    ...inviteeEmails.map((email) => {
      const u = inviteeUserMap.get(email) || null;
      return {
        role: 'invitee',
        user: u,
        email,
        name: u?.name || inviteeNameMap.get(email) || email.split('@')[0],
        key: u ? `u:${u._id}` : `e:${email}`,
      };
    }),
  ];

  const startMs = new Date(scheduled.startTime).getTime();
  const desiredEntries = [];

  for (const r of recipients) {
    const plan = resolveEffectiveRecipientSchedule({
      scheduled,
      user: r.user,
      recipientEmail: r.email,
      adminCfg,
    });
    if (!plan.enabled) continue;

    for (const minutesBefore of plan.timings) {
      const scheduledFor = new Date(startMs - minutesBefore * 60_000);
      // Do not schedule reminders for windows that have already passed (> 60s old)
      if (scheduledFor.getTime() < now.getTime() - 60_000) {
        continue;
      }

      for (const channel of plan.channels) {
        const idempotencyKey = `rem:${scheduled._id}:${startMs}:${r.key}:${channel}:${minutesBefore}`;
        desiredEntries.push({
          idempotencyKey,
          doc: {
            scheduledMeetingId: scheduled._id,
            meetingCode: scheduled.meetingCode,
            meetingTitle: scheduled.title,
            meetingStartTime: scheduled.startTime,
            meetingEndTime: scheduled.endTime,
            userId: r.user?._id || null,
            recipientEmail: r.email,
            recipientName: r.name,
            recipientRole: r.role,
            recipientTimezone: plan.timezone,
            minutesBefore,
            channel,
            scheduledFor,
            maxAttempts: adminCfg.maxRetryAttempts,
            idempotencyKey,
          },
        });
      }
    }
  }

  const desiredKeys = desiredEntries.map((d) => d.idempotencyKey);

  // Cancel any obsolete pending/processing reminders (rescheduled, disabled, removed invitee, timing edit)
  const cancelRes = await MeetingReminder.updateMany(
    {
      scheduledMeetingId: scheduled._id,
      status: { $in: ['pending', 'processing'] },
      ...(desiredKeys.length ? { idempotencyKey: { $nin: desiredKeys } } : {}),
    },
    {
      $set: {
        status: 'cancelled',
        cancelledAt: now,
        cancelReason,
        leaseExpiresAt: null,
        nextRetryAt: null,
      },
    }
  );

  let scheduledCount = 0;
  for (const { idempotencyKey, doc } of desiredEntries) {
    const existing = await MeetingReminder.findOne({ idempotencyKey });
    if (existing) {
      if (existing.status === 'cancelled') {
        existing.status = 'pending';
        existing.cancelledAt = null;
        existing.cancelReason = '';
        existing.nextRetryAt = null;
        existing.lastError = '';
        existing.scheduledFor = doc.scheduledFor;
        existing.meetingTitle = doc.meetingTitle;
        existing.recipientTimezone = doc.recipientTimezone;
        existing.maxAttempts = doc.maxAttempts;
        await existing.save();
        scheduledCount += 1;
      } else if (existing.status === 'pending') {
        existing.meetingTitle = doc.meetingTitle;
        existing.recipientTimezone = doc.recipientTimezone;
        existing.maxAttempts = doc.maxAttempts;
        await existing.save();
        scheduledCount += 1;
      }
      // Never touch delivered/accepted reminders (idempotency guard)
      continue;
    }

    try {
      await MeetingReminder.create(doc);
      scheduledCount += 1;
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
  }

  return {
    scheduledCount,
    cancelledCount: cancelRes.modifiedCount || 0,
  };
}

/**
 * Synchronizes all upcoming reminders affected when a specific user updates
 * their personal notification or timezone preferences.
 */
export async function syncUserUpcomingReminders(userId) {
  if (mongoose.connection.readyState !== 1 || !userId) return { syncedMeetings: 0 };
  const user = await User.findById(userId).select('email');
  if (!user) return { syncedMeetings: 0 };

  const meetings = await ScheduledMeeting.find({
    status: 'upcoming',
    endTime: { $gte: new Date() },
    $or: [{ hostId: userId }, { 'invitees.email': user.email }],
  }).limit(50);

  for (const sm of meetings) {
    await syncMeetingReminders(sm, { cancelReason: 'user_preferences_updated' }).catch(() => {});
  }
  return { syncedMeetings: meetings.length };
}

export async function claimNextDueReminder(workerId = WORKER_ID, now = new Date()) {
  const leaseUntil = new Date(now.getTime() + REMINDER_LEASE_MS);
  return MeetingReminder.findOneAndUpdate(
    {
      $or: [
        {
          status: 'pending',
          scheduledFor: { $lte: now },
          $or: [{ nextRetryAt: null }, { nextRetryAt: { $lte: now } }],
        },
        {
          status: 'processing',
          leaseExpiresAt: { $lte: now },
        },
      ],
    },
    {
      $set: {
        status: 'processing',
        lockedAt: now,
        lockedBy: workerId,
        leaseExpiresAt: leaseUntil,
        lastAttemptAt: now,
      },
      $inc: { attemptCount: 1 },
    },
    {
      sort: { scheduledFor: 1, createdAt: 1 },
      new: true,
    }
  );
}

async function markReminderCancelled(rem, workerId, reason) {
  return MeetingReminder.findOneAndUpdate(
    { _id: rem._id, lockedBy: workerId },
    {
      $set: {
        status: 'cancelled',
        cancelledAt: new Date(),
        cancelReason: reason,
        leaseExpiresAt: null,
        nextRetryAt: null,
      },
    },
    { new: true }
  );
}

async function handleReminderFailure(rem, workerId, err, adminCfg) {
  const errorMsg = err?.message || String(err);
  const nonRetryableCodes = [
    'EMAIL_RECIPIENT_MISSING',
    'EMAIL_SENDER_UNCONFIGURED',
    'EMAIL_CONFIG_INVALID',
  ];
  const maxAttempts = Math.max(1, adminCfg?.maxRetryAttempts || rem.maxAttempts || 3);
  const canRetry =
    !nonRetryableCodes.includes(err?.code) && rem.attemptCount < maxAttempts;

  if (canRetry) {
    const baseSec = Math.max(10, adminCfg?.retryBackoffSeconds || 60);
    const delaySec = Math.min(3600, baseSec * rem.attemptCount);
    const nextRetryAt = new Date(Date.now() + delaySec * 1000);
    return MeetingReminder.findOneAndUpdate(
      { _id: rem._id, lockedBy: workerId },
      {
        $set: {
          status: 'pending',
          nextRetryAt,
          lastError: errorMsg.slice(0, 500),
          leaseExpiresAt: null,
        },
      },
      { new: true }
    );
  }

  return MeetingReminder.findOneAndUpdate(
    { _id: rem._id, lockedBy: workerId },
    {
      $set: {
        status: 'failed',
        lastError: errorMsg.slice(0, 500),
        leaseExpiresAt: null,
        nextRetryAt: null,
      },
    },
    { new: true }
  );
}

async function executeSingleReminder(rem, workerId, adminCfg) {
  const now = new Date();

  if (!adminCfg.enabled) {
    await markReminderCancelled(rem, workerId, 'disabled_by_admin');
    return { status: 'cancelled', reason: 'disabled_by_admin' };
  }

  if (
    (rem.channel === 'email' && !adminCfg.channels?.email) ||
    (rem.channel === 'in_app' && !adminCfg.channels?.inApp) ||
    (rem.channel === 'browser' && !adminCfg.channels?.browser)
  ) {
    await markReminderCancelled(rem, workerId, 'channel_disabled_by_admin');
    return { status: 'cancelled', reason: 'channel_disabled_by_admin' };
  }

  const scheduled = await ScheduledMeeting.findById(rem.scheduledMeetingId);
  if (!scheduled || scheduled.status !== 'upcoming') {
    await markReminderCancelled(rem, workerId, 'meeting_cancelled_or_inactive');
    return { status: 'cancelled', reason: 'meeting_cancelled_or_inactive' };
  }

  if (new Date(scheduled.endTime).getTime() <= now.getTime()) {
    await markReminderCancelled(rem, workerId, 'meeting_already_ended');
    return { status: 'cancelled', reason: 'meeting_already_ended' };
  }

  const latenessMs = now.getTime() - new Date(rem.scheduledFor).getTime();
  const graceMs = Math.max(0, adminCfg.lateGraceMinutes || 60) * 60_000;
  if (graceMs > 0 && latenessMs > graceMs) {
    await markReminderCancelled(rem, workerId, 'expired_past_grace_window');
    return { status: 'cancelled', reason: 'expired_past_grace_window' };
  }
  const lateRecovery = latenessMs > 2 * 60_000;

  const [host, recipientUser] = await Promise.all([
    User.findById(scheduled.hostId).select('name email'),
    rem.userId
      ? User.findById(rem.userId).select('name email preferences.notifications')
      : null,
  ]);

  if (rem.userId && !recipientUser) {
    await markReminderCancelled(rem, workerId, 'recipient_user_deleted');
    return { status: 'cancelled', reason: 'recipient_user_deleted' };
  }

  if (recipientUser?.preferences?.notifications?.meetingRemindersEnabled === false) {
    await markReminderCancelled(rem, workerId, 'disabled_by_user_preference');
    return { status: 'cancelled', reason: 'disabled_by_user_preference' };
  }

  const timezone = normalizeTimeZone(
    recipientUser?.preferences?.notifications?.timezone &&
      recipientUser.preferences.notifications.timezone !== 'UTC'
      ? recipientUser.preferences.notifications.timezone
      : rem.recipientTimezone || scheduled.timezone || 'UTC',
    'UTC'
  );
  const localDateTime = formatDateTimeInZone(scheduled.startTime, timezone);
  const timingLabel = formatReminderOffsetLabel(rem.minutesBefore);
  const joinUrl = `${env.frontendUrl}/join/${scheduled.meetingCode}`;

  if (rem.channel === 'email') {
    if (recipientUser?.preferences?.notifications?.emailEnabled === false) {
      await markReminderCancelled(rem, workerId, 'email_disabled_by_user');
      return { status: 'cancelled', reason: 'email_disabled_by_user' };
    }

    let emailPayload = null;
    if (adminCfg.emailTemplateKey && adminCfg.emailTemplateKey !== 'builtin_default') {
      try {
        const rendered = await renderTemplateByKey(adminCfg.emailTemplateKey, {
          userName: rem.recipientName || rem.recipientEmail.split('@')[0],
          hostName: host?.name || 'Host',
          meetingTitle: scheduled.title,
          meetingCode: scheduled.meetingCode,
          meetingDate: formatDateTimeInZone(scheduled.startTime, timezone, {
            dateStyle: 'full',
            timeStyle: undefined,
          }),
          meetingTime: formatDateTimeInZone(scheduled.startTime, timezone, {
            dateStyle: undefined,
            timeStyle: 'short',
          }),
          localDateTime,
          timezone,
          timingLabel,
          minutesBefore: rem.minutesBefore,
          meetingUrl: joinUrl,
        });
        emailPayload = {
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          templateKey: adminCfg.emailTemplateKey,
        };
      } catch {
        // fallback safely to built-in layout
      }
    }

    if (!emailPayload) {
      const built = buildMeetingReminderEmail({
        title: scheduled.title,
        hostName: host?.name || 'Host',
        meetingCode: scheduled.meetingCode,
        startTime: scheduled.startTime,
        durationMinutes: scheduled.durationMinutes,
        timezone,
        joinUrl,
        description: scheduled.description,
        minutesBefore: rem.minutesBefore,
      });
      emailPayload = { ...built, templateKey: 'meeting_reminder' };
    }

    const emailRes = await sendEmail({
      to: rem.recipientEmail,
      subject: emailPayload.subject,
      html: emailPayload.html,
      text: emailPayload.text,
      category: 'meeting_reminder',
      priority: 'normal',
      templateKey: emailPayload.templateKey,
      idempotencyKey: rem.idempotencyKey,
    });

    if (emailRes?.skipped) {
      await MeetingReminder.findOneAndUpdate(
        { _id: rem._id, lockedBy: workerId },
        {
          $set: {
            status: 'skipped',
            leaseExpiresAt: null,
            nextRetryAt: null,
            deliveryResult: {
              skippedReason: emailRes.reason || 'SKIPPED',
              lateRecovery,
            },
          },
        }
      );
      return { status: 'skipped', reason: emailRes.reason };
    }

    const logDoc = await EmailLog.findOne({ idempotencyKey: rem.idempotencyKey })
      .select('_id messageId status provider providerResponse')
      .lean();

    const isConfirmedDelivered =
      logDoc?.status === 'delivered' ||
      logDoc?.status === 'opened' ||
      logDoc?.status === 'clicked' ||
      emailRes?.provider === 'custom_test';

    const nextStatus = isConfirmedDelivered ? 'delivered' : 'accepted';
    await MeetingReminder.findOneAndUpdate(
      { _id: rem._id, lockedBy: workerId },
      {
        $set: {
          status: nextStatus,
          ...(nextStatus === 'delivered' ? { deliveredAt: now } : {}),
          lastError: '',
          leaseExpiresAt: null,
          nextRetryAt: null,
          deliveryResult: {
            messageId: emailRes?.messageId || logDoc?.messageId || '',
            emailLogId: logDoc?._id || null,
            provider: emailRes?.provider || logDoc?.provider || 'brevo',
            providerStatus: logDoc?.status || (nextStatus === 'delivered' ? 'delivered' : 'accepted'),
            providerResponse: logDoc?.providerResponse || '',
            lateRecovery,
          },
        },
      }
    );
    return { status: nextStatus, provider: emailRes?.provider || logDoc?.provider };
  }

  if (rem.channel === 'in_app') {
    if (recipientUser?.preferences?.notifications?.inAppEnabled === false) {
      await markReminderCancelled(rem, workerId, 'in_app_disabled_by_user');
      return { status: 'cancelled', reason: 'in_app_disabled_by_user' };
    }

    const vars = {
      meetingTitle: scheduled.title,
      meetingCode: scheduled.meetingCode,
      localDateTime,
      timezone,
      timingLabel,
      minutesBefore: rem.minutesBefore,
    };
    const title = renderSimpleTemplate(adminCfg.inAppTitleTemplate, vars);
    const body = renderSimpleTemplate(adminCfg.inAppBodyTemplate, vars);

    const notif = await createNotification({
      userId: recipientUser._id,
      type: 'meeting_reminder',
      title,
      body,
      link: `/join/${scheduled.meetingCode}`,
      dedupeKey: rem.idempotencyKey,
      respectPreference: false,
    });

    if (!notif?._id) {
      throw new Error('Failed to persist in-app reminder notification');
    }

    await MeetingReminder.findOneAndUpdate(
      { _id: rem._id, lockedBy: workerId },
      {
        $set: {
          status: 'delivered',
          deliveredAt: now,
          lastError: '',
          leaseExpiresAt: null,
          nextRetryAt: null,
          deliveryResult: {
            notificationId: notif._id,
            provider: 'mongodb_notification',
            providerStatus: 'persisted',
            lateRecovery,
          },
        },
      }
    );
    return { status: 'delivered', channel: 'in_app' };
  }

  if (rem.channel === 'browser') {
    const enabledForUser = Boolean(
      recipientUser?.preferences?.notifications?.browserNotifications ||
        recipientUser?.preferences?.notifications?.desktopNotifications
    );
    if (!enabledForUser) {
      await markReminderCancelled(rem, workerId, 'browser_disabled_by_user');
      return { status: 'cancelled', reason: 'browser_disabled_by_user' };
    }

    const hasSockets = hasConnectedUserSockets(recipientUser._id);
    if (!hasSockets) {
      await MeetingReminder.findOneAndUpdate(
        { _id: rem._id, lockedBy: workerId },
        {
          $set: {
            status: 'skipped',
            leaseExpiresAt: null,
            nextRetryAt: null,
            deliveryResult: {
              provider: 'socket_browser_notification',
              skippedReason: 'USER_OFFLINE_NO_ACTIVE_TAB',
              lateRecovery,
            },
          },
        }
      );
      return { status: 'skipped', reason: 'USER_OFFLINE_NO_ACTIVE_TAB' };
    }

    emitToUser(recipientUser._id, 'reminder:browser_push', {
      reminderId: String(rem._id),
      meetingCode: scheduled.meetingCode,
      title: `Meeting Reminder: ${scheduled.title}`,
      body: `Starts ${timingLabel} at ${localDateTime} (${timezone})`,
      link: `/join/${scheduled.meetingCode}`,
      minutesBefore: rem.minutesBefore,
      startTime: scheduled.startTime,
    });

    await MeetingReminder.findOneAndUpdate(
      { _id: rem._id, lockedBy: workerId },
      {
        $set: {
          status: 'delivered',
          deliveredAt: now,
          lastError: '',
          leaseExpiresAt: null,
          nextRetryAt: null,
          deliveryResult: {
            provider: 'socket_browser_notification',
            providerStatus: 'emitted_to_open_tab',
            lateRecovery,
          },
        },
      }
    );
    return { status: 'delivered', channel: 'browser' };
  }

  return { status: 'skipped' };
}

/**
 * Processes due MeetingReminder records safely using atomic MongoDB claim/leases.
 * Can be called concurrently across multiple workers or external cron triggers without duplicate sends.
 */
export async function processDueReminders({
  limit = null,
  workerId = WORKER_ID,
} = {}) {
  if (mongoose.connection.readyState !== 1) return { processed: 0, results: [] };

  const adminCfg = await getRawReminderConfig();
  const maxBatch = Math.max(1, Number(limit || adminCfg.deliveryBatchLimit || 25));
  const results = [];

  for (let i = 0; i < maxBatch; i += 1) {
    const rem = await claimNextDueReminder(workerId);
    if (!rem) break;

    try {
      const outcome = await executeSingleReminder(rem, workerId, adminCfg);
      results.push({ id: String(rem._id), channel: rem.channel, ...outcome });
    } catch (err) {
      logger.warn(
        { reminderId: String(rem._id), channel: rem.channel, err: err?.message },
        'Reminder delivery attempt failed'
      );
      await handleReminderFailure(rem, workerId, err, adminCfg);
      results.push({ id: String(rem._id), channel: rem.channel, status: 'retry_or_failed', error: err?.message });
    }
  }

  return { processed: results.length, results };
}

export async function cleanupOldReminders() {
  if (mongoose.connection.readyState !== 1) return { deletedCount: 0 };
  const cfg = await getRawReminderConfig();
  const cutoff = new Date(Date.now() - Math.max(1, cfg.retentionDays || 30) * 86400_000);
  const res = await MeetingReminder.deleteMany({
    status: { $in: ['delivered', 'accepted', 'failed', 'cancelled', 'skipped'] },
    updatedAt: { $lt: cutoff },
  });
  return { deletedCount: res.deletedCount || 0 };
}

export async function getAdminReminderMonitoring({
  status = '',
  channel = '',
  meetingCode = '',
  dateFrom = '',
  dateTo = '',
  limit = 40,
} = {}) {
  const match = {};
  if (status) match.status = status;
  if (channel) match.channel = channel;
  if (meetingCode) {
    match.meetingCode = { $regex: String(meetingCode).trim(), $options: 'i' };
  }
  if (dateFrom || dateTo) {
    match.scheduledFor = {};
    if (dateFrom) match.scheduledFor.$gte = new Date(dateFrom);
    if (dateTo) match.scheduledFor.$lte = new Date(dateTo);
  }

  const [grouped, items, nextScheduled, recentFailures] = await Promise.all([
    MeetingReminder.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    MeetingReminder.find(match)
      .sort({ scheduledFor: -1, createdAt: -1 })
      .limit(Math.min(100, Math.max(1, Number(limit) || 40)))
      .lean(),
    MeetingReminder.find({ status: 'pending' })
      .sort({ scheduledFor: 1 })
      .limit(10)
      .lean(),
    MeetingReminder.find({ status: 'failed' })
      .sort({ updatedAt: -1 })
      .limit(15)
      .lean(),
  ]);

  const counts = {
    total: 0,
    pending: 0,
    processing: 0,
    accepted: 0,
    delivered: 0,
    failed: 0,
    cancelled: 0,
    skipped: 0,
  };
  for (const row of grouped) {
    counts[row._id] = row.count;
    counts.total += row.count;
  }

  return {
    counts,
    items,
    nextScheduled,
    recentFailures,
  };
}
