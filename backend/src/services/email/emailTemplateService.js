import mongoose from 'mongoose';
import { EmailTemplate } from '../../database/models/index.js';
import { ApiError } from '../../utils/ApiError.js';

export function escapeEmailVar(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeEmailHtml(html) {
  return String(html || '')
    .replace(/<\s*script[^>]*>[\s\S]*?<\s*\/\s*script>/gi, '')
    .replace(/<\s*(iframe|object|embed|form|link|meta|base)[^>]*>[\s\S]*?(<\s*\/\s*\1>)?/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(['"])\s*(javascript:|vbscript:|data:text\/html)/gi, '$1=$2#blocked:');
}

export function interpolateTemplateString(tpl, variables = {}, { escapeValues = true } = {}) {
  return String(tpl || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key) => {
    const val = variables[key] ?? '';
    return escapeValues ? escapeEmailVar(val) : String(val);
  });
}

export const DEFAULT_TEMPLATES = [
  {
    key: 'welcome',
    name: 'Welcome to Meridian',
    category: 'transactional',
    description: 'Sent after new private account registration.',
    variables: ['userName', 'appName', 'dashboardUrl'],
    subject: 'Welcome to {{appName}}, {{userName}}',
    htmlBody:
      '<p>Hi {{userName}},</p><p>Your private <strong>{{appName}}</strong> account is ready. You can start instant calls, schedule meetings, and connect your personal cloud drive in Settings.</p><p><a href="{{dashboardUrl}}">Open your dashboard</a></p>',
    textBody: 'Hi {{userName}}, your {{appName}} account is ready at {{dashboardUrl}}.',
  },
  {
    key: 'email_verification',
    name: 'Account Email Verification',
    category: 'security',
    description: 'Verifies account email ownership.',
    variables: ['userName', 'appName', 'verifyUrl'],
    subject: 'Verify your {{appName}} email address',
    htmlBody:
      '<p>Hi {{userName}},</p><p>Confirm your email address by opening the link below:</p><p><a href="{{verifyUrl}}">Verify email</a></p>',
    textBody: 'Verify your {{appName}} email: {{verifyUrl}}',
  },
  {
    key: 'password_reset',
    name: 'Password Reset',
    category: 'security',
    description: 'Password recovery email with expiring reset link.',
    variables: ['userName', 'resetUrl', 'expiresMinutes', 'appName'],
    subject: 'Reset your {{appName}} password',
    htmlBody:
      '<p>Hi {{userName}},</p><p>We received a request to reset your password. This link expires in {{expiresMinutes}} minutes.</p><p><a href="{{resetUrl}}">Reset Password</a></p>',
    textBody: 'Reset your {{appName}} password ({{expiresMinutes}} min): {{resetUrl}}',
  },
  {
    key: 'security_alert',
    name: 'Account Security Alert',
    category: 'security',
    description: 'Sent when passwords, sessions, 2FA, or roles change.',
    variables: ['userName', 'eventTitle', 'eventDetails', 'timestamp', 'appName'],
    subject: 'Security alert: {{eventTitle}}',
    htmlBody:
      '<p>Hi {{userName}},</p><p>{{eventDetails}}</p><p><strong>Time:</strong> {{timestamp}}</p>',
    textBody: 'Security alert ({{eventTitle}}): {{eventDetails}} at {{timestamp}}',
  },
  {
    key: 'meeting_invite',
    name: 'Meeting Invitation',
    category: 'meeting_reminder',
    description: 'Sent to invited attendees when a meeting is scheduled.',
    variables: ['hostName', 'meetingTitle', 'meetingCode', 'meetingDate', 'meetingTime', 'meetingUrl', 'appName'],
    subject: 'Invitation: {{meetingTitle}} ({{meetingCode}})',
    htmlBody:
      '<p><strong>{{hostName}}</strong> invited you to <strong>{{meetingTitle}}</strong>.</p><p><strong>When:</strong> {{meetingDate}} at {{meetingTime}}<br/><strong>Code:</strong> {{meetingCode}}</p><p><a href="{{meetingUrl}}">Join Meeting</a></p>',
    textBody: '{{hostName}} invited you to {{meetingTitle}} ({{meetingCode}}): {{meetingUrl}}',
  },
  {
    key: 'meeting_reminder',
    name: 'Scheduled Meeting Reminder',
    category: 'meeting_reminder',
    description: 'Sent ahead of a scheduled call.',
    variables: ['userName', 'hostName', 'meetingTitle', 'meetingCode', 'meetingDate', 'meetingTime', 'meetingUrl', 'appName'],
    subject: 'Reminder: {{meetingTitle}} starts soon ({{meetingCode}})',
    htmlBody:
      '<p>Hi {{userName}},</p><p>Reminder that <strong>{{meetingTitle}}</strong> hosted by {{hostName}} begins on {{meetingDate}} at {{meetingTime}}.</p><p><a href="{{meetingUrl}}">Join Meeting</a></p>',
    textBody: 'Reminder: {{meetingTitle}} begins {{meetingDate}} {{meetingTime}}. Join: {{meetingUrl}}',
  },
  {
    key: 'post_meeting_followup',
    name: 'Post-Meeting Follow-Up',
    category: 'transactional',
    description: 'Optional follow-up summary link sent after a meeting ends.',
    variables: ['userName', 'meetingTitle', 'meetingUrl', 'appName'],
    subject: 'Follow-up from {{meetingTitle}}',
    htmlBody:
      '<p>Hi {{userName}},</p><p>Your meeting <strong>{{meetingTitle}}</strong> has ended. Review history, notes, or transcripts from your dashboard.</p><p><a href="{{meetingUrl}}">View Details</a></p>',
    textBody: 'Follow-up for {{meetingTitle}}: {{meetingUrl}}',
  },
  {
    key: 'recording_ready',
    name: 'Recording Ready Notification',
    category: 'transactional',
    description: 'Sent to the recording owner after upload finishes.',
    variables: ['userName', 'meetingTitle', 'recordingLink', 'destination', 'appName'],
    subject: 'Recording ready: {{meetingTitle}}',
    htmlBody:
      '<p>Hi {{userName}},</p><p>Your recording for <strong>{{meetingTitle}}</strong> is saved in {{destination}}.</p><p><a href="{{recordingLink}}">Open Recordings</a></p>',
    textBody: 'Recording ready for {{meetingTitle}} ({{destination}}): {{recordingLink}}',
  },
  {
    key: 'recording_failed',
    name: 'Recording Upload Failed',
    category: 'transactional',
    description: 'Alerts the owner when a cloud upload fails.',
    variables: ['userName', 'meetingTitle', 'errorMessage', 'recordingLink', 'appName'],
    subject: 'Action needed: Recording upload failed ({{meetingTitle}})',
    htmlBody:
      '<p>Hi {{userName}},</p><p>Could not upload recording for <strong>{{meetingTitle}}</strong>: {{errorMessage}}</p><p><a href="{{recordingLink}}">Retry Upload</a></p>',
    textBody: 'Recording upload failed for {{meetingTitle}} ({{errorMessage}}): {{recordingLink}}',
  },
  {
    key: 'storage_disconnected',
    name: 'Cloud Storage Disconnected',
    category: 'security',
    description: 'Alerts a user if Google Drive, OneDrive, or Dropbox authorization expired or disconnected.',
    variables: ['userName', 'providerName', 'settingsUrl', 'appName'],
    subject: 'Action needed: Reconnect {{providerName}} on {{appName}}',
    htmlBody:
      '<p>Hi {{userName}},</p><p>Your <strong>{{providerName}}</strong> connection expired or was revoked. Reconnect it in Settings to resume automatic recording uploads.</p><p><a href="{{settingsUrl}}">Open Storage Settings</a></p>',
    textBody: 'Your {{providerName}} connection expired. Reconnect at {{settingsUrl}}.',
  },
  {
    key: 'user_inactivity',
    name: 'Account Inactivity Check-In',
    category: 'app_update',
    description: 'Gentle check-in notification configured by admins.',
    variables: ['userName', 'appName', 'dashboardUrl'],
    subject: 'Checking in from {{appName}}',
    htmlBody:
      '<p>Hi {{userName}},</p><p>We wanted to let you know your private {{appName}} workspace remains active and ready whenever you need it.</p><p><a href="{{dashboardUrl}}">Visit {{appName}}</a></p>',
    textBody: 'Hi {{userName}}, your {{appName}} account awaits at {{dashboardUrl}}.',
  },
  {
    key: 'app_announcement',
    name: 'Application Announcement & Maintenance',
    category: 'app_update',
    description: 'Admin-authored feature or maintenance bulletin.',
    variables: ['userName', 'title', 'bodyMessage', 'dashboardUrl', 'appName'],
    subject: '{{appName}} Update: {{title}}',
    htmlBody:
      '<p>Hi {{userName}},</p><h2>{{title}}</h2><p>{{bodyMessage}}</p><p><a href="{{dashboardUrl}}">Open {{appName}}</a></p>',
    textBody: '{{appName}} Update — {{title}}: {{bodyMessage}} ({{dashboardUrl}})',
  },
  {
    key: 'newsletter_verification',
    name: 'Newsletter Double Opt-In Verification',
    category: 'newsletter',
    description: 'Confirmation email for homepage newsletter subscribers.',
    variables: ['userName', 'verifyUrl', 'preferencesUrl', 'appName'],
    subject: 'Confirm your {{appName}} newsletter subscription',
    htmlBody:
      '<p>Hi {{userName}},</p><p>Please confirm your subscription to {{appName}} product updates:</p><p><a href="{{verifyUrl}}">Confirm Subscription</a></p><p>Manage preferences: {{preferencesUrl}}</p>',
    textBody: 'Confirm your {{appName}} newsletter subscription: {{verifyUrl}}',
  },
];

export async function ensureDefaultEmailTemplates() {
  if (mongoose.connection.readyState !== 1) return [];
  for (const tpl of DEFAULT_TEMPLATES) {
    await EmailTemplate.findOneAndUpdate(
      { key: tpl.key },
      {
        $setOnInsert: {
          ...tpl,
          defaultSubject: tpl.subject,
          defaultHtmlBody: tpl.htmlBody,
          defaultTextBody: tpl.textBody,
          enabled: true,
        },
      },
      { upsert: true, new: true }
    );
  }
  return EmailTemplate.find().sort({ category: 1, key: 1 });
}

export async function listEmailTemplates() {
  return ensureDefaultEmailTemplates();
}

export async function updateEmailTemplate(key, patch = {}, actorUserId = null) {
  await ensureDefaultEmailTemplates();
  const doc = await EmailTemplate.findOne({ key });
  if (!doc) throw ApiError.notFound('Email template not found', 'TEMPLATE_NOT_FOUND');

  if (typeof patch.name === 'string' && patch.name.trim()) doc.name = patch.name.trim();
  if (typeof patch.subject === 'string' && patch.subject.trim()) {
    doc.subject = patch.subject.trim();
  }
  if (typeof patch.htmlBody === 'string') {
    doc.htmlBody = sanitizeEmailHtml(patch.htmlBody);
  }
  if (typeof patch.textBody === 'string') doc.textBody = patch.textBody;
  if (typeof patch.enabled === 'boolean') doc.enabled = patch.enabled;
  doc.updatedBy = actorUserId;
  await doc.save();
  return doc;
}

export async function restoreDefaultEmailTemplate(key, actorUserId = null) {
  await ensureDefaultEmailTemplates();
  const doc = await EmailTemplate.findOne({ key });
  if (!doc) throw ApiError.notFound('Email template not found', 'TEMPLATE_NOT_FOUND');
  doc.subject = doc.defaultSubject;
  doc.htmlBody = doc.defaultHtmlBody;
  doc.textBody = doc.defaultTextBody;
  doc.enabled = true;
  doc.updatedBy = actorUserId;
  await doc.save();
  return doc;
}

export async function renderTemplateByKey(key, variables = {}, customOverrides = {}) {
  await ensureDefaultEmailTemplates();
  const doc = await EmailTemplate.findOne({ key });
  const appVars = {
    appName: 'Meridian',
    userName: 'Alex Morgan',
    hostName: 'Jordan Lee',
    meetingTitle: 'Weekly Architecture Review',
    meetingCode: 'kxp-4920-mrv',
    meetingDate: 'Monday, Dec 22',
    meetingTime: '10:00 AM UTC',
    meetingUrl: 'https://example.com/join/kxp-4920-mrv',
    recordingLink: 'https://example.com/recordings',
    dashboardUrl: 'https://example.com/',
    settingsUrl: 'https://example.com/settings?tab=recording',
    resetUrl: 'https://example.com/reset-password',
    verifyUrl: 'https://example.com/newsletter/verify',
    preferencesUrl: 'https://example.com/newsletter/preferences',
    expiresMinutes: '30',
    destination: 'Google Drive',
    providerName: 'Google Drive',
    errorMessage: 'Network timeout during upload',
    eventTitle: 'New login detected',
    eventDetails: 'Signed in from a recognized browser.',
    timestamp: new Date().toUTCString(),
    title: 'New Platform Update',
    bodyMessage: 'Personal cloud storage and upgraded diagnostics are now live.',
    ...variables,
  };

  if (!doc && !customOverrides.subject) {
    throw ApiError.notFound('Email template not found', 'TEMPLATE_NOT_FOUND');
  }

  const rawSubject = customOverrides.subject ?? doc.subject;
  const rawHtml = sanitizeEmailHtml(customOverrides.htmlBody ?? doc.htmlBody);
  const rawText = customOverrides.textBody ?? doc.textBody;

  const subject = interpolateTemplateString(rawSubject, appVars, { escapeValues: false });
  const innerHtml = interpolateTemplateString(rawHtml, appVars, { escapeValues: true });
  const text = interpolateTemplateString(rawText, appVars, { escapeValues: false });

  const html = `
    <div style="font-family:'Inter',-apple-system,BlinkMacSystemFont,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0F172A;background:#F8FAFC;">
      <div style="background:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;padding:28px;">
        <div style="font-size:12px;font-weight:600;color:#2563EB;text-transform:uppercase;letter-spacing:0.05em;">${escapeEmailVar(appVars.appName)}</div>
        <div style="margin-top:12px;color:#334155;font-size:14px;line-height:1.6;">${innerHtml}</div>
      </div>
    </div>`;

  return {
    key,
    enabled: doc ? doc.enabled : true,
    category: doc?.category || 'transactional',
    subject,
    html,
    text,
  };
}
