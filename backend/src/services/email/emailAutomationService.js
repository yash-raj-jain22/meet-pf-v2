import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { JOB_PRIORITY, JOB_TYPE } from '../../constants/index.js';
import { logger } from '../../config/logger.js';
import {
  EmailAutomationRule,
  EmailCampaign,
  Meeting,
  NewsletterSubscriber,
  ScheduledMeeting,
  User,
} from '../../database/models/index.js';
import { ApiError } from '../../utils/ApiError.js';
import { enqueueJob } from '../jobQueueService.js';
import { sendEmail, previewEffectiveSender } from '../emailService.js';
import { signNewsletterManageToken } from '../../modules/newsletter/newsletter.service.js';
import {
  getEmailQueueConfig,
  getRawEmailConfig,
} from './emailConfigService.js';
import {
  compileEmailDocument,
  extractEmailPlainText,
  getEmailBrandingConfig,
  renderTemplateByKey,
  sanitizeEmailHtml,
} from './emailTemplateService.js';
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

export async function resolveCampaignRecipients({ audienceType, audienceFilters = {}, category = 'app_update' }) {
  if (
    audienceType === 'newsletter_subscribers' ||
    audienceType === 'product_update_subscribers' ||
    audienceType === 'subscriber_segment'
  ) {
    const query = { status: 'subscribed', suppressed: false };
    if (audienceType === 'newsletter_subscribers') {
      query['preferences.newsletters'] = true;
    } else if (audienceType === 'product_update_subscribers') {
      query.$or = [
        { 'preferences.productUpdates': true },
        { 'preferences.featureAnnouncements': true },
      ];
    } else if (audienceType === 'subscriber_segment') {
      const segment = String(audienceFilters.segment || 'general').trim();
      if (segment && segment !== 'all') query.segments = segment;
    }

    const subs = await NewsletterSubscriber.find(query).select('_id email name manageTokenVersion');
    return subs.map((s) => ({
      email: s.email,
      name: s.name || s.email.split('@')[0],
      userId: null,
      manageToken: signNewsletterManageToken(s),
    }));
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
    const emails = Array.isArray(audienceFilters.emails) ? audienceFilters.emails : [];
    if (ids.length) query._id = { $in: ids };
    else if (emails.length) query.email = { $in: emails.map((e) => String(e).toLowerCase().trim()) };
    else return [];
  } else {
    query.isActive = true;
  }

  const users = await User.find(query).select('email name preferences.notifications newsletter');
  const suppressedDocs = await NewsletterSubscriber.find({
    $or: [{ suppressed: true }, { status: 'unsubscribed' }, { status: 'bounced' }],
  }).select('email status suppressed');
  const suppressedSet = new Set(suppressedDocs.map((d) => d.email.toLowerCase()));

  return users
    .filter((u) => {
      if (u.preferences?.notifications?.emailEnabled === false) return false;
      if (['newsletter', 'marketing'].includes(category) && u.newsletter?.optedIn === false) {
        return false;
      }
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
  templateKey = '',
  stylePreset = 'minimal_clean',
  subject,
  previewText = '',
  htmlBody = '',
  textBody = '',
  blocks = [],
  scheduledFor = new Date(),
  confirmed = false,
  actorUserId,
}) {
  const [recipients, branding, senderInfo] = await Promise.all([
    resolveCampaignRecipients({ audienceType, audienceFilters, category }),
    getEmailBrandingConfig(),
    previewEffectiveSender({ category, templateKey }).catch(() => ({
      senderEmail: '',
      senderName: 'Meridian',
      replyToEmail: '',
    })),
  ]);

  let compiledHtml = sanitizeEmailHtml(htmlBody);
  if (Array.isArray(blocks) && blocks.length > 0 && !compiledHtml) {
    compiledHtml = sanitizeEmailHtml(
      compileEmailDocument({
        blocks,
        stylePreset,
        branding,
        useGlobalHeader: false,
        useGlobalFooter: false,
      }).html
    );
  }
  if (!compiledHtml) {
    compiledHtml = '<p>{{bodyMessage}}</p>';
  }

  const campaign = await EmailCampaign.create({
    title,
    announcementType,
    category,
    audienceType,
    audienceFilters,
    templateKey,
    stylePreset,
    subject,
    previewText,
    htmlBody: compiledHtml,
    textBody: textBody || extractEmailPlainText(compiledHtml),
    blocks: Array.isArray(blocks) ? blocks : [],
    senderName: senderInfo.senderName,
    senderEmail: senderInfo.senderEmail,
    replyToEmail: senderInfo.replyToEmail || '',
    headerSnapshot: branding,
    footerSnapshot: branding,
    status: confirmed ? 'queued' : 'draft',
    scheduledFor: new Date(scheduledFor),
    estimatedRecipients: recipients.length,
    queuedCount: confirmed ? recipients.length : 0,
    createdBy: actorUserId,
  });

  if (confirmed) {
    await enqueueJob({
      type: JOB_TYPE.EMAIL_CAMPAIGN,
      priority: JOB_PRIORITY.LOW,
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
  if (!['draft', 'cancelled', 'paused'].includes(campaign.status)) {
    throw ApiError.badRequest('Campaign cannot be queued in its current state');
  }
  const recipients = await resolveCampaignRecipients({
    audienceType: campaign.audienceType,
    audienceFilters: campaign.audienceFilters,
    category: campaign.category,
  });
  campaign.estimatedRecipients = recipients.length;
  campaign.queuedCount = recipients.length;
  campaign.status = 'queued';
  if (scheduledFor) campaign.scheduledFor = new Date(scheduledFor);
  await campaign.save();

  await enqueueJob({
    type: JOB_TYPE.EMAIL_CAMPAIGN,
    priority: JOB_PRIORITY.LOW,
    payload: { campaignId: String(campaign._id) },
    runAt: campaign.scheduledFor,
    idempotencyKey: `email_campaign:${campaign._id}:${Date.now()}`,
  });
  return campaign;
}

export async function pauseCampaign(campaignId) {
  const campaign = await EmailCampaign.findById(campaignId);
  if (!campaign) throw ApiError.notFound('Campaign not found');
  if (!['queued', 'sending'].includes(campaign.status)) {
    throw ApiError.badRequest('Only queued or sending campaigns can be paused');
  }
  campaign.status = 'paused';
  campaign.pausedAt = new Date();
  await campaign.save();
  return campaign;
}

export async function resumeCampaign(campaignId) {
  const campaign = await EmailCampaign.findById(campaignId);
  if (!campaign) throw ApiError.notFound('Campaign not found');
  if (campaign.status !== 'paused') {
    throw ApiError.badRequest('Only paused campaigns can be resumed');
  }
  campaign.status = campaign.totalBatches > 0 ? 'sending' : 'queued';
  campaign.pausedAt = null;
  await campaign.save();

  if (campaign.totalBatches === 0) {
    await enqueueJob({
      type: JOB_TYPE.EMAIL_CAMPAIGN,
      priority: JOB_PRIORITY.LOW,
      payload: { campaignId: String(campaign._id) },
      runAt: new Date(),
      idempotencyKey: `email_campaign:${campaign._id}:resume:${Date.now()}`,
    });
  }
  return campaign;
}

export async function duplicateCampaign(campaignId, actorUserId) {
  const src = await EmailCampaign.findById(campaignId);
  if (!src) throw ApiError.notFound('Campaign not found');
  return createAndQueueCampaign({
    title: `${src.title} (Copy)`,
    announcementType: src.announcementType,
    category: src.category,
    audienceType: src.audienceType,
    audienceFilters: src.audienceFilters,
    templateKey: src.templateKey,
    stylePreset: src.stylePreset,
    subject: src.subject,
    previewText: src.previewText,
    htmlBody: src.htmlBody,
    textBody: src.textBody,
    blocks: src.blocks || [],
    confirmed: false,
    actorUserId,
  });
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

/**
 * Batch Planner stage: splits recipients into persistent MongoDB batch jobs
 * according to Admin Email Queue settings so bulk sends stay bounded & resumable.
 */
export async function executeCampaignJob(campaignId) {
  const campaign = await EmailCampaign.findById(campaignId);
  if (!campaign || ['cancelled', 'sent', 'paused'].includes(campaign.status)) {
    return { skipped: true, reason: campaign?.status || 'NOT_FOUND' };
  }

  const [recipients, queueCfg, branding] = await Promise.all([
    resolveCampaignRecipients({
      audienceType: campaign.audienceType,
      audienceFilters: campaign.audienceFilters,
      category: campaign.category,
    }),
    getEmailQueueConfig(),
    getEmailBrandingConfig(),
  ]);

  if (!campaign.headerSnapshot) {
    campaign.headerSnapshot = branding;
    campaign.footerSnapshot = branding;
  }

  const batchSize = Math.max(1, Number(queueCfg.batchSize || 50));
  const batchDelayMs = Math.max(0, Number(queueCfg.batchDelayMs || 1000));
  const batches = [];
  for (let i = 0; i < recipients.length; i += batchSize) {
    batches.push(recipients.slice(i, i + batchSize));
  }

  if (batches.length === 0) {
    campaign.status = 'sent';
    campaign.estimatedRecipients = 0;
    campaign.totalBatches = 0;
    campaign.completedBatches = 0;
    campaign.completedAt = new Date();
    await campaign.save();
    return { totalBatches: 0, estimatedRecipients: 0 };
  }

  campaign.status = 'sending';
  campaign.estimatedRecipients = recipients.length;
  campaign.queuedCount = recipients.length;
  campaign.totalBatches = batches.length;
  campaign.completedBatches = 0;
  await campaign.save();

  const now = Date.now();
  for (let idx = 0; idx < batches.length; idx += 1) {
    await enqueueJob({
      type: JOB_TYPE.EMAIL_CAMPAIGN_BATCH,
      priority: JOB_PRIORITY.LOW,
      maxAttempts: queueCfg.maxRetries || 4,
      runAt: new Date(now + idx * batchDelayMs),
      idempotencyKey: `campaign_batch:${campaign._id}:${idx}`,
      payload: {
        campaignId: String(campaign._id),
        batchIndex: idx,
        recipients: batches[idx],
      },
    });
  }

  return { plannedBatches: batches.length, estimatedRecipients: recipients.length };
}

/**
 * Processes one persistent batch with bounded concurrency, live unsubscribe check,
 * idempotency keys, and campaign analytics increments.
 */
export async function executeCampaignBatchJob({ campaignId, batchIndex = 0, recipients = [] }) {
  const campaign = await EmailCampaign.findById(campaignId);
  if (!campaign || campaign.status === 'cancelled') {
    return { skipped: true, reason: campaign?.status || 'NOT_FOUND' };
  }
  if (campaign.status === 'paused') {
    return { paused: true, batchIndex };
  }

  const queueCfg = await getEmailQueueConfig();
  const maxConcurrency = Math.max(1, Math.min(10, Number(queueCfg.maxConcurrency || 3)));

  let sentCount = 0;
  let acceptedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;

  // Snapshot header/footer from campaign creation time so historical branding stays immutable
  const brandingSnapshot = campaign.headerSnapshot || (await getEmailBrandingConfig());

  async function processOneRecipient(r) {
    const freshStatus = await EmailCampaign.findById(campaign._id).select('status');
    if (!freshStatus || freshStatus.status === 'cancelled' || freshStatus.status === 'paused') {
      return;
    }

    const unsubscribeUrl = r.manageToken
      ? `${env.frontendUrl}/newsletter/preferences?token=${encodeURIComponent(r.manageToken)}`
      : `${env.frontendUrl}/settings?tab=notifications`;

    try {
      const rendered = await renderTemplateByKey(
        campaign.templateKey || 'app_announcement',
        {
          userName: r.name,
          userEmail: r.email,
          title: campaign.title,
          bodyMessage: campaign.textBody || campaign.title,
          dashboardUrl: env.frontendUrl,
          unsubscribeUrl,
          preferencesUrl: unsubscribeUrl,
        },
        {
          subject: campaign.subject,
          previewText: campaign.previewText,
          htmlBody: campaign.htmlBody,
          textBody: campaign.textBody,
          blocks: Array.isArray(campaign.blocks) && campaign.blocks.length ? campaign.blocks : undefined,
          stylePreset: campaign.stylePreset || 'minimal_clean',
          category: campaign.category,
          brandingSnapshot,
          includeUnsubscribeFooter: true,
          skipRequiredCheck: true,
        }
      );

      const res = await sendEmail({
        to: r.email,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        category: campaign.category,
        priority: 'low',
        templateKey: campaign.templateKey || 'app_announcement',
        campaignId: campaign._id,
        idempotencyKey: `campaign:${campaign._id}:${r.email}`,
        isBulkCampaign: true,
        tags: [`campaign_${campaign._id}`, campaign.category],
      });

      if (res?.duplicate) {
        // already counted in an earlier attempt before worker restart
      } else if (res?.skipped || res?.suppressed) {
        skippedCount += 1;
      } else {
        sentCount += 1;
        if (res?.status === 'accepted') acceptedCount += 1;
      }
    } catch (err) {
      failedCount += 1;
      logger.warn({ email: r.email, batchIndex, err: err?.message }, 'Campaign batch recipient failed');
    }
  }

  for (let i = 0; i < recipients.length; i += maxConcurrency) {
    const slice = recipients.slice(i, i + maxConcurrency);
    await Promise.all(slice.map(processOneRecipient));
  }

  const updated = await EmailCampaign.findByIdAndUpdate(
    campaign._id,
    {
      $inc: {
        completedBatches: 1,
        sentCount,
        acceptedCount,
        failedCount,
        skippedCount,
      },
    },
    { new: true }
  );

  if (
    updated &&
    !['cancelled', 'paused'].includes(updated.status) &&
    updated.completedBatches >= updated.totalBatches
  ) {
    updated.status = updated.failedCount > 0 && updated.sentCount === 0 ? 'failed' : 'sent';
    updated.completedAt = new Date();
    await updated.save();
  }

  return { batchIndex, sentCount, acceptedCount, failedCount, skippedCount };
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
        const emails = [...new Set([host.email, ...(sm.invitees || []).map((i) => i.email)])].filter(Boolean);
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
              priority: 'normal',
              templateKey: rule.templateKey,
              idempotencyKey: idem,
            });
            if (!r?.skipped && !r?.duplicate) triggeredCount += 1;
          } catch {
            // recorded in EmailLog by sendEmail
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
    } else if (rule.trigger === 'post_meeting_followup') {
      const lookbackMs = (rule.offsetMinutes || 10) * 60_000;
      const since = new Date(Date.now() - lookbackMs - 30 * 60_000);
      const before = new Date(Date.now() - lookbackMs);
      const endedMeetings = await Meeting.find({
        status: 'ended',
        endedAt: { $gte: since, $lte: before },
      }).limit(15);

      for (const m of endedMeetings) {
        const host = await User.findById(m.hostId).select('name email preferences.notifications');
        if (!host || host.preferences?.notifications?.emailEnabled === false) continue;
        const idem = `auto:followup:${m._id}:${host.email.toLowerCase()}`;
        try {
          const rendered = await renderTemplateByKey(rule.templateKey, {
            userName: host.name,
            meetingTitle: m.title,
            meetingUrl: `${env.frontendUrl}/meetings/${m.meetingCode}/summary`,
          });
          const r = await sendEmail({
            to: host.email,
            subject: rendered.subject,
            html: rendered.html,
            text: rendered.text,
            category: 'transactional',
            priority: 'normal',
            templateKey: rule.templateKey,
            idempotencyKey: idem,
          });
          if (!r?.skipped && !r?.duplicate) triggeredCount += 1;
        } catch {
          // recorded in EmailLog
        }
      }
      rule.lastRunAt = new Date();
      rule.totalSent += triggeredCount;
      await rule.save();
    } else if (rule.trigger === 'user_inactivity') {
      const cutoff = new Date(Date.now() - Math.max(7, rule.inactivityDays || 45) * 86400_000);
      const inactiveUsers = await User.find({
        isActive: true,
        lastActiveAt: { $lt: cutoff },
      })
        .select('name email preferences.notifications')
        .limit(10);

      for (const u of inactiveUsers) {
        if (u.preferences?.notifications?.emailEnabled === false) continue;
        const monthStamp = new Date().toISOString().slice(0, 7);
        const idem = `auto:inactivity:${u._id}:${monthStamp}`;
        try {
          const rendered = await renderTemplateByKey(rule.templateKey, {
            userName: u.name,
            dashboardUrl: env.frontendUrl,
          });
          const r = await sendEmail({
            to: u.email,
            subject: rendered.subject,
            html: rendered.html,
            text: rendered.text,
            category: 'app_update',
            priority: 'low',
            templateKey: rule.templateKey,
            idempotencyKey: idem,
          });
          if (!r?.skipped && !r?.duplicate) triggeredCount += 1;
        } catch {
          // recorded in EmailLog
        }
      }
      rule.lastRunAt = new Date();
      await rule.save();
    }
  }

  return { processed: triggeredCount };
}
