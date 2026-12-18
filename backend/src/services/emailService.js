import nodemailer from 'nodemailer';
import { env, isBrevoConfigured } from '../config/env.js';
import { logger } from '../config/logger.js';

let transporter = null;
let testTransportOverride = null;

export function setEmailTransportOverride(customTransport) {
  testTransportOverride = customTransport;
  transporter = null;
}

function getTransporter() {
  if (testTransportOverride) return testTransportOverride;
  if (!isBrevoConfigured()) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.brevo.smtpHost,
      port: env.brevo.smtpPort,
      secure: env.brevo.smtpPort === 465,
      requireTLS: env.brevo.smtpPort === 587,
      auth: {
        user: env.brevo.smtpUser,
        pass: env.brevo.smtpKey,
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
    });
  }
  return transporter;
}

export async function verifyBrevoConnection() {
  if (!isBrevoConfigured()) {
    return { configured: false, reachable: false, status: 'unconfigured' };
  }
  try {
    const client = getTransporter();
    await client.verify();
    return {
      configured: true,
      reachable: true,
      status: 'connected',
      host: env.brevo.smtpHost,
      port: env.brevo.smtpPort,
      senderEmail: env.brevo.senderEmail,
    };
  } catch (err) {
    logger.warn({ message: err?.message }, 'Brevo SMTP verification failed');
    return {
      configured: true,
      reachable: false,
      status: 'error',
      error: err?.message || 'SMTP verification failed',
    };
  }
}

export async function sendEmail({ to, subject, html, text, attachments = [] }) {
  const client = getTransporter();
  if (!client) {
    logger.info({ to, subject }, 'Brevo SMTP not configured; skipping outbound email safely');
    return { skipped: true, reason: 'BREVO_UNCONFIGURED' };
  }

  const senderEmail = env.brevo.senderEmail || 'no-reply@meridian.local';
  const senderName = env.brevo.senderName || env.appName || 'Meridian';

  const info = await client.sendMail({
    from: `"${senderName.replace(/"/g, '')}" <${senderEmail}>`,
    to: Array.isArray(to) ? to.join(', ') : to,
    subject,
    html,
    ...(text ? { text } : {}),
    ...(attachments.length ? { attachments } : {}),
  });

  logger.info(
    { messageId: info?.messageId, recipientCount: Array.isArray(to) ? to.length : 1, subject },
    'Transactional email sent via Brevo'
  );
  return { messageId: info?.messageId || 'sent', accepted: info?.accepted || [] };
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapEmailLayout({ eyebrow, title, bodyHtml, ctaLabel, ctaUrl, footerNote }) {
  return `
  <div style="font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #0F172A; background: #F8FAFC;">
    <div style="background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 16px; padding: 28px;">
      <div style="font-size: 12px; font-weight: 600; color: #2563EB; letter-spacing: 0.05em; text-transform: uppercase;">${escapeHtml(eyebrow)}</div>
      <h1 style="margin: 8px 0 12px; font-size: 21px; line-height: 1.3; color: #0F172A;">${escapeHtml(title)}</h1>
      <div style="color: #334155; font-size: 14px; line-height: 1.6;">
        ${bodyHtml}
      </div>
      ${
        ctaLabel && ctaUrl
          ? `<div style="margin-top: 22px;">
              <a href="${escapeHtml(ctaUrl)}" style="display: inline-block; background: #2563EB; color: #FFFFFF; text-decoration: none; font-weight: 600; padding: 11px 22px; border-radius: 9999px; font-size: 14px;">
                ${escapeHtml(ctaLabel)}
              </a>
            </div>
            <p style="margin: 16px 0 0; font-size: 12px; color: #64748B;">
              Or open this link: <a href="${escapeHtml(ctaUrl)}" style="color: #2563EB; word-break: break-all;">${escapeHtml(ctaUrl)}</a>
            </p>`
          : ''
      }
      ${
        footerNote
          ? `<p style="margin: 18px 0 0; padding-top: 14px; border-top: 1px solid #E2E8F0; font-size: 12px; color: #64748B;">${escapeHtml(footerNote)}</p>`
          : ''
      }
    </div>
  </div>`;
}

function formatDateTime(startTime, timezone) {
  if (!startTime) return 'Instant Meeting';
  try {
    return new Date(startTime).toLocaleString('en-US', {
      dateStyle: 'full',
      timeStyle: 'short',
      timeZone: timezone || 'UTC',
    });
  } catch {
    return new Date(startTime).toUTCString();
  }
}

export function buildMeetingInviteEmail({
  title,
  hostName,
  meetingCode,
  startTime,
  durationMinutes,
  timezone,
  joinUrl,
  description,
}) {
  const formattedTime = formatDateTime(startTime, timezone);
  const bodyHtml = `
    <p style="margin: 0 0 14px;"><strong>${escapeHtml(hostName)}</strong> invited you to a Meridian video meeting.</p>
    <div style="background: #F1F5F9; border-radius: 12px; padding: 14px 16px; margin-bottom: 14px;">
      <div><strong>When:</strong> ${escapeHtml(formattedTime)} (${escapeHtml(timezone || 'UTC')})</div>
      ${durationMinutes ? `<div style="margin-top: 4px;"><strong>Duration:</strong> ${durationMinutes} minutes</div>` : ''}
      <div style="margin-top: 4px;"><strong>Meeting Code:</strong> <code style="font-family: monospace;">${escapeHtml(meetingCode)}</code></div>
    </div>
    ${description ? `<p style="margin: 0;">${escapeHtml(description)}</p>` : ''}
  `;

  return {
    subject: `Invitation: ${title} (${meetingCode})`,
    html: wrapEmailLayout({
      eyebrow: 'Meridian Invitation',
      title,
      bodyHtml,
      ctaLabel: 'Join Meeting',
      ctaUrl: joinUrl,
      footerNote: 'A calendar invite (.ics) may be attached for your convenience.',
    }),
    text: `${hostName} invited you to "${title}". When: ${formattedTime}. Join: ${joinUrl} (Code: ${meetingCode})`,
  };
}

export function buildScheduleConfirmationEmail({
  title,
  meetingCode,
  startTime,
  durationMinutes,
  timezone,
  joinUrl,
  inviteeCount = 0,
}) {
  const formattedTime = formatDateTime(startTime, timezone);
  const bodyHtml = `
    <p style="margin: 0 0 14px;">Your meeting has been scheduled${inviteeCount > 0 ? ` and invitations were queued for ${inviteeCount} invitee(s)` : ''}.</p>
    <div style="background: #F1F5F9; border-radius: 12px; padding: 14px 16px;">
      <div><strong>When:</strong> ${escapeHtml(formattedTime)} (${escapeHtml(timezone || 'UTC')})</div>
      <div style="margin-top: 4px;"><strong>Duration:</strong> ${durationMinutes} minutes</div>
      <div style="margin-top: 4px;"><strong>Meeting Code:</strong> <code style="font-family: monospace;">${escapeHtml(meetingCode)}</code></div>
    </div>
  `;

  return {
    subject: `Scheduled: ${title} (${meetingCode})`,
    html: wrapEmailLayout({
      eyebrow: 'Meeting Confirmed',
      title,
      bodyHtml,
      ctaLabel: 'Open Pre-Join',
      ctaUrl: joinUrl,
    }),
    text: `Scheduled "${title}" for ${formattedTime} (${timezone}). Join link: ${joinUrl} (Code: ${meetingCode})`,
  };
}

export function buildMeetingReminderEmail({
  title,
  hostName,
  meetingCode,
  startTime,
  durationMinutes,
  timezone,
  joinUrl,
  description,
}) {
  const formattedTime = formatDateTime(startTime, timezone);
  const bodyHtml = `
    <p style="margin: 0 0 14px;">This is a reminder that <strong>${escapeHtml(title)}</strong> hosted by <strong>${escapeHtml(hostName)}</strong> is starting soon.</p>
    <div style="background: #F1F5F9; border-radius: 12px; padding: 14px 16px;">
      <div><strong>Starts:</strong> ${escapeHtml(formattedTime)} (${escapeHtml(timezone || 'UTC')})</div>
      ${durationMinutes ? `<div style="margin-top: 4px;"><strong>Duration:</strong> ${durationMinutes} minutes</div>` : ''}
      <div style="margin-top: 4px;"><strong>Meeting Code:</strong> <code style="font-family: monospace;">${escapeHtml(meetingCode)}</code></div>
    </div>
    ${description ? `<p style="margin: 12px 0 0;">${escapeHtml(description)}</p>` : ''}
  `;

  return {
    subject: `Reminder: ${title} starts soon (${meetingCode})`,
    html: wrapEmailLayout({
      eyebrow: 'Meeting Reminder',
      title,
      bodyHtml,
      ctaLabel: 'Join Now',
      ctaUrl: joinUrl,
    }),
    text: `Reminder: "${title}" starts at ${formattedTime}. Join: ${joinUrl} (Code: ${meetingCode})`,
  };
}

export function buildMeetingUpdateEmail({
  title,
  hostName,
  meetingCode,
  startTime,
  durationMinutes,
  timezone,
  joinUrl,
  updateType = 'updated',
}) {
  const formattedTime = formatDateTime(startTime, timezone);
  const isCancelled = updateType === 'cancelled';
  const bodyHtml = isCancelled
    ? `<p style="margin: 0;"><strong>${escapeHtml(hostName)}</strong> cancelled the scheduled meeting <strong>${escapeHtml(title)}</strong> originally set for ${escapeHtml(formattedTime)}.</p>`
    : `<p style="margin: 0 0 14px;"><strong>${escapeHtml(hostName)}</strong> updated the details for this scheduled meeting.</p>
       <div style="background: #F1F5F9; border-radius: 12px; padding: 14px 16px;">
         <div><strong>Updated Time:</strong> ${escapeHtml(formattedTime)} (${escapeHtml(timezone || 'UTC')})</div>
         <div style="margin-top: 4px;"><strong>Duration:</strong> ${durationMinutes} minutes</div>
         <div style="margin-top: 4px;"><strong>Meeting Code:</strong> <code style="font-family: monospace;">${escapeHtml(meetingCode)}</code></div>
       </div>`;

  return {
    subject: isCancelled ? `Cancelled: ${title}` : `Updated: ${title} (${meetingCode})`,
    html: wrapEmailLayout({
      eyebrow: isCancelled ? 'Meeting Cancelled' : 'Meeting Updated',
      title,
      bodyHtml,
      ctaLabel: isCancelled ? '' : 'View Meeting',
      ctaUrl: isCancelled ? '' : joinUrl,
    }),
    text: isCancelled
      ? `Cancelled: "${title}" (${formattedTime}) by ${hostName}.`
      : `Updated "${title}" to ${formattedTime}. Join: ${joinUrl}`,
  };
}

export function buildPasswordResetEmail({ name, resetUrl, expiresMinutes = 30 }) {
  const bodyHtml = `
    <p style="margin: 0 0 12px;">Hi ${escapeHtml(name || 'there')},</p>
    <p style="margin: 0;">We received a request to reset the password on your private Meridian account. This link expires in ${expiresMinutes} minutes.</p>
  `;

  return {
    subject: 'Reset your Meridian password',
    html: wrapEmailLayout({
      eyebrow: 'Account Security',
      title: 'Password reset request',
      bodyHtml,
      ctaLabel: 'Reset Password',
      ctaUrl: resetUrl,
      footerNote: 'If you did not request this reset, you can safely ignore this email.',
    }),
    text: `Reset your Meridian password (expires in ${expiresMinutes} min): ${resetUrl}`,
  };
}

export function buildSecurityAlertEmail({ name, eventTitle, eventDetails, timestamp = new Date() }) {
  const bodyHtml = `
    <p style="margin: 0 0 12px;">Hi ${escapeHtml(name || 'there')},</p>
    <p style="margin: 0 0 12px;">${escapeHtml(eventDetails)}</p>
    <div style="background: #F1F5F9; border-radius: 12px; padding: 12px 14px; font-size: 13px;">
      <strong>Time:</strong> ${escapeHtml(new Date(timestamp).toUTCString())}
    </div>
  `;

  return {
    subject: `Security alert: ${eventTitle}`,
    html: wrapEmailLayout({
      eyebrow: 'Security Notification',
      title: eventTitle,
      bodyHtml,
      footerNote: 'If this was not you, sign in immediately and revoke active sessions in Settings.',
    }),
    text: `Security alert (${eventTitle}): ${eventDetails} at ${new Date(timestamp).toUTCString()}`,
  };
}

export function buildRecordingReadyEmail({
  name,
  meetingTitle,
  recordingTitle,
  destination,
  recordingsUrl,
  driveLink = '',
}) {
  const destLabel = destination === 'google_drive' ? 'your Google Drive' : 'Meridian application storage';
  const bodyHtml = `
    <p style="margin: 0 0 12px;">Hi ${escapeHtml(name || 'there')},</p>
    <p style="margin: 0 0 12px;">Your recording <strong>${escapeHtml(recordingTitle || meetingTitle)}</strong> from <strong>${escapeHtml(meetingTitle)}</strong> is ready in ${escapeHtml(destLabel)}.</p>
    ${driveLink ? `<p style="margin: 0;"><a href="${escapeHtml(driveLink)}">Open directly in Google Drive</a></p>` : ''}
  `;

  return {
    subject: `Recording ready: ${recordingTitle || meetingTitle}`,
    html: wrapEmailLayout({
      eyebrow: 'Recording Ready',
      title: recordingTitle || meetingTitle,
      bodyHtml,
      ctaLabel: 'Open Recordings',
      ctaUrl: recordingsUrl,
    }),
    text: `Your recording "${recordingTitle || meetingTitle}" is ready in ${destLabel}: ${recordingsUrl}`,
  };
}

export function buildRecordingUploadFailedEmail({
  name,
  meetingTitle,
  recordingTitle,
  errorMessage,
  recordingsUrl,
}) {
  const bodyHtml = `
    <p style="margin: 0 0 12px;">Hi ${escapeHtml(name || 'there')},</p>
    <p style="margin: 0 0 12px;">We could not finish uploading <strong>${escapeHtml(recordingTitle || meetingTitle)}</strong> to Google Drive.</p>
    <div style="background: #FEF2F2; color: #991B1B; border-radius: 10px; padding: 10px 14px; font-size: 13px;">
      ${escapeHtml(errorMessage || 'Upload interrupted')}
    </div>
  `;

  return {
    subject: `Action needed: Recording upload failed (${meetingTitle})`,
    html: wrapEmailLayout({
      eyebrow: 'Recording Upload Alert',
      title: 'Upload requires attention',
      bodyHtml,
      ctaLabel: 'Retry in Recordings',
      ctaUrl: recordingsUrl,
    }),
    text: `Upload failed for "${recordingTitle || meetingTitle}": ${errorMessage}. Retry at: ${recordingsUrl}`,
  };
}
