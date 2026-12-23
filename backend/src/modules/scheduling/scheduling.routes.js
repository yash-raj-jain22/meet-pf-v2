import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { ACCESS_POLICY, JOB_TYPE, SCREEN_SHARE_POLICY } from '../../constants/index.js';
import { env } from '../../config/env.js';
import {
  BackgroundJob,
  MeetingInvitation,
  MeetingReminder,
  ScheduledMeeting,
  User,
} from '../../database/models/index.js';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import {
  buildMeetingInviteEmail,
  buildMeetingUpdateEmail,
  buildScheduleConfirmationEmail,
} from '../../services/emailService.js';
import { buildMeetingIcs } from '../../services/icsService.js';
import { enqueueJob } from '../../services/jobQueueService.js';
import { createNotification } from '../../services/notificationService.js';
import { syncMeetingReminders } from '../../services/reminderService.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { randomToken, sha256 } from '../../utils/crypto.js';
import { generateMeetingCode } from '../../utils/meetingCode.js';
import {
  formatDateTimeInZone,
  isValidTimeZone,
  normalizeTimeZone,
  zonedWallTimeToUtcDate,
} from '../../utils/timezone.js';

const inviteeSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  name: z.string().trim().max(80).optional().default(''),
});

const reminderConfigSchema = z.object({
  mode: z.enum(['default', 'custom', 'disabled']).default('default'),
  timings: z.array(z.number().int().min(1).max(10080)).max(6).optional().default([]),
  channels: z
    .object({
      email: z.boolean().optional().default(true),
      inApp: z.boolean().optional().default(true),
      browser: z.boolean().optional().default(true),
    })
    .optional(),
});

const scheduleSchema = z.object({
  title: z.string().trim().min(1).max(140),
  description: z.string().trim().max(2000).optional().default(''),
  startTime: z.string().datetime().optional(),
  localDateTime: z.string().trim().max(40).optional(),
  durationMinutes: z.number().int().min(5).max(1440).default(60),
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .refine((v) => isValidTimeZone(v), 'Invalid timezone')
    .default('UTC'),
  recurrence: z
    .object({
      frequency: z.enum(['none', 'daily', 'weekly', 'monthly', 'custom']).default('none'),
      interval: z.number().int().min(1).max(365).default(1),
      daysOfWeek: z.array(z.number().int().min(0).max(6)).optional().default([]),
      endDate: z.string().datetime().nullable().optional(),
      occurrences: z.number().int().min(1).max(200).nullable().optional(),
    })
    .optional(),
  invitees: z.array(inviteeSchema).max(50).optional().default([]),
  reminderMinutesBefore: z.number().int().min(0).max(10080).optional(),
  reminderConfig: reminderConfigSchema.optional(),
  settings: z
    .object({
      passcode: z.string().trim().max(32).optional(),
      accessPolicy: z.enum(Object.values(ACCESS_POLICY)).default(ACCESS_POLICY.OPEN),
      waitingRoomEnabled: z.boolean().default(false),
      joinBeforeHost: z.boolean().default(true),
      muteOnEntry: z.boolean().default(false),
      defaultVideoOn: z.boolean().default(true),
      screenShareMode: z
        .enum(Object.values(SCREEN_SHARE_POLICY))
        .default(SCREEN_SHARE_POLICY.EVERYONE),
    })
    .optional(),
});

const updateScheduleSchema = scheduleSchema.partial();

async function generateUniqueScheduleCode() {
  for (let i = 0; i < 10; i += 1) {
    const code = generateMeetingCode();
    const exists = await ScheduledMeeting.exists({ meetingCode: code });
    if (!exists) return code;
  }
  return generateMeetingCode();
}

async function queueInvitesAndReminders(scheduled, host) {
  const joinUrl = `${env.frontendUrl}/join/${scheduled.meetingCode}`;
  const icsContent = buildMeetingIcs({
    uid: `scheduled-${scheduled._id}@meridian`,
    title: scheduled.title,
    description: scheduled.description,
    startTime: scheduled.startTime,
    endTime: scheduled.endTime,
    joinUrl,
    organizerEmail: host.email,
    organizerName: host.name,
  });

  // Send schedule confirmation to host when email notifications are enabled
  if (host.preferences?.notifications?.emailEnabled !== false) {
    const confirmContent = buildScheduleConfirmationEmail({
      title: scheduled.title,
      meetingCode: scheduled.meetingCode,
      startTime: scheduled.startTime,
      durationMinutes: scheduled.durationMinutes,
      timezone: scheduled.timezone,
      joinUrl,
      inviteeCount: scheduled.invitees.length,
    });
    await enqueueJob({
      type: JOB_TYPE.SEND_EMAIL,
      payload: {
        to: host.email,
        ...confirmContent,
        attachments: [
          {
            filename: `${scheduled.meetingCode}.ics`,
            content: icsContent,
            contentType: 'text/calendar; charset=utf-8',
          },
        ],
      },
      idempotencyKey: `confirm:${scheduled._id}:${scheduled.createdAt?.getTime?.() || Date.now()}`,
    }).catch(() => {});
  }

  for (const inv of scheduled.invitees) {
    const rawToken = randomToken(16);
    const inviteeUser = await User.findOne({ email: inv.email }).select('_id preferences.notifications');

    await MeetingInvitation.create({
      scheduledMeetingId: scheduled._id,
      email: inv.email,
      name: inv.name,
      inviteeUserId: inviteeUser?._id || null,
      tokenHash: sha256(rawToken),
      expiresAt: new Date(scheduled.endTime.getTime() + 7 * 24 * 60 * 60 * 1000),
    });

    const inviteeTz = normalizeTimeZone(
      inviteeUser?.preferences?.notifications?.timezone &&
        inviteeUser.preferences.notifications.timezone !== 'UTC'
        ? inviteeUser.preferences.notifications.timezone
        : scheduled.timezone,
      'UTC'
    );

    if (inviteeUser) {
      await createNotification({
        userId: inviteeUser._id,
        type: 'meeting_invite',
        title: `Invited: ${scheduled.title}`,
        body: `${host.name} invited you to a meeting on ${formatDateTimeInZone(scheduled.startTime, inviteeTz)} (${inviteeTz})`,
        link: `/join/${scheduled.meetingCode}?invite=${rawToken}`,
      }).catch(() => {});
    }

    const emailContent = buildMeetingInviteEmail({
      title: scheduled.title,
      hostName: host.name,
      meetingCode: scheduled.meetingCode,
      startTime: scheduled.startTime,
      durationMinutes: scheduled.durationMinutes,
      timezone: inviteeTz,
      joinUrl: `${joinUrl}?invite=${rawToken}`,
      description: scheduled.description,
    });

    await enqueueJob({
      type: JOB_TYPE.SEND_EMAIL,
      payload: {
        to: inv.email,
        ...emailContent,
        attachments: [
          {
            filename: `${scheduled.meetingCode}.ics`,
            content: icsContent,
            contentType: 'text/calendar; charset=utf-8',
          },
        ],
      },
      idempotencyKey: `invite:${scheduled._id}:${inv.email}:${scheduled.startTime.getTime()}`,
    }).catch(() => {});
  }

  await syncMeetingReminders(scheduled, { cancelReason: 'initial_schedule' });
}

function resolveIncomingStartTime({ startTime, localDateTime, timezone = 'UTC' }) {
  if (localDateTime) {
    return zonedWallTimeToUtcDate(localDateTime, timezone);
  }
  if (startTime) {
    const d = new Date(startTime);
    if (Number.isNaN(d.getTime())) throw ApiError.badRequest('Invalid startTime value');
    return d;
  }
  return null;
}

function normalizeReminderConfigInput({ reminderConfig, reminderMinutesBefore }) {
  if (reminderConfig) {
    const mode = reminderConfig.mode || 'default';
    const timings =
      mode === 'custom'
        ? [...new Set((reminderConfig.timings || []).map((n) => Math.round(Number(n))).filter((n) => n >= 1))].sort(
            (a, b) => b - a
          )
        : [];
    return {
      reminderConfig: {
        mode,
        timings,
        channels: {
          email: reminderConfig.channels?.email !== false,
          inApp: reminderConfig.channels?.inApp !== false,
          browser: reminderConfig.channels?.browser !== false,
        },
      },
      reminderMinutesBefore:
        mode === 'disabled' ? 0 : mode === 'custom' && timings.length > 0 ? timings[0] : 15,
    };
  }
  if (reminderMinutesBefore !== undefined) {
    if (Number(reminderMinutesBefore) === 0) {
      return {
        reminderConfig: { mode: 'disabled', timings: [], channels: { email: true, inApp: true, browser: true } },
        reminderMinutesBefore: 0,
      };
    }
    return {
      reminderConfig: {
        mode: 'custom',
        timings: [Number(reminderMinutesBefore)],
        channels: { email: true, inApp: true, browser: true },
      },
      reminderMinutesBefore: Number(reminderMinutesBefore),
    };
  }
  return {
    reminderConfig: { mode: 'default', timings: [], channels: { email: true, inApp: true, browser: true } },
    reminderMinutesBefore: 15,
  };
}

async function attachUserRemindersToMeetings(items, user) {
  if (!items.length || !user?._id) return items.map((m) => (m.toObject ? m.toObject() : m));
  const ids = items.map((m) => m._id);
  const reminders = await MeetingReminder.find({
    scheduledMeetingId: { $in: ids },
    $or: [{ userId: user._id }, { recipientEmail: String(user.email || '').toLowerCase() }],
  })
    .sort({ scheduledFor: 1 })
    .lean();

  const byMeeting = new Map();
  for (const r of reminders) {
    const key = String(r.scheduledMeetingId);
    const list = byMeeting.get(key) || [];
    list.push({
      _id: r._id,
      channel: r.channel,
      minutesBefore: r.minutesBefore,
      scheduledFor: r.scheduledFor,
      status: r.status,
      deliveredAt: r.deliveredAt,
      lastError: r.lastError,
      cancelReason: r.cancelReason,
    });
    byMeeting.set(key, list);
  }

  return items.map((m) => {
    const plain = m.toObject ? m.toObject() : { ...m };
    plain.userReminders = byMeeting.get(String(m._id)) || [];
    return plain;
  });
}

const router = Router();
router.use(requireAuth);

router.get(
  '/upcoming',
  asyncHandler(async (req, res) => {
    const items = await ScheduledMeeting.find({
      status: 'upcoming',
      $or: [{ hostId: req.user._id }, { 'invitees.email': req.user.email }],
      endTime: { $gte: new Date(Date.now() - 2 * 60 * 60 * 1000) },
    })
      .populate('hostId', 'name email avatarColor')
      .sort({ startTime: 1 })
      .limit(50);

    const enriched = await attachUserRemindersToMeetings(items, req.user);
    res.json({ ok: true, data: { meetings: enriched } });
  })
);

router.post(
  '/',
  validate(scheduleSchema),
  asyncHandler(async (req, res) => {
    const {
      title,
      description,
      startTime,
      localDateTime,
      durationMinutes,
      timezone,
      recurrence,
      invitees,
      reminderMinutesBefore,
      reminderConfig,
      settings,
    } = req.body;

    const tz = normalizeTimeZone(timezone, 'UTC');
    const start = resolveIncomingStartTime({ startTime, localDateTime, timezone: tz });
    if (!start) {
      throw ApiError.badRequest('Either startTime or localDateTime is required', 'START_TIME_REQUIRED');
    }
    const end = new Date(start.getTime() + durationMinutes * 60 * 1000);
    const meetingCode = await generateUniqueScheduleCode();
    const passcodeHash = settings?.passcode ? await bcrypt.hash(settings.passcode, 10) : '';
    const normalizedRem = normalizeReminderConfigInput({ reminderConfig, reminderMinutesBefore });

    const scheduled = await ScheduledMeeting.create({
      hostId: req.user._id,
      title,
      description,
      meetingCode,
      startTime: start,
      endTime: end,
      durationMinutes,
      timezone: tz,
      recurrence: recurrence || { frequency: 'none', interval: 1 },
      invitees,
      reminderMinutesBefore: normalizedRem.reminderMinutesBefore,
      reminderConfig: normalizedRem.reminderConfig,
      settings: {
        hasPasscode: Boolean(settings?.passcode),
        passcodeHash,
        accessPolicy: settings?.accessPolicy || ACCESS_POLICY.OPEN,
        waitingRoomEnabled: Boolean(settings?.waitingRoomEnabled),
        joinBeforeHost: settings?.joinBeforeHost !== undefined ? settings.joinBeforeHost : true,
        muteOnEntry: Boolean(settings?.muteOnEntry),
        defaultVideoOn:
          settings?.defaultVideoOn !== undefined ? settings.defaultVideoOn : true,
        screenShareMode: settings?.screenShareMode || SCREEN_SHARE_POLICY.EVERYONE,
      },
      nextOccurrenceAt: start,
    });

    await queueInvitesAndReminders(scheduled, req.user);
    const [enriched] = await attachUserRemindersToMeetings([scheduled], req.user);

    res.status(201).json({ ok: true, data: { scheduledMeeting: enriched } });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const item = await ScheduledMeeting.findOne({
      _id: req.params.id,
      $or: [{ hostId: req.user._id }, { 'invitees.email': req.user.email }],
    });
    if (!item) throw ApiError.notFound('Scheduled meeting not found');
    const [enriched] = await attachUserRemindersToMeetings([item], req.user);
    res.json({ ok: true, data: { scheduledMeeting: enriched } });
  })
);

router.patch(
  '/:id',
  validate(updateScheduleSchema),
  asyncHandler(async (req, res) => {
    const item = await ScheduledMeeting.findOne({
      _id: req.params.id,
      hostId: req.user._id,
    }).select('+settings.passcodeHash');
    if (!item) throw ApiError.notFound('Scheduled meeting not found');

    const prevStartMs = item.startTime.getTime();
    const prevInviteesKey = JSON.stringify((item.invitees || []).map((i) => i.email).sort());

    const {
      title,
      description,
      startTime,
      localDateTime,
      durationMinutes,
      timezone,
      recurrence,
      invitees,
      reminderMinutesBefore,
      reminderConfig,
      settings,
    } = req.body;

    if (title !== undefined) item.title = title;
    if (description !== undefined) item.description = description;
    if (timezone !== undefined) item.timezone = normalizeTimeZone(timezone, item.timezone || 'UTC');
    if (recurrence !== undefined) item.recurrence = recurrence;
    if (invitees !== undefined) item.invitees = invitees;

    let reminderUpdated = false;
    if (reminderConfig !== undefined || reminderMinutesBefore !== undefined) {
      const normalizedRem = normalizeReminderConfigInput({
        reminderConfig,
        reminderMinutesBefore,
      });
      item.reminderConfig = normalizedRem.reminderConfig;
      item.reminderMinutesBefore = normalizedRem.reminderMinutesBefore;
      reminderUpdated = true;
    }

    if (startTime !== undefined || localDateTime !== undefined || durationMinutes !== undefined) {
      const resolvedStart =
        startTime !== undefined || localDateTime !== undefined
          ? resolveIncomingStartTime({
              startTime,
              localDateTime,
              timezone: item.timezone,
            })
          : item.startTime;
      const mins = durationMinutes || item.durationMinutes;
      item.startTime = resolvedStart;
      item.durationMinutes = mins;
      item.endTime = new Date(resolvedStart.getTime() + mins * 60 * 1000);
      item.nextOccurrenceAt = resolvedStart;
    }

    if (settings) {
      if (settings.passcode !== undefined) {
        item.settings.hasPasscode = Boolean(settings.passcode);
        item.settings.passcodeHash = settings.passcode
          ? await bcrypt.hash(settings.passcode, 10)
          : '';
      }
      if (settings.accessPolicy !== undefined) item.settings.accessPolicy = settings.accessPolicy;
      if (settings.waitingRoomEnabled !== undefined)
        item.settings.waitingRoomEnabled = settings.waitingRoomEnabled;
      if (settings.joinBeforeHost !== undefined)
        item.settings.joinBeforeHost = settings.joinBeforeHost;
      if (settings.muteOnEntry !== undefined) item.settings.muteOnEntry = settings.muteOnEntry;
      if (settings.defaultVideoOn !== undefined)
        item.settings.defaultVideoOn = settings.defaultVideoOn;
      if (settings.screenShareMode !== undefined)
        item.settings.screenShareMode = settings.screenShareMode;
    }

    await item.save();

    const scheduleChanged = prevStartMs !== item.startTime.getTime();
    const nextInviteesKey = JSON.stringify((item.invitees || []).map((i) => i.email).sort());
    const inviteesChanged = prevInviteesKey !== nextInviteesKey;

    if (scheduleChanged || inviteesChanged || reminderUpdated || title !== undefined) {
      await syncMeetingReminders(item, {
        cancelReason: scheduleChanged ? 'rescheduled' : 'meeting_updated',
      });
    }

    const joinUrl = `${env.frontendUrl}/join/${item.meetingCode}`;
    if (scheduleChanged || inviteesChanged || title !== undefined || description !== undefined) {
      for (const inv of item.invitees || []) {
        const inviteeUser = await User.findOne({ email: inv.email }).select('_id preferences.notifications');
        const inviteeTz = normalizeTimeZone(
          inviteeUser?.preferences?.notifications?.timezone &&
            inviteeUser.preferences.notifications.timezone !== 'UTC'
            ? inviteeUser.preferences.notifications.timezone
            : item.timezone,
          'UTC'
        );
        if (inviteeUser) {
          await createNotification({
            userId: inviteeUser._id,
            type: 'meeting_update',
            title: `Meeting updated: ${item.title}`,
            body: `${req.user.name} updated the schedule (${formatDateTimeInZone(item.startTime, inviteeTz)} ${inviteeTz}).`,
            link: `/join/${item.meetingCode}`,
          }).catch(() => {});
        }
        const updateMsg = buildMeetingUpdateEmail({
          title: item.title,
          hostName: req.user.name,
          meetingCode: item.meetingCode,
          startTime: item.startTime,
          durationMinutes: item.durationMinutes,
          timezone: inviteeTz,
          joinUrl,
          updateType: 'updated',
        });
        await enqueueJob({
          type: JOB_TYPE.SEND_EMAIL,
          payload: { to: inv.email, ...updateMsg },
          idempotencyKey: `update:${item._id}:${inv.email}:${item.updatedAt?.getTime?.() || Date.now()}`,
        }).catch(() => {});
      }
    }

    const [enriched] = await attachUserRemindersToMeetings([item], req.user);
    res.json({ ok: true, data: { scheduledMeeting: enriched } });
  })
);

router.get(
  '/:id/ics',
  asyncHandler(async (req, res) => {
    const item = await ScheduledMeeting.findOne({
      _id: req.params.id,
      $or: [{ hostId: req.user._id }, { 'invitees.email': req.user.email }],
    }).populate('hostId', 'name email');
    if (!item) throw ApiError.notFound('Scheduled meeting not found');

    const joinUrl = `${env.frontendUrl}/join/${item.meetingCode}`;
    const ics = buildMeetingIcs({
      uid: `scheduled-${item._id}@meridian`,
      title: item.title,
      description: item.description,
      startTime: item.startTime,
      endTime: item.endTime,
      joinUrl,
      organizerEmail: item.hostId?.email || req.user.email,
      organizerName: item.hostId?.name || req.user.name,
      status: item.status === 'cancelled' ? 'CANCELLED' : 'CONFIRMED',
    });

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${item.meetingCode}.ics"`);
    res.send(ics);
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const item = await ScheduledMeeting.findOneAndUpdate(
      { _id: req.params.id, hostId: req.user._id },
      { $set: { status: 'cancelled' } },
      { new: true }
    );
    if (!item) throw ApiError.notFound('Scheduled meeting not found');

    await syncMeetingReminders(item, { cancelReason: 'meeting_cancelled' });
    await BackgroundJob.updateMany(
      {
        type: JOB_TYPE.MEETING_REMINDER,
        'payload.scheduledMeetingId': String(item._id),
        status: 'pending',
      },
      { $set: { status: 'cancelled', lastError: 'Meeting cancelled' } }
    );

    const joinUrl = `${env.frontendUrl}/join/${item.meetingCode}`;
    for (const inv of item.invitees || []) {
      const inviteeUser = await User.findOne({ email: inv.email }).select('_id');
      if (inviteeUser) {
        await createNotification({
          userId: inviteeUser._id,
          type: 'meeting_update',
          title: `Meeting cancelled: ${item.title}`,
          body: `${req.user.name} cancelled the scheduled meeting (${item.meetingCode}).`,
          link: `/schedule`,
        }).catch(() => {});
      }
      const cancelMsg = buildMeetingUpdateEmail({
        title: item.title,
        hostName: req.user.name,
        meetingCode: item.meetingCode,
        startTime: item.startTime,
        durationMinutes: item.durationMinutes,
        timezone: item.timezone,
        joinUrl,
        updateType: 'cancelled',
      });
      await enqueueJob({
        type: JOB_TYPE.SEND_EMAIL,
        payload: { to: inv.email, ...cancelMsg },
        idempotencyKey: `cancel:${item._id}:${inv.email}`,
      }).catch(() => {});
    }

    res.json({ ok: true, data: { cancelled: true } });
  })
);

export default router;
