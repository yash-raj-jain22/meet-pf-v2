import { env } from '../../config/env.js';
import {
  AdminAuditLog,
  NewsletterSubscriber,
} from '../../database/models/index.js';
import { getApplicationAnalytics } from '../../services/adminAnalyticsService.js';
import {
  getAiMonitoringStats,
  getMaskedAiConfig,
  updateAiConfig,
} from '../../services/ai/aiConfigService.js';
import { testAiProviderConnection } from '../../services/aiSummaryService.js';
import { getEmailDashboardAnalytics } from '../../services/email/emailAnalyticsService.js';
import {
  cancelCampaign,
  createAndQueueCampaign,
  ensureDefaultAutomationRules,
  queueExistingCampaign,
  resolveCampaignRecipients,
  updateAutomationRule,
} from '../../services/email/emailAutomationService.js';
import {
  completeGmailOAuthCallback,
  createGmailOAuthConnectUrl,
  getMaskedEmailConfig,
  updateEmailConfig,
} from '../../services/email/emailConfigService.js';
import {
  listEmailTemplates,
  renderTemplateByKey,
  restoreDefaultEmailTemplate,
  updateEmailTemplate,
} from '../../services/email/emailTemplateService.js';
import { sendEmail, verifyEmailProviders } from '../../services/emailService.js';
import {
  getRateLimitOverview,
  updateRateLimitRule,
} from '../../services/rateLimitService.js';
import {
  ADMIN_PERMISSIONS,
  assignUserAdminRole,
  createCustomRole,
  deleteCustomRole,
  ensureSystemRoles,
  updateRolePermissions,
} from '../../services/rbacService.js';
import {
  getMaskedStoragePolicy,
  previewRetentionImpact,
  updateStoragePolicy,
} from '../../services/storage/storageConfigService.js';
import {
  endSupportSession,
  joinMeetingAsObserver,
  listSupportSessions,
  requestMeetingObserverAccess,
} from '../../services/supportModeService.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sanitizeSubscriber } from '../newsletter/newsletter.service.js';

async function audit(actor, action, targetType, targetId = '', targetLabel = '', metadata = {}, ipAddress = '') {
  await AdminAuditLog.create({
    actorUserId: actor._id,
    actorEmail: actor.email,
    actorName: actor.name,
    action,
    targetType,
    targetId: String(targetId),
    targetLabel,
    metadata,
    ipAddress,
  }).catch(() => {});
}

// ── ANALYTICS & EXPORT ──────────────────────────────────────────────
export const analytics = asyncHandler(async (req, res) => {
  const [appStats, aiStats] = await Promise.all([
    getApplicationAnalytics({ range: String(req.query.range || '30d') }),
    getAiMonitoringStats({ days: req.query.range === '7d' ? 7 : req.query.range === '90d' ? 90 : 30 }),
  ]);
  res.json({ ok: true, data: { ...appStats, ai: aiStats } });
});

export const exportAnalytics = asyncHandler(async (req, res) => {
  const data = await getApplicationAnalytics({ range: String(req.query.range || '30d') });
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="meridian-analytics-${data.range}.json"`);
  res.send(JSON.stringify(data, null, 2));
});

// ── AUDIT LOGS ──────────────────────────────────────────────────────
export const listAuditLogs = asyncHandler(async (req, res) => {
  const limit = Math.min(200, Math.max(10, Number(req.query.limit || 80)));
  const logs = await AdminAuditLog.find().sort({ createdAt: -1 }).limit(limit);
  res.json({ ok: true, data: { logs } });
});

// ── RBAC & ROLES ────────────────────────────────────────────────────
export const listRoles = asyncHandler(async (_req, res) => {
  const roles = await ensureSystemRoles();
  const roleChanges = await AdminAuditLog.find({
    action: { $in: ['role.created', 'role.updated', 'role.deleted', 'role.assigned', 'role.revoked'] },
  })
    .sort({ createdAt: -1 })
    .limit(30);
  res.json({ ok: true, data: { roles, permissions: ADMIN_PERMISSIONS, history: roleChanges } });
});

export const createRole = asyncHandler(async (req, res) => {
  const role = await createCustomRole({ ...req.body, actor: req.user, ipAddress: req.ip });
  res.status(201).json({ ok: true, data: { role } });
});

export const updateRole = asyncHandler(async (req, res) => {
  const role = await updateRolePermissions({
    roleKey: req.params.key,
    ...req.body,
    actor: req.user,
    ipAddress: req.ip,
  });
  res.json({ ok: true, data: { role } });
});

export const deleteRole = asyncHandler(async (req, res) => {
  const data = await deleteCustomRole({
    roleKey: req.params.key,
    actor: req.user,
    ipAddress: req.ip,
  });
  res.json({ ok: true, data });
});

export const assignUserRole = asyncHandler(async (req, res) => {
  const user = await assignUserAdminRole({
    targetUserId: req.params.id,
    adminRoleKey: req.body.adminRoleKey || '',
    actor: req.user,
    ipAddress: req.ip,
  });
  res.json({ ok: true, data: { user } });
});

// ── SUPPORT / OBSERVER MODE ─────────────────────────────────────────
export const listSupport = asyncHandler(async (_req, res) => {
  const sessions = await listSupportSessions();
  res.json({ ok: true, data: { sessions } });
});

export const requestObserver = asyncHandler(async (req, res) => {
  const session = await requestMeetingObserverAccess({
    meetingCode: req.params.code,
    reason: req.body.reason,
    durationMinutes: req.body.durationMinutes,
    actor: req.user,
    ipAddress: req.ip,
  });
  res.status(201).json({ ok: true, data: { session } });
});

export const joinObserver = asyncHandler(async (req, res) => {
  const data = await joinMeetingAsObserver({
    sessionId: req.params.sessionId,
    actor: req.user,
    ipAddress: req.ip,
  });
  res.json({ ok: true, data });
});

export const closeSupport = asyncHandler(async (req, res) => {
  const session = await endSupportSession({
    sessionId: req.params.sessionId,
    actor: req.user,
    ipAddress: req.ip,
  });
  res.json({ ok: true, data: { session } });
});

// ── EMAIL INFRASTRUCTURE, TEMPLATES, AUTOMATIONS & CAMPAIGNS ───────
export const emailOverview = asyncHandler(async (req, res) => {
  const [config, dashboard, status] = await Promise.all([
    getMaskedEmailConfig(),
    getEmailDashboardAnalytics({ days: Number(req.query.days || 30) }),
    verifyEmailProviders(),
  ]);
  res.json({ ok: true, data: { config, status, ...dashboard } });
});

export const saveEmailConfig = asyncHandler(async (req, res) => {
  const config = await updateEmailConfig(req.body, req.user._id);
  await audit(
    req.user,
    'email.config_updated',
    'system',
    'email',
    'Email Provider Settings',
    { primaryProvider: config.primaryProvider, fallbackProvider: config.fallbackProvider },
    req.ip
  );
  res.json({ ok: true, data: { config } });
});

export const verifyEmailConfig = asyncHandler(async (_req, res) => {
  const status = await verifyEmailProviders();
  res.json({ ok: true, data: { status } });
});

export const sendTestEmail = asyncHandler(async (req, res) => {
  const { to, provider = '', templateKey = '', subject, htmlBody } = req.body;
  if (!to) throw ApiError.badRequest('Recipient email is required');

  const content = templateKey
    ? await renderTemplateByKey(templateKey, { userName: req.user.name }, { subject, htmlBody })
    : {
        subject: subject || 'Meridian SMTP Configuration Test',
        html:
          htmlBody ||
          `<p>Hello ${req.user.name},</p><p>This test confirms email delivery is working cleanly via your Meridian Admin configuration.</p>`,
        text: 'Meridian email delivery test successful.',
      };

  const result = await sendEmail({
    to,
    subject: content.subject,
    html: content.html,
    text: content.text,
    category: 'transactional',
    templateKey: templateKey || 'smtp_test',
    forceProvider: provider,
  });

  res.json({ ok: true, data: { result } });
});

export const getGmailConnectUrl = asyncHandler(async (req, res) => {
  const returnTo = typeof req.query.returnTo === 'string' ? req.query.returnTo : '/admin?section=email';
  const authUrl = await createGmailOAuthConnectUrl(req.user._id, returnTo);
  res.json({ ok: true, data: { authUrl } });
});

export const handleGmailOAuthCallback = async (req, res) => {
  try {
    const { code, state, error } = req.query;
    if (error || !code) {
      return res.redirect(`${env.frontendUrl}/admin?section=email&gmail_error=${encodeURIComponent(String(error || 'cancelled'))}`);
    }
    const { returnTo } = await completeGmailOAuthCallback({
      code: String(code),
      state: String(state || ''),
    });
    const sep = returnTo.includes('?') ? '&' : '?';
    return res.redirect(`${env.frontendUrl}${returnTo}${sep}gmail=connected`);
  } catch (err) {
    return res.redirect(`${env.frontendUrl}/admin?section=email&gmail_error=${encodeURIComponent(err?.message || 'failed')}`);
  }
};

export const getTemplates = asyncHandler(async (_req, res) => {
  const templates = await listEmailTemplates();
  res.json({ ok: true, data: { templates } });
});

export const editTemplate = asyncHandler(async (req, res) => {
  const template = await updateEmailTemplate(req.params.key, req.body, req.user._id);
  await audit(req.user, 'email.template_updated', 'system', req.params.key, template.name, {}, req.ip);
  res.json({ ok: true, data: { template } });
});

export const resetTemplate = asyncHandler(async (req, res) => {
  const template = await restoreDefaultEmailTemplate(req.params.key, req.user._id);
  res.json({ ok: true, data: { template } });
});

export const previewTemplate = asyncHandler(async (req, res) => {
  const rendered = await renderTemplateByKey(
    req.params.key,
    req.body?.variables || {},
    req.body?.overrides || {}
  );
  res.json({ ok: true, data: rendered });
});

export const getAutomations = asyncHandler(async (_req, res) => {
  const rules = await ensureDefaultAutomationRules();
  res.json({ ok: true, data: { rules } });
});

export const editAutomation = asyncHandler(async (req, res) => {
  const rule = await updateAutomationRule(req.params.key, req.body, req.user._id);
  await audit(req.user, 'email.automation_updated', 'system', req.params.key, rule.name, { enabled: rule.enabled }, req.ip);
  res.json({ ok: true, data: { rule } });
});

export const estimateCampaign = asyncHandler(async (req, res) => {
  const recipients = await resolveCampaignRecipients(req.body);
  res.json({
    ok: true,
    data: { estimatedRecipients: recipients.length, sample: recipients.slice(0, 5) },
  });
});

export const createCampaign = asyncHandler(async (req, res) => {
  const result = await createAndQueueCampaign({ ...req.body, actorUserId: req.user._id });
  await audit(
    req.user,
    req.body.confirmed ? 'email.campaign_queued' : 'email.campaign_drafted',
    'system',
    String(result.campaign._id),
    result.campaign.title,
    { estimatedRecipients: result.estimatedRecipients },
    req.ip
  );
  res.status(201).json({ ok: true, data: result });
});

export const queueCampaign = asyncHandler(async (req, res) => {
  const campaign = await queueExistingCampaign(req.params.id, req.body?.scheduledFor);
  res.json({ ok: true, data: { campaign } });
});

export const cancelCampaignById = asyncHandler(async (req, res) => {
  const campaign = await cancelCampaign(req.params.id);
  await audit(req.user, 'email.campaign_cancelled', 'system', String(campaign._id), campaign.title, {}, req.ip);
  res.json({ ok: true, data: { campaign } });
});

// ── NEWSLETTER SUBSCRIBERS ──────────────────────────────────────────
export const listSubscribers = asyncHandler(async (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const status = String(req.query.status || 'all');
  const filter = {};
  if (status !== 'all') {
    if (status === 'suppressed') filter.suppressed = true;
    else filter.status = status;
  }
  if (q) {
    filter.$or = [{ email: new RegExp(q, 'i') }, { name: new RegExp(q, 'i') }];
  }
  const docs = await NewsletterSubscriber.find(filter).sort({ createdAt: -1 }).limit(200);
  res.json({ ok: true, data: { subscribers: docs.map(sanitizeSubscriber) } });
});

export const updateSubscriberAdmin = asyncHandler(async (req, res) => {
  const doc = await NewsletterSubscriber.findById(req.params.id);
  if (!doc) throw ApiError.notFound('Subscriber not found');
  if (Array.isArray(req.body.segments)) doc.segments = req.body.segments;
  if (typeof req.body.suppressed === 'boolean') {
    doc.suppressed = req.body.suppressed;
    if (doc.suppressed) {
      doc.status = 'suppressed';
      doc.suppressionReason = req.body.suppressionReason || 'manual';
      doc.suppressedAt = new Date();
    } else if (doc.verifiedAt) {
      doc.status = 'subscribed';
      doc.suppressionReason = '';
      doc.suppressedAt = null;
    }
  }
  await doc.save();
  res.json({ ok: true, data: { subscriber: sanitizeSubscriber(doc) } });
});

export const deleteSubscriberAdmin = asyncHandler(async (req, res) => {
  const doc = await NewsletterSubscriber.findByIdAndDelete(req.params.id);
  if (!doc) throw ApiError.notFound('Subscriber not found');
  res.json({ ok: true, data: { deleted: true } });
});

export const exportSubscribers = asyncHandler(async (_req, res) => {
  const subs = await NewsletterSubscriber.find({ status: 'subscribed', suppressed: false }).sort({ createdAt: -1 });
  const rows = [
    ['Email', 'Name', 'ProductUpdates', 'FeatureAnnouncements', 'Newsletters', 'VerifiedAt'].join(','),
    ...subs.map((s) =>
      [
        s.email,
        `"${String(s.name || '').replace(/"/g, '""')}"`,
        s.preferences?.productUpdates !== false,
        s.preferences?.featureAnnouncements !== false,
        s.preferences?.newsletters !== false,
        s.verifiedAt ? s.verifiedAt.toISOString() : '',
      ].join(',')
    ),
  ].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="meridian-subscribers.csv"');
  res.send(rows);
});

// ── AI CONFIGURATION & MONITORING ───────────────────────────────────
export const getAiAdmin = asyncHandler(async (req, res) => {
  const [config, monitoring] = await Promise.all([
    getMaskedAiConfig(),
    getAiMonitoringStats({ days: Number(req.query.days || 30) }),
  ]);
  res.json({ ok: true, data: { config, monitoring } });
});

export const saveAiAdmin = asyncHandler(async (req, res) => {
  const config = await updateAiConfig(req.body, req.user._id);
  await audit(
    req.user,
    'ai.config_updated',
    'system',
    'ai',
    'AI Provider Settings',
    { defaultProvider: config.defaultProvider, fallbackProvider: config.fallbackProvider },
    req.ip
  );
  res.json({ ok: true, data: { config } });
});

export const testAiAdmin = asyncHandler(async (req, res) => {
  const result = await testAiProviderConnection(req.body.provider, {
    apiKey: typeof req.body.apiKey === 'string' ? req.body.apiKey.trim() : '',
    model: typeof req.body.model === 'string' ? req.body.model.trim() : '',
  });
  res.json({ ok: true, data: { result } });
});

// ── STORAGE PROVIDERS & RETENTION POLICY ────────────────────────────
export const getStoragePolicyAdmin = asyncHandler(async (_req, res) => {
  const policy = await getMaskedStoragePolicy();
  res.json({ ok: true, data: { policy } });
});

export const saveStoragePolicyAdmin = asyncHandler(async (req, res) => {
  const policy = await updateStoragePolicy(req.body, req.user._id);
  await audit(
    req.user,
    'storage.policy_updated',
    'system',
    'storage_policy',
    'Recording & Storage Policy',
    {
      allowMeetingRecording: policy.allowMeetingRecording,
      allowPersistentRecordingStorage: policy.allowPersistentRecordingStorage,
      retentionEnabled: policy.retentionEnabled,
      retentionDays: policy.retentionDays,
    },
    req.ip
  );
  res.json({ ok: true, data: { policy } });
});

export const previewRetentionAdmin = asyncHandler(async (req, res) => {
  const impact = await previewRetentionImpact(req.body.days);
  res.json({ ok: true, data: impact });
});

// ── RATE LIMIT CONFIGURATION ────────────────────────────────────────
export const getRateLimitsAdmin = asyncHandler(async (_req, res) => {
  const data = await getRateLimitOverview();
  res.json({ ok: true, data });
});

export const saveRateLimitAdmin = asyncHandler(async (req, res) => {
  const rules = await updateRateLimitRule(req.params.category, req.body, req.user._id);
  await audit(
    req.user,
    'ratelimit.updated',
    'system',
    req.params.category,
    `Rate Limit: ${req.params.category}`,
    req.body,
    req.ip
  );
  res.json({ ok: true, data: { rules } });
});
