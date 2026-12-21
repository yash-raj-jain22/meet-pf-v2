import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { JOB_TYPE } from '../../constants/index.js';
import { logger } from '../../config/logger.js';
import {
  EmailAutomationRule,
  EmailCampaign,
  NewsletterSubscriber,
  ScheduledMeeting,
  User,
} from '../../database/models/index.js';
import { ApiError } from '../../utils/ApiError.js';
import { enqueueJob } from '../jobQueueService.js';
import { sendEmail } from '../emailService.js';
import { renderTemplateByKey, sanitizeEmailHtml } from './emailTemplateService.js';
import { createNotification } from '../notificationService.js';

export const DEFAULT_AUTOMATION_RULES = [
  {
    key: 'meeting_reminder_24h',
    name: 'Meeting Reminder (24 hours before)',
    description: 'Sends reminders 24 hours ahead of scheduled meetings.',
    trigger: 'meeting_reminder',
    offsetMinutes: 24 * 60,
    templateKey: 'meeting_reminder',
    category: 'meeting_reminder',
    enabled: false,
  },
  {
    key: 'meeting_reminder_1h',
    name: 'Meeting Reminder (1 hour before)',
    description: 'Sends reminders 60 minutes ahead of scheduled meetings.',
    trigger: 'meeting_reminder',
    offsetMinutes: 60,
    templateKey: 'meeting_reminder',
    category: 'meeting_reminder',
    enabled: true,
  },
  {
    key: 'meeting_reminder_custom',
    name: 'Configurable Meeting Reminder',
    description: 'Custom-offset reminder prior to scheduled calls.',
    trigger: 'meeting_reminder',
    offsetMinutes: 15,
    templateKey: 'meeting_reminder',
    category: 'meeting_reminder',
    enabled: false,
  },
  {
    key: 'post_meeting_followup',
    name: 'Post-Meeting Follow-Up',
    description: 'Optional email summary link once a scheduled meeting wraps up.',
    trigger: 'post_meeting_followup',
    offsetMinutes: 10,
    templateKey: 'post_meeting_followup',
    category: 'transactional',
    enabled: false,
  },
  {
    key: 'recording_ready',
    name: 'Recording Ready Notification',
    description: 'Alerts owners when a cloud recording finishes uploading.',
    trigger: 'recording_ready',
    offsetMinutes: 0,
    templateKey: 'recording_ready',
    category: 'transactional',
    enabled: true,
  },
  {
    key: 'recording_failed',
    name: 'Recording Upload Failure Alert',
    description: 'Alerts owners if cloud upload requires attention.',
    trigger: 'recording_failed',
    offsetMinutes: 0,
    templateKey: 'recording_failed',
    category: 'transactional',
    enabled: true,
  },
  {
    key: 'storage_disconnected',
    name: 'Cloud Storage Disconnection Alert',
    description: 'Alerts users when Google Drive, OneDrive, or Dropbox expires.',
    trigger: 'storage_disconnected',
    offsetMinutes: 0,
    templateKey: 'storage_disconnected',
    category: 'security',
    enabled: true,
  },
  {
    key: 'user_inactivity',
    name: 'User Inactivity Check-In',
    description: 'Disabled by default — optional gentle check-in after inactivity threshold.',
    trigger: 'user_inactivity',
    offsetMinutes: 0,
    inactivityDays: 45,
    templateKey: 'user_inactivity',
    category: 'app_update',
    enabled: false,
  },
];

export async function ensureDefaultAutomationRules() {
  if (mongoose.connection.readyState !== 1) return [];
  for (const rule of DEFAULT_AUTOMATION_RULES) {
    await EmailAutomationRule.findOneAndUpdate(
      { key: rule.key },
      { $setOnInsert: rule },
      { upsert: true, new: true }
    );
  }
  return EmailAutomationRule.find().sort({ key: 1 });
}

export async function updateAutomationRule(key, patch = {}, actorUserId = null) {
  await ensureDefaultAutomationRules();
  const doc = await EmailAutomationRule.findOne({ key });
  if (!doc) throw ApiError.notFound('Automation rule not found', 'RULE_NOT_FOUND');

  if (typeof patch.enabled === 'boolean') doc.enabled = patch.enabled;
  if (patch.offsetMinutes !== undefined) {
    doc.offsetMinutes = Math.max(0, Math.min(10080, Number(patch.offsetMinutes) || 0));
  }
  if (patch.inactivityDays !== undefined) {
    doc.inactivityDays = Math.max(7, Math.min(365, Number(patch.inactivityDays) || 30));
  }
  if (typeof patch.templateKey === 'string' && patch.templateKey.trim()) {
    doc.templateKey = patch.templateKey.trim();
  }
  doc.updatedBy = actorUserId;
  await doc.save();
  return doc;
}

export async function resolveCampaignRecipients({ audienceType, audienceFilters = {} }) {
  if (audienceType === 'newsletter_subscribers') {
    const subs = await NewsletterSubscriber.find({
      status: 'subscribed',
      suppressed: false,
      'preferences.newsletters': true,
    }).select('email name');
    return subs.map((s) => ({ email: s.email, name: s.name || s.email.split('@')[0], userId: null }));
  }

  const query = {};
  if (audienceType === 'active_users') {
    query.isActive = true;
  } else if (audienceType === 'inactive_users') {
    const cutoff = new Date(Date.now() - (Number(audienceFilters.inactivityDays) || 30) * 86400_000);
    query.isActive = true;
    query.lastActiveAt = { $lt: cutoff };
  } else if (audienceType === 'date_range_users') {
    query.isActive = true;
    const range = {};
    if (audienceFilters.createdAfter) range.$gte = new Date(audienceFilters.createdAfter);
    if (audienceFilters.createdBefore) range.$lte = new Date(audienceFilters.createdBefore);
    if (Object.keys(range).length) query.createdAt = range;
  } else if (audienceType === 'selected_users') {
    const ids = Array.isArray(audienceFilters.userIds) ? audienceFilters.userIds : [];
    if (ids.length) query._id = { $in: ids };
    else return [];
  } else {
    query.isActive = true;
  }

  const users = await User.find(query).select('email name preferences.notifications');
  const suppressedDocs = await NewsletterSubscriber.find({ suppressed: true }).select('email');
  const suppressedSet = new Set(suppressedDocs.map((d) => d.email.toLowerCase()));

  return users
    .filter((u) => {
      if (u.preferences?.notifications?.emailEnabled === false) return false;
      if (suppressedSet.has(u.email.toLowerCase())) return false;
      return true;
    })
    .map((u) => ({ email: u.email, name: u.name, userId: u._id }));
}

export async function createAndQueueCampaign({
  title,
  announcementType = 'feature',
  category = 'app_update',
  audienceType,
  audienceFilters = {},
  subject,
  htmlBody,
  textBody = '',
  scheduledFor = new Date(),
  confirmed = false,
  actorUserId,
}) {
  const recipients = await resolveCampaignRecipients({ audienceType, audienceFilters });
  const sanitizedHtml = sanitizeEmailHtml(htmlBody);

  const campaign = await EmailCampaign.create({
    title,
    announcementType,
    category,
    audienceType,
    audienceFilters,
    subject,
    htmlBody: sanitizedHtml,
    textBody,
    status: confirmed ? 'queued' : 'draft',
    scheduledFor: new Date(scheduledFor),
    estimatedRecipients: recipients.length,
    createdBy: actorUserId,
  });

  if (confirmed) {
    await enqueueJob({
      type: JOB_TYPE.EMAIL_CAMPAIGN,
      payload: { campaignId: String(campaign._id) },
      runAt: new Date(scheduledFor),
      idempotencyKey: `email_campaign:${campaign._id}`,
    });
  }

  return { campaign, estimatedRecipients: recipients.length };
}

export async function queueExistingCampaign(campaignId, scheduledFor) {
  const campaign = await EmailCampaign.findById(campaignId);
  if (!campaign) throw ApiError.notFound('Campaign not found');
  if (!['draft', 'cancelled'].includes(campaign.status)) {
    throw ApiError.badRequest('Campaign cannot be queued in its current state');
  }
  const recipients = await resolveCampaignRecipients({
    audienceType: campaign.audienceType,
    audienceFilters: campaign.audienceFilters,
  });
  campaign.estimatedRecipients = recipients.length;
  campaign.status = 'queued';
  if (scheduledFor) campaign.scheduledFor = new Date(scheduledFor);
  await campaign.save();

  await enqueueJob({
    type: JOB_TYPE.EMAIL_CAMPAIGN,
    payload: { campaignId: String(campaign._id) },
    runAt: campaign.scheduledFor,
    idempotencyKey: `email_campaign:${campaign._id}:${Date.now()}`,
  });
  return campaign;
}

export async function cancelCampaign(campaignId) {
  const campaign = await EmailCampaign.findById(campaignId);
  if (!campaign) throw ApiError.notFound('Campaign not found');
  if (campaign.status === 'sent') {
    throw ApiError.badRequest('Completed campaigns cannot be cancelled');
  }
  campaign.status = 'cancelled';
  campaign.cancelledAt = new Date();
  await campaign.save();
  return campaign;
}

export async function executeCampaignJob(campaignId) {
  const campaign = await EmailCampaign.findById(campaignId);
  if (!campaign || campaign.status === 'cancelled' || campaign.status === 'sent') {
    return { skipped: true, reason: campaign?.status || 'NOT_FOUND' };
  }

  campaign.status = 'sending';
  await campaign.save();

  const recipients = await resolveCampaignRecipients({
    audienceType: campaign.audienceType,
    audienceFilters: campaign.audienceFilters,
  });

  let sentCount = 0;
  let failedCount = 0;
  let skippedCount = 0;

  for (const r of recipients) {
    // Re-check cancellation mid-send for safe abort
    const fresh = await EmailCampaign.findById(campaign._id).select('status');
    if (fresh?.status === 'cancelled') break;

    try {
      const rendered = await renderTemplateByKey(
        'app_announcement',
        {
          userName: r.name,
          title: campaign.title,
          bodyMessage: campaign.textBody || campaign.title,
          dashboardUrl: env.frontendUrl,
        },
        {
          subject: campaign.subject,
          htmlBody: campaign.htmlBody,
          textBody: campaign.textBody,
        }
      );

      const res = await sendEmail({
        to: r.email,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        category: campaign.category,
        templateKey: 'app_announcement',
        campaignId: campaign._id,
        idempotencyKey: `campaign:${campaign._id}:${r.email}`,
      });
      if (res?.skipped || res?.suppressed) skippedCount += 1;
      else sentCount += 1;
    } catch (err) {
      failedCount += 1;
      logger.warn({ email: r.email, err: err?.message }, 'Campaign recipient email failed');
    }
  }

  const post = await EmailCampaign.findById(campaign._id);
  if (post && post.status !== 'cancelled') {
    post.status = failedCount > 0 && sentCount === 0 ? 'failed' : 'sent';
    post.sentCount = sentCount;
    post.failedCount = failedCount;
    post.skippedCount = skippedCount;
    post.completedAt = new Date();
    await post.save();
  }

  return { sentCount, failedCount, skippedCount };
}

export async function sweepDueEmailAutomations() {
  if (mongoose.connection.readyState !== 1) return { processed: 0 };
  const rules = await ensureDefaultAutomationRules();
  let triggeredCount = 0;

  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (rule.trigger === 'meeting_reminder') {
      const now = Date.now();
      const targetStart = new Date(now + rule.offsetMinutes * 60 * 1000);
      const windowEnd = new Date(targetStart.getTime() + 5 * 60 * 1000);
      const meetings = await ScheduledMeeting.find({
        status: 'upcoming',
        startTime: { $gte: new Date(now), $lte: windowEnd },
      }).limit(20);

      for (const sm of meetings) {
        const host = await User.findById(sm.hostId).select('name email preferences.notifications');
        if (!host) continue;
        const emails = [...new Set([host.email, ...(sm.invitees || []).map((i) => i.email)])].filter(
          Boolean
        );
        for (const to of emails) {
          const idem = `auto:${rule.key}:${sm._id}:${sm.startTime.getTime()}:${to.toLowerCase()}`;
          try {
            const rendered = await renderTemplateByKey(rule.templateKey, {
              userName: to === host.email ? host.name : to.split('@')[0],
              hostName: host.name,
              meetingTitle: sm.title,
              meetingCode: sm.meetingCode,
              meetingDate: sm.startTime.toDateString(),
              meetingTime: sm.startTime.toLocaleTimeString('en-US', {
                timeZone: sm.timezone || 'UTC',
                hour: '2-digit',
                minute: '2-digit',
              }),
              meetingUrl: `${env.frontendUrl}/join/${sm.meetingCode}`,
            });
            const r = await sendEmail({
              to,
              subject: rendered.subject,
              html: rendered.html,
              text: rendered.text,
              category: 'meeting_reminder',
              templateKey: rule.templateKey,
              idempotencyKey: idem,
            });
            if (!r?.skipped && !r?.duplicate) triggeredCount += 1;
          } catch {
            // logged cleanly in EmailLog by sendEmail
          }
        }
        await createNotification({
          userId: host._id,
          type: 'meeting_reminder',
          title: `Upcoming meeting: ${sm.title}`,
          body: `Scheduled at ${sm.startTime.toISOString()}`,
          link: `/join/${sm.meetingCode}`,
          dedupeKey: `notif:${rule.key}:${sm._id}:${sm.startTime.getTime()}`,
        }).catch(() => {});
      }
      rule.lastRunAt = new Date();
      rule.totalSent += triggeredCount;
      await rule.save();
    }
  }

  return { processed: triggeredCount };
}
