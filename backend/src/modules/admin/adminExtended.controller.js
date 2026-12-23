import { env } from '../../config/env.js';
import {
  AdminAuditLog,
  MeetingReminder,
  NewsletterSubscriber,
  ScheduledMeeting,
} from '../../database/models/index.js';
import {
  getRawReminderConfig,
  updateAdminReminderSettings,
} from '../../services/reminderConfigService.js';
import {
  getAdminReminderMonitoring,
  processDueReminders,
  syncMeetingReminders,
} from '../../services/reminderService.js';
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
  duplicateCampaign,
  ensureDefaultAutomationRules,
  pauseCampaign,
  queueExistingCampaign,
  resolveCampaignRecipients,
  resumeCampaign,
  updateAutomationRule,
} from '../../services/email/emailAutomationService.js';
import {
  completeGmailOAuthCallback,
  createGmailOAuthConnectUrl,
  getEmailQueueConfig,
  getMaskedEmailConfig,
  updateEmailConfig,
  updateEmailQueueConfig,
} from '../../services/email/emailConfigService.js';
import {
  createEmailTemplate,
  deleteEmailTemplate,
  duplicateEmailTemplate,
  EMAIL_STYLE_PRESETS,
  getEmailBrandingConfig,
  listEmailTemplates,
  renderTemplateByKey,
  restoreDefaultEmailTemplate,
  restoreTemplateVersion,
  SUPPORTED_BLOCK_TYPES,
  updateEmailBrandingConfig,
  updateEmailTemplate,
} from '../../services/email/emailTemplateService.js';
import {
  previewEffectiveSender,
  sendEmail,
  verifyEmailProviders,
} from '../../services/emailService.js';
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
  getAuthSettings,
  updateAuthSettings,
} from '../../services/authSettingsService.js';
import {
  endSupportSession,
  getAdminAccountSupportProfile,
  getInterventionMeetingDiagnostics,
  getSupportPolicy,
  joinMeetingAsObserver,
  listSupportSessions,
  performInterventionAction,
  requestMeetingObserverAccess,
  startAdminIntervention,
  updateSupportPolicy,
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

export const getSupportPolicyAdmin = asyncHandler(async (_req, res) => {
  const policy = await getSupportPolicy();
  res.json({ ok: true, data: { policy } });
});

export const saveSupportPolicyAdmin = asyncHandler(async (req, res) => {
  const policy = await updateSupportPolicy(req.body, req.user, req.ip);
  res.json({ ok: true, data: { policy } });
});

export const startInterventionAdmin = asyncHandler(async (req, res) => {
  const session = await startAdminIntervention({
    meetingCode: req.params.code,
    reason: req.body?.reason,
    durationMinutes: req.body?.durationMinutes,
    password: req.body?.password || '',
    totpCode: req.body?.totpCode || '',
    otpCode: req.body?.otpCode || '',
    actor: req.user,
    ipAddress: req.ip,
  });
  res.status(201).json({ ok: true, data: { session } });
});

export const interventionDiagnosticsAdmin = asyncHandler(async (req, res) => {
  const data = await getInterventionMeetingDiagnostics({
    sessionId: req.params.sessionId,
    actor: req.user,
  });
  res.json({ ok: true, data });
});

export const interventionActionAdmin = asyncHandler(async (req, res) => {
  const result = await performInterventionAction({
    sessionId: req.params.sessionId,
    action: req.body?.action,
    targetIdentity: req.body?.targetIdentity || '',
    reason: req.body?.reason || '',
    actor: req.user,
    ipAddress: req.ip,
  });
  res.json({ ok: true, data: result });
});

export const accountSupportProfileAdmin = asyncHandler(async (req, res) => {
  const data = await getAdminAccountSupportProfile(req.params.id);
  await audit(
    req.user,
    'support.account_profile_viewed',
    'user',
    req.params.id,
    data.account.email,
    {},
    req.ip
  );
  res.json({ ok: true, data });
});

// ── AUTHENTICATION & OTP CONFIGURATION ──────────────────────────────
export const getAuthSettingsAdmin = asyncHandler(async (_req, res) => {
  const settings = await getAuthSettings();
  res.json({ ok: true, data: { settings } });
});

export const saveAuthSettingsAdmin = asyncHandler(async (req, res) => {
  const settings = await updateAuthSettings(req.body, req.user._id);
  await audit(
    req.user,
    'auth.settings_updated',
    'system',
    'auth',
    'Authentication Settings',
    {
      googleSignInEnabled: settings.googleSignInEnabled,
      emailOtpLoginEnabled: settings.emailOtpLoginEnabled,
      requireEmailVerification: settings.requireEmailVerification,
    },
    req.ip
  );
  res.json({ ok: true, data: { settings } });
});

// ── EMAIL INFRASTRUCTURE, TEMPLATES, AUTOMATIONS & CAMPAIGNS ───────
export const emailOverview = asyncHandler(async (req, res) => {
  const [config, queueConfig, branding, dashboard, status] = await Promise.all([
    getMaskedEmailConfig(),
    getEmailQueueConfig(),
    getEmailBrandingConfig(),
    getEmailDashboardAnalytics({ days: Number(req.query.days || 30) }),
    verifyEmailProviders(),
  ]);
  res.json({ ok: true, data: { config, queueConfig, branding, status, ...dashboard } });
});

export const saveEmailConfig = asyncHandler(async (req, res) => {
  const config = await updateEmailConfig(req.body, req.user._id);
  await audit(
    req.user,
    'email.config_updated',
    'system',
    'email',
    'Email Provider Settings',
    {
      primaryProvider: config.primaryProvider,
      fallbackProvider: config.fallbackProvider,
      senderEmail: config.effectiveSender?.senderEmail || config.senderEmail || '',
    },
    req.ip
  );
  res.json({ ok: true, data: { config } });
});

export const saveEmailQueueSettings = asyncHandler(async (req, res) => {
  const queueConfig = await updateEmailQueueConfig(req.body, req.user._id);
  await audit(
    req.user,
    'email.queue_updated',
    'system',
    'email_queue',
    'Email Batch Queue Config',
    queueConfig,
    req.ip
  );
  res.json({ ok: true, data: { queueConfig } });
});

export const previewSender = asyncHandler(async (req, res) => {
  const sender = await previewEffectiveSender({
    category: req.body?.category || 'transactional',
    templateKey: req.body?.templateKey || '',
    forceProvider: req.body?.provider || '',
  });
  res.json({ ok: true, data: { sender } });
});

export const verifyEmailConfig = asyncHandler(async (_req, res) => {
  const status = await verifyEmailProviders();
  res.json({ ok: true, data: { status } });
});

export const sendTestEmail = asyncHandler(async (req, res) => {
  const {
    to,
    provider = '',
    templateKey = '',
    category = 'transactional',
    subject,
    htmlBody,
    blocks,
    stylePreset,
    previewText,
    variables = {},
  } = req.body;
  if (!to) throw ApiError.badRequest('Recipient email is required');

  const resolvedSender = await previewEffectiveSender({
    category,
    templateKey,
    forceProvider: provider,
  });

  const content = templateKey
    ? await renderTemplateByKey(
        templateKey,
        { userName: req.user.name, userEmail: req.user.email, ...variables },
        {
          ...(subject ? { subject } : {}),
          ...(htmlBody ? { htmlBody } : {}),
          ...(Array.isArray(blocks) && blocks.length ? { blocks } : {}),
          ...(stylePreset ? { stylePreset } : {}),
          ...(previewText ? { previewText } : {}),
          category,
          skipRequiredCheck: true,
        }
      )
    : {
        subject: subject || 'Meridian HTTPS Email API Configuration Test',
        html:
          htmlBody ||
          `<p>Hello ${req.user.name},</p><p>This test confirms email delivery is working over HTTPS APIs via your Meridian Admin configuration.</p>`,
        text: 'Meridian HTTPS email API delivery test successful.',
      };

  const result = await sendEmail({
    to,
    subject: content.subject,
    html: content.html,
    text: content.text,
    category,
    priority: 'high',
    templateKey: templateKey || 'api_test',
    templateOverride: content.templateOverride || null,
    forceProvider: provider,
  });

  res.json({ ok: true, data: { result, resolvedSender } });
});

export const getEmailBranding = asyncHandler(async (_req, res) => {
  const branding = await getEmailBrandingConfig();
  res.json({ ok: true, data: { branding } });
});

export const saveEmailBranding = asyncHandler(async (req, res) => {
  const branding = await updateEmailBrandingConfig(req.body, req.user._id);
  await audit(
    req.user,
    'email.branding_updated',
    'system',
    'email_studio_branding',
    'Email Studio Header & Footer Branding',
    { brandName: branding.brandName },
    req.ip
  );
  res.json({ ok: true, data: { branding } });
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

export const getTemplates = asyncHandler(async (req, res) => {
  const [templates, branding] = await Promise.all([
    listEmailTemplates({ category: String(req.query.category || ''), q: String(req.query.q || '') }),
    getEmailBrandingConfig(),
  ]);
  res.json({
    ok: true,
    data: {
      templates,
      branding,
      blockTypes: SUPPORTED_BLOCK_TYPES,
      stylePresets: Object.values(EMAIL_STYLE_PRESETS),
    },
  });
});

export const createTemplate = asyncHandler(async (req, res) => {
  const template = await createEmailTemplate(req.body, req.user._id);
  await audit(req.user, 'email.template_created', 'system', template.key, template.name, {}, req.ip);
  res.status(201).json({ ok: true, data: { template } });
});

export const duplicateTemplate = asyncHandler(async (req, res) => {
  const template = await duplicateEmailTemplate(req.params.key, req.user._id);
  await audit(req.user, 'email.template_duplicated', 'system', template.key, template.name, { source: req.params.key }, req.ip);
  res.status(201).json({ ok: true, data: { template } });
});

export const removeTemplate = asyncHandler(async (req, res) => {
  const result = await deleteEmailTemplate(req.params.key);
  await audit(req.user, 'email.template_deleted', 'system', req.params.key, req.params.key, {}, req.ip);
  res.json({ ok: true, data: result });
});

export const editTemplate = asyncHandler(async (req, res) => {
  const template = await updateEmailTemplate(req.params.key, req.body, req.user._id);
  await audit(req.user, 'email.template_updated', 'system', req.params.key, template.name, { version: template.version, status: template.status }, req.ip);
  res.json({ ok: true, data: { template } });
});

export const restoreTemplateVer = asyncHandler(async (req, res) => {
  const template = await restoreTemplateVersion(req.params.key, req.params.version, req.user._id);
  await audit(req.user, 'email.template_version_restored', 'system', req.params.key, template.name, { restoredFromVersion: Number(req.params.version) }, req.ip);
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
    { ...(req.body?.overrides || {}), skipRequiredCheck: true }
  );
  let effectiveSender = null;
  try {
    effectiveSender = await previewEffectiveSender({
      category: rendered.category,
      templateKey: req.params.key,
    });
  } catch {
    effectiveSender = null;
  }
  res.json({ ok: true, data: { ...rendered, effectiveSender } });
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
  const wantsConfirm = Boolean(req.body.confirmed);
  if (wantsConfirm) {
    const perms = req.adminPermissions || [];
    const canApprove =
      req.user?.role === 'owner' ||
      perms.includes('approve_email_campaigns') ||
      perms.includes('send_email_campaigns');
    if (!canApprove) {
      throw ApiError.forbidden(
        'Administrator permission "approve_email_campaigns" required to launch campaigns',
        'CAMPAIGN_APPROVAL_REQUIRED'
      );
    }
  }
  const result = await createAndQueueCampaign({ ...req.body, actorUserId: req.user._id });
  await audit(
    req.user,
    wantsConfirm ? 'email.campaign_queued' : 'email.campaign_drafted',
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
  await audit(req.user, 'email.campaign_approved_queued', 'system', String(campaign._id), campaign.title, {}, req.ip);
  res.json({ ok: true, data: { campaign } });
});

export const pauseCampaignById = asyncHandler(async (req, res) => {
  const campaign = await pauseCampaign(req.params.id);
  await audit(req.user, 'email.campaign_paused', 'system', String(campaign._id), campaign.title, {}, req.ip);
  res.json({ ok: true, data: { campaign } });
});

export const resumeCampaignById = asyncHandler(async (req, res) => {
  const campaign = await resumeCampaign(req.params.id);
  await audit(req.user, 'email.campaign_resumed', 'system', String(campaign._id), campaign.title, {}, req.ip);
  res.json({ ok: true, data: { campaign } });
});

export const duplicateCampaignById = asyncHandler(async (req, res) => {
  const result = await duplicateCampaign(req.params.id, req.user._id);
  res.status(201).json({ ok: true, data: result });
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

// ── REMINDER SETTINGS & MONITORING ──────────────────────────────────
export const getReminderSettingsAdmin = asyncHandler(async (_req, res) => {
  const [settings, monitoring] = await Promise.all([
    getRawReminderConfig(),
    getAdminReminderMonitoring({ limit: 15 }),
  ]);
  res.json({ ok: true, data: { settings, counts: monitoring.counts } });
});

export const saveReminderSettingsAdmin = asyncHandler(async (req, res) => {
  const settings = await updateAdminReminderSettings(req.body, req.user._id);
  await audit(
    req.user,
    'admin.reminders.config_updated',
    'system',
    'reminders',
    'Global Reminder Policy',
    {
      enabled: settings.enabled,
      channels: settings.channels,
      availableTimings: settings.availableTimings,
      defaultTimings: settings.defaultTimings,
    },
    req.ip
  );

  // Immediately enforce disabled system/channels across pending reminders without overwriting user prefs
  if (!settings.enabled) {
    await MeetingReminder.updateMany(
      { status: 'pending' },
      { $set: { status: 'cancelled', cancelledAt: new Date(), cancelReason: 'disabled_by_admin' } }
    );
  } else {
    const disabledChannels = ['email', 'in_app', 'browser'].filter((ch) => {
      if (ch === 'email') return !settings.channels.email;
      if (ch === 'in_app') return !settings.channels.inApp;
      return !settings.channels.browser;
    });
    if (disabledChannels.length) {
      await MeetingReminder.updateMany(
        { status: 'pending', channel: { $in: disabledChannels } },
        { $set: { status: 'cancelled', cancelledAt: new Date(), cancelReason: 'channel_disabled_by_admin' } }
      );
    }
    const upcoming = await ScheduledMeeting.find({
      status: 'upcoming',
      endTime: { $gte: new Date() },
    }).limit(50);
    for (const sm of upcoming) {
      await syncMeetingReminders(sm, { cancelReason: 'admin_policy_updated' }).catch(() => {});
    }
  }

  const monitoring = await getAdminReminderMonitoring({ limit: 15 });
  res.json({ ok: true, data: { settings, counts: monitoring.counts } });
});

export const getReminderMonitoringAdmin = asyncHandler(async (req, res) => {
  const data = await getAdminReminderMonitoring({
    status: req.query.status || '',
    channel: req.query.channel || '',
    meetingCode: req.query.meetingCode || '',
    dateFrom: req.query.dateFrom || '',
    dateTo: req.query.dateTo || '',
    limit: req.query.limit || 40,
  });
  res.json({ ok: true, data });
});

export const processDueRemindersAdmin = asyncHandler(async (req, res) => {
  const run = await processDueReminders();
  await audit(
    req.user,
    'admin.reminders.manual_sweep',
    'system',
    'reminders',
    'Manual Reminder Sweep',
    { processed: run.processed },
    req.ip
  );
  res.json({ ok: true, data: run });
});

export const retryReminderAdmin = asyncHandler(async (req, res) => {
  const rem = await MeetingReminder.findById(req.params.id);
  if (!rem) throw ApiError.notFound('Reminder not found');
  if (rem.meetingEndTime && new Date(rem.meetingEndTime) <= new Date()) {
    throw ApiError.badRequest('Cannot retry reminder for an already ended meeting');
  }
  rem.status = 'pending';
  rem.attemptCount = 0;
  rem.nextRetryAt = null;
  rem.leaseExpiresAt = null;
  rem.lastError = '';
  rem.cancelledAt = null;
  rem.cancelReason = '';
  await rem.save();
  res.json({ ok: true, data: { reminder: rem } });
});

export const cancelReminderAdmin = asyncHandler(async (req, res) => {
  const rem = await MeetingReminder.findOneAndUpdate(
    { _id: req.params.id, status: { $in: ['pending', 'processing'] } },
    {
      $set: {
        status: 'cancelled',
        cancelledAt: new Date(),
        cancelReason: 'cancelled_by_admin',
        leaseExpiresAt: null,
        nextRetryAt: null,
      },
    },
    { new: true }
  );
  if (!rem) throw ApiError.notFound('Pending reminder not found');
  res.json({ ok: true, data: { reminder: rem } });
});
