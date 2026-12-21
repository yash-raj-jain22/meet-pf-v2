import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { EmailLog, NewsletterSubscriber } from '../database/models/index.js';
import { BrevoProvider } from './email/brevoProvider.js';
import { GmailSmtpProvider } from './email/gmailSmtpProvider.js';
import { getRawEmailConfig } from './email/emailConfigService.js';
import { isTransientEmailError, normalizeSendResult } from './email/emailProvider.interface.js';

let testTransportOverride = null;

export function setEmailTransportOverride(customTransport) {
  testTransportOverride = customTransport;
}

function getProviderImpl(name) {
  if (name === 'gmail_smtp') return GmailSmtpProvider;
  if (name === 'brevo') return BrevoProvider;
  return null;
}

function resolveProviderOrder(cfg, category = 'transactional') {
  const categoryPref = cfg?.routing?.[category] || 'primary';
  const primary =
    categoryPref === 'brevo' || categoryPref === 'gmail_smtp'
      ? categoryPref
      : cfg?.primaryProvider || 'brevo';

  const fallback =
    cfg?.fallbackProvider && cfg.fallbackProvider !== 'none' && cfg.fallbackProvider !== primary
      ? cfg.fallbackProvider
      : null;

  return { primary, fallback };
}

export async function verifyBrevoConnection() {
  const cfg = await getRawEmailConfig();
  return BrevoProvider.verifyConnection(cfg);
}

export async function verifyEmailProviders() {
  const cfg = await getRawEmailConfig();
  const [brevo, gmail] = await Promise.all([
    BrevoProvider.verifyConnection(cfg),
    GmailSmtpProvider.verifyConnection(cfg),
  ]);
  return { brevo, gmail };
}

export async function sendEmail({
  to,
  subject,
  html,
  text,
  attachments = [],
  category = 'transactional',
  templateKey = '',
  campaignId = null,
  idempotencyKey = '',
  forceProvider = '',
}) {
  const normalizedTo = Array.isArray(to) ? to.map((x) => String(x).trim().toLowerCase()) : [String(to).trim().toLowerCase()];
  const recipientStr = normalizedTo.join(', ');

  // 1. Idempotency check (no duplicate sends across retries)
  if (idempotencyKey && mongoose.connection.readyState === 1) {
    const existingLog = await EmailLog.findOne({ idempotencyKey });
    if (existingLog && ['sent', 'accepted', 'delivered'].includes(existingLog.status)) {
      return {
        duplicate: true,
        messageId: existingLog.messageId,
        provider: existingLog.provider,
        status: existingLog.status,
      };
    }
  }

  // 2. Suppression check for newsletter & app_update marketing sends (transactional/security stay separate!)
  if (
    (category === 'newsletter' || category === 'app_update') &&
    normalizedTo.length === 1 &&
    mongoose.connection.readyState === 1
  ) {
    const suppressed = await NewsletterSubscriber.findOne({
      email: normalizedTo[0],
      suppressed: true,
    });
    if (suppressed) {
      await EmailLog.create({
        to: normalizedTo[0],
        subject,
        category,
        templateKey,
        campaignId,
        provider: 'none',
        status: 'suppressed',
        errorMessage: `Recipient suppressed (${suppressed.suppressionReason || 'unsubscribed'})`,
        ...(idempotencyKey ? { idempotencyKey } : {}),
      }).catch(() => {});
      return { skipped: true, suppressed: true, reason: 'RECIPIENT_SUPPRESSED' };
    }
  }

  const cfg = await getRawEmailConfig();
  const senderEmail = cfg.senderEmail || cfg.brevo.senderEmail || cfg.gmail.userEmail || 'no-reply@meridian.local';
  const senderName = (cfg.senderName || env.appName || 'Meridian').replace(/"/g, '');

  // Test transport override hook (preserves all unit/integration tests!)
  if (testTransportOverride) {
    const info = await testTransportOverride.sendMail({
      from: `"${senderName}" <${senderEmail}>`,
      to: recipientStr,
      subject,
      html,
      ...(text ? { text } : {}),
      ...(attachments.length ? { attachments } : {}),
    });
    const norm = normalizeSendResult(info, 'custom_test');
    if (mongoose.connection.readyState === 1) {
      await EmailLog.findOneAndUpdate(
        idempotencyKey ? { idempotencyKey } : { _id: new mongoose.Types.ObjectId() },
        {
          $set: {
            messageId: norm.messageId,
            to: recipientStr,
            from: senderEmail,
            subject,
            category,
            templateKey,
            campaignId,
            provider: 'custom_test',
            status: norm.status,
            providerResponse: norm.providerResponse,
            sentAt: new Date(),
          },
        },
        { upsert: true }
      ).catch(() => {});
    }
    return { messageId: norm.messageId, accepted: info?.accepted || [], provider: 'custom_test' };
  }

  const { primary, fallback } = forceProvider
    ? { primary: forceProvider, fallback: null }
    : resolveProviderOrder(cfg, category);

  const primaryImpl = getProviderImpl(primary);
  const fallbackImpl = fallback ? getProviderImpl(fallback) : null;

  const logDoc =
    mongoose.connection.readyState === 1
      ? await EmailLog.findOneAndUpdate(
          idempotencyKey ? { idempotencyKey } : { _id: new mongoose.Types.ObjectId() },
          {
            $setOnInsert: {
              to: recipientStr,
              from: senderEmail,
              subject,
              category,
              templateKey,
              campaignId,
              provider: primary || 'none',
              status: 'queued',
            },
          },
          { upsert: true, new: true }
        ).catch(() => null)
      : null;

  // Attempt primary provider
  let primaryErr = null;
  if (primaryImpl && primaryImpl.isConfigured(cfg)) {
    try {
      const res = await primaryImpl.send(cfg, {
        to: normalizedTo,
        subject,
        html,
        text,
        attachments,
        category,
      });
      if (logDoc) {
        await EmailLog.updateOne(
          { _id: logDoc._id },
          {
            $set: {
              messageId: res.messageId,
              from: res.from || senderEmail,
              provider: res.provider,
              fallbackUsed: false,
              status: res.status,
              providerResponse: res.providerResponse,
              sentAt: new Date(),
            },
          }
        ).catch(() => {});
      }
      logger.info({ provider: res.provider, messageId: res.messageId, category }, 'Email delivered to SMTP relay');
      return { ...res, fallbackUsed: false };
    } catch (err) {
      primaryErr = err;
      logger.warn({ provider: primary, err: err?.message }, 'Primary email provider failed');
    }
  } else if (fallbackImpl && fallbackImpl.isConfigured(cfg)) {
    // Primary unconfigured -> try configured fallback directly
    primaryErr = new Error(`${primary} provider not configured`);
  } else {
    logger.info({ to: recipientStr, subject }, 'No email provider configured; skipping email safely');
    if (logDoc) {
      await EmailLog.updateOne(
        { _id: logDoc._id },
        { $set: { status: 'skipped', errorMessage: 'No active email provider configured' } }
      ).catch(() => {});
    }
    return { skipped: true, reason: 'EMAIL_UNCONFIGURED' };
  }

  // Fallback ONLY if primary did NOT accept AND error is transient (or primary unconfigured)
  const canTryFallback =
    fallbackImpl &&
    fallbackImpl.isConfigured(cfg) &&
    (isTransientEmailError(primaryErr) || !primaryImpl?.isConfigured(cfg));

  if (canTryFallback) {
    try {
      const res = await fallbackImpl.send(cfg, {
        to: normalizedTo,
        subject,
        html,
        text,
        attachments,
        category,
      });
      if (logDoc) {
        await EmailLog.updateOne(
          { _id: logDoc._id },
          {
            $set: {
              messageId: res.messageId,
              from: res.from || senderEmail,
              provider: res.provider,
              fallbackUsed: true,
              status: res.status,
              providerResponse: res.providerResponse,
              errorMessage: `Primary (${primary}) failed: ${primaryErr?.message || ''}`.slice(0, 400),
              retryCount: 1,
              sentAt: new Date(),
            },
          }
        ).catch(() => {});
      }
      return { ...res, fallbackUsed: true };
    } catch (fbErr) {
      const errMsg = `Primary (${primary}): ${primaryErr?.message}; Fallback (${fallback}): ${fbErr?.message}`;
      if (logDoc) {
        await EmailLog.updateOne(
          { _id: logDoc._id },
          {
            $set: {
              provider: fallback,
              fallbackUsed: true,
              status: 'failed',
              errorMessage: errMsg.slice(0, 500),
              retryCount: 2,
            },
          }
        ).catch(() => {});
      }
      throw new Error(errMsg);
    }
  }

  // Permanent failure or no fallback available
  if (logDoc) {
    await EmailLog.updateOne(
      { _id: logDoc._id },
      {
        $set: {
          status: 'failed',
          errorMessage: String(primaryErr?.message || 'Send failed').slice(0, 500),
          retryCount: 1,
        },
      }
    ).catch(() => {});
  }
  throw primaryErr;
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
  const destLabel = destination === 'google_drive' ? 'your Google Drive' : destination === 'onedrive' ? 'your OneDrive' : destination === 'dropbox' ? 'your Dropbox' : 'Meridian application storage';
  const bodyHtml = `
    <p style="margin: 0 0 12px;">Hi ${escapeHtml(name || 'there')},</p>
    <p style="margin: 0 0 12px;">Your recording <strong>${escapeHtml(recordingTitle || meetingTitle)}</strong> from <strong>${escapeHtml(meetingTitle)}</strong> is ready in ${escapeHtml(destLabel)}.</p>
    ${driveLink ? `<p style="margin: 0;"><a href="${escapeHtml(driveLink)}">Open directly in ${escapeHtml(destLabel)}</a></p>` : ''}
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
    <p style="margin: 0 0 12px;">We could not finish uploading <strong>${escapeHtml(recordingTitle || meetingTitle)}</strong> to your connected cloud storage.</p>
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

export function buildNewsletterVerificationEmail({
  name,
  verifyUrl,
  preferencesUrl,
}) {
  const bodyHtml = `
    <p style="margin: 0 0 12px;">Hi ${escapeHtml(name || 'there')},</p>
    <p style="margin: 0 0 12px;">Please confirm your subscription to Meridian product updates and release notes. If you did not request this, you can safely ignore this message.</p>
  `;

  return {
    subject: 'Confirm your Meridian newsletter subscription',
    html: wrapEmailLayout({
      eyebrow: 'Newsletter Verification',
      title: 'Confirm your email address',
      bodyHtml,
      ctaLabel: 'Confirm Subscription',
      ctaUrl: verifyUrl,
      footerNote: preferencesUrl
        ? `Manage email preferences anytime at ${preferencesUrl}`
        : 'You can unsubscribe at any time from your preference center.',
    }),
    text: `Confirm your Meridian newsletter subscription: ${verifyUrl}`,
  };
}
