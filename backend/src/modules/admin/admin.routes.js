import { Router } from 'express';
import {
  requireAnyPermission,
  requireOwner,
  requirePermission,
} from '../../middleware/auth.js';
import { adminRateLimiter } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import * as ctrl from './admin.controller.js';
import * as extCtrl from './adminExtended.controller.js';
import {
  createLegalRevisionSchema,
  legalSettingsSchema,
  updateLegalRevisionSchema,
  updateUserStatusSchema,
} from './admin.validator.js';

const router = Router();

// Public OAuth callback for Admin Gmail SMTP connection (protected via signed JWT state)
router.get('/email/gmail/callback', extCtrl.handleGmailOAuthCallback);

router.use(adminRateLimiter);

router.get('/overview', ...requirePermission('view_overview'), ctrl.overview);
router.get('/analytics', ...requireAnyPermission(['view_analytics', 'view_overview']), extCtrl.analytics);
router.get('/analytics/export', ...requirePermission('view_analytics'), extCtrl.exportAnalytics);
router.get('/health', ...requireAnyPermission(['view_overview', 'view_analytics']), ctrl.systemHealth);
router.get('/audit-logs', ...requirePermission('view_audit_logs'), extCtrl.listAuditLogs);

// Users
router.get('/users', ...requirePermission('view_users'), ctrl.listUsers);
router.get('/users/:id', ...requirePermission('view_users'), ctrl.getUserDetails);
router.patch('/users/:id/status', ...requirePermission('manage_users'), validate(updateUserStatusSchema), ctrl.updateUserStatus);
router.post('/users/:id/revoke-sessions', ...requirePermission('revoke_sessions'), ctrl.revokeUserSessions);
router.patch('/users/:id/role', ...requireOwner, extCtrl.assignUserRole);

// Roles & Permissions (Owner protected)
router.get('/roles', ...requirePermission('manage_roles'), extCtrl.listRoles);
router.post('/roles', ...requireOwner, extCtrl.createRole);
router.patch('/roles/:key', ...requireOwner, extCtrl.updateRole);
router.delete('/roles/:key', ...requireOwner, extCtrl.deleteRole);

// Meetings
router.get('/meetings', ...requirePermission('view_meetings'), ctrl.listMeetings);
router.get('/meetings/:id', ...requirePermission('view_meetings'), ctrl.getMeetingDetails);
router.delete('/meetings/:id', ...requirePermission('manage_meetings'), ctrl.deleteMeeting);

// Support / Observer Mode & Admin Emergency Intervention
router.get('/support/policy', ...requireAnyPermission(['enter_support_observer_mode', 'admin_intervention', 'view_audit_logs']), extCtrl.getSupportPolicyAdmin);
router.patch('/support/policy', ...requireOwner, extCtrl.saveSupportPolicyAdmin);
router.get('/support/sessions', ...requireAnyPermission(['enter_support_observer_mode', 'admin_intervention', 'view_audit_logs']), extCtrl.listSupport);
router.get('/support/users/:id', ...requirePermission('view_users'), extCtrl.accountSupportProfileAdmin);
router.post('/support/meetings/:code/request', ...requirePermission('enter_support_observer_mode'), extCtrl.requestObserver);
router.post('/support/sessions/:sessionId/join', ...requirePermission('enter_support_observer_mode'), extCtrl.joinObserver);
router.post('/support/sessions/:sessionId/end', ...requireAnyPermission(['enter_support_observer_mode', 'admin_intervention', 'manage_meetings']), extCtrl.closeSupport);
router.post('/support/interventions/:code/start', ...requirePermission('admin_intervention'), extCtrl.startInterventionAdmin);
router.get('/support/interventions/:sessionId/diagnostics', ...requirePermission('admin_intervention'), extCtrl.interventionDiagnosticsAdmin);
router.post('/support/interventions/:sessionId/action', ...requirePermission('admin_intervention'), extCtrl.interventionActionAdmin);

// Authentication Settings (Google Sign-In & Email OTP)
router.get('/auth/settings', ...requirePermission('manage_auth_settings'), extCtrl.getAuthSettingsAdmin);
router.patch('/auth/settings', ...requirePermission('manage_auth_settings'), extCtrl.saveAuthSettingsAdmin);

// Recordings & Storage Files
router.get('/recordings', ...requirePermission('view_recordings'), ctrl.listRecordings);
router.get('/recordings/:id/download', ...requireAnyPermission(['access_recordings_with_consent', 'view_recordings']), ctrl.getRecordingDownload);
router.delete('/recordings/:id', ...requirePermission('manage_recording_policies'), ctrl.deleteRecording);
router.get('/files', ...requirePermission('view_recordings'), ctrl.listFiles);
router.delete('/files/:id', ...requirePermission('manage_recording_policies'), ctrl.deleteFile);

// Storage Providers & Recording/Retention Policy
router.get('/storage/policy', ...requireAnyPermission(['manage_storage_providers', 'manage_recording_policies']), extCtrl.getStoragePolicyAdmin);
router.patch('/storage/policy', ...requireAnyPermission(['manage_storage_providers', 'manage_recording_policies']), extCtrl.saveStoragePolicyAdmin);
router.post('/storage/retention/preview', ...requirePermission('manage_recording_policies'), extCtrl.previewRetentionAdmin);

// Email Infrastructure, Studio, Templates, Automations, Announcements
router.get('/email/overview', ...requireAnyPermission(['manage_email_config', 'create_email_campaigns', 'approve_email_campaigns', 'send_email_campaigns']), extCtrl.emailOverview);
router.patch('/email/config', ...requirePermission('manage_email_config'), extCtrl.saveEmailConfig);
router.patch('/email/queue', ...requirePermission('manage_email_config'), extCtrl.saveEmailQueueSettings);
router.post('/email/sender-preview', ...requireAnyPermission(['manage_email_config', 'create_email_campaigns', 'send_email_campaigns']), extCtrl.previewSender);
router.post('/email/verify', ...requirePermission('manage_email_config'), extCtrl.verifyEmailConfig);
router.post('/email/test', ...requirePermission('manage_email_config'), extCtrl.sendTestEmail);
router.get('/email/branding', ...requireAnyPermission(['manage_email_config', 'create_email_campaigns', 'send_email_campaigns']), extCtrl.getEmailBranding);
router.patch('/email/branding', ...requirePermission('manage_email_config'), extCtrl.saveEmailBranding);
router.get('/email/gmail/connect-url', ...requirePermission('manage_email_config'), extCtrl.getGmailConnectUrl);
router.get('/email/templates', ...requireAnyPermission(['manage_email_config', 'create_email_campaigns', 'send_email_campaigns']), extCtrl.getTemplates);
router.post('/email/templates', ...requirePermission('manage_email_config'), extCtrl.createTemplate);
router.post('/email/templates/:key/duplicate', ...requirePermission('manage_email_config'), extCtrl.duplicateTemplate);
router.delete('/email/templates/:key', ...requirePermission('manage_email_config'), extCtrl.removeTemplate);
router.patch('/email/templates/:key', ...requirePermission('manage_email_config'), extCtrl.editTemplate);
router.post('/email/templates/:key/restore', ...requirePermission('manage_email_config'), extCtrl.resetTemplate);
router.post('/email/templates/:key/versions/:version/restore', ...requirePermission('manage_email_config'), extCtrl.restoreTemplateVer);
router.post('/email/templates/:key/preview', ...requireAnyPermission(['manage_email_config', 'create_email_campaigns', 'send_email_campaigns']), extCtrl.previewTemplate);
router.get('/email/automations', ...requireAnyPermission(['manage_email_config', 'send_email_campaigns']), extCtrl.getAutomations);
router.patch('/email/automations/:key', ...requirePermission('manage_email_config'), extCtrl.editAutomation);
router.post('/email/campaigns/estimate', ...requireAnyPermission(['create_email_campaigns', 'approve_email_campaigns', 'send_email_campaigns']), extCtrl.estimateCampaign);
router.post('/email/campaigns', ...requireAnyPermission(['create_email_campaigns', 'approve_email_campaigns', 'send_email_campaigns']), extCtrl.createCampaign);
router.post('/email/campaigns/:id/queue', ...requireAnyPermission(['approve_email_campaigns', 'send_email_campaigns']), extCtrl.queueCampaign);
router.post('/email/campaigns/:id/pause', ...requireAnyPermission(['approve_email_campaigns', 'send_email_campaigns']), extCtrl.pauseCampaignById);
router.post('/email/campaigns/:id/resume', ...requireAnyPermission(['approve_email_campaigns', 'send_email_campaigns']), extCtrl.resumeCampaignById);
router.post('/email/campaigns/:id/duplicate', ...requireAnyPermission(['create_email_campaigns', 'approve_email_campaigns', 'send_email_campaigns']), extCtrl.duplicateCampaignById);
router.post('/email/campaigns/:id/cancel', ...requireAnyPermission(['approve_email_campaigns', 'send_email_campaigns']), extCtrl.cancelCampaignById);

// Newsletter Subscribers
router.get('/newsletter/subscribers', ...requirePermission('manage_subscribers'), extCtrl.listSubscribers);
router.patch('/newsletter/subscribers/:id', ...requirePermission('manage_subscribers'), extCtrl.updateSubscriberAdmin);
router.delete('/newsletter/subscribers/:id', ...requirePermission('manage_subscribers'), extCtrl.deleteSubscriberAdmin);
router.get('/newsletter/export', ...requirePermission('manage_subscribers'), extCtrl.exportSubscribers);

// AI Configuration & Monitoring
router.get('/ai/config', ...requireAnyPermission(['configure_ai', 'view_ai_usage']), extCtrl.getAiAdmin);
router.patch('/ai/config', ...requirePermission('configure_ai'), extCtrl.saveAiAdmin);
router.post('/ai/test', ...requirePermission('configure_ai'), extCtrl.testAiAdmin);

// Rate Limits
router.get('/rate-limits', ...requireAnyPermission(['manage_rate_limits', 'view_audit_logs']), extCtrl.getRateLimitsAdmin);
router.patch('/rate-limits/:category', ...requirePermission('manage_rate_limits'), extCtrl.saveRateLimitAdmin);

// Meeting Reminders (Global Policy & Monitoring)
router.get('/reminders/settings', ...requireAnyPermission(['manage_app_settings', 'manage_email_config', 'view_overview']), extCtrl.getReminderSettingsAdmin);
router.patch('/reminders/settings', ...requireAnyPermission(['manage_app_settings', 'manage_email_config']), extCtrl.saveReminderSettingsAdmin);
router.get('/reminders/monitoring', ...requireAnyPermission(['manage_app_settings', 'manage_email_config', 'view_overview']), extCtrl.getReminderMonitoringAdmin);
router.post('/reminders/process-due', ...requireAnyPermission(['manage_app_settings', 'manage_email_config']), extCtrl.processDueRemindersAdmin);
router.post('/reminders/:id/retry', ...requireAnyPermission(['manage_app_settings', 'manage_email_config']), extCtrl.retryReminderAdmin);
router.post('/reminders/:id/cancel', ...requireAnyPermission(['manage_app_settings', 'manage_email_config']), extCtrl.cancelReminderAdmin);

// Legal Management
router.get('/legal/overview', ...requireAnyPermission(['manage_legal', 'manage_app_settings']), ctrl.legalOverview);
router.patch('/legal/settings', ...requirePermission('manage_legal'), validate(legalSettingsSchema), ctrl.updateLegalSettings);
router.post(
  '/legal/documents/:slug/revisions',
  ...requirePermission('manage_legal'),
  validate(createLegalRevisionSchema),
  ctrl.createLegalRevision
);
router.patch('/legal/revisions/:id', ...requirePermission('manage_legal'), validate(updateLegalRevisionSchema), ctrl.updateLegalRevision);
router.post('/legal/revisions/:id/publish', ...requirePermission('manage_legal'), ctrl.publishLegalRevision);
router.post('/legal/revisions/:id/unpublish', ...requirePermission('manage_legal'), ctrl.unpublishLegalRevision);
router.get('/legal/acceptances', ...requireAnyPermission(['manage_legal', 'view_audit_logs']), ctrl.listLegalAcceptances);

export default router;
