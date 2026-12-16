import { Resend } from 'resend';
import { env, isResendConfigured } from '../config/env.js';
import { logger } from '../config/logger.js';

let resendClient = null;

function getResend() {
  if (!isResendConfigured()) return null;
  if (!resendClient) {
    resendClient = new Resend(env.resend.apiKey);
  }
  return resendClient;
}

export async function sendEmail({ to, subject, html, text, attachments = [] }) {
  const client = getResend();
  if (!client) {
    logger.info({ to, subject }, 'Resend not configured; skipping outbound email safely');
    return { skipped: true, reason: 'RESEND_UNCONFIGURED' };
  }

  const { data, error } = await client.emails.send({
    from: env.resend.fromEmail,
    to: Array.isArray(to) ? to : [to],
    subject,
    html,
    ...(text ? { text } : {}),
    ...(attachments.length ? { attachments } : {}),
  });

  if (error) {
    throw new Error(`Resend email delivery failed: ${error.message || JSON.stringify(error)}`);
  }
  return data;
}

export function buildMeetingInviteEmail({ title, hostName, meetingCode, startTime, durationMinutes, timezone, joinUrl, description }) {
  const formattedTime = startTime
    ? new Date(startTime).toLocaleString('en-US', {
        dateStyle: 'full',
        timeStyle: 'short',
        timeZone: timezone || 'UTC',
      })
    : 'Instant Meeting';

  const html = `
  <div style="font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #0F172A; background: #F8FAFC;">
    <div style="background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 16px; padding: 28px;">
      <div style="font-size: 13px; font-weight: 600; color: #2563EB; letter-spacing: 0.04em; text-transform: uppercase;">Meridian Invitation</div>
      <h1 style="margin: 8px 0 12px; font-size: 22px; line-height: 1.3;">${escapeHtml(title)}</h1>
      <p style="margin: 0 0 16px; color: #475569; font-size: 15px;">
        <strong>${escapeHtml(hostName)}</strong> invited you to a Meridian video meeting.
      </p>
      <div style="background: #F1F5F9; border-radius: 12px; padding: 14px 16px; margin-bottom: 20px; font-size: 14px;">
        <div><strong>When:</strong> ${escapeHtml(formattedTime)} (${escapeHtml(timezone || 'UTC')})</div>
        ${durationMinutes ? `<div style="margin-top: 4px;"><strong>Duration:</strong> ${durationMinutes} minutes</div>` : ''}
        <div style="margin-top: 4px;"><strong>Meeting Code:</strong> <code style="font-family: monospace;">${escapeHtml(meetingCode)}</code></div>
      </div>
      ${description ? `<p style="margin: 0 0 20px; color: #334155; font-size: 14px;">${escapeHtml(description)}</p>` : ''}
      <a href="${escapeHtml(joinUrl)}" style="display: inline-block; background: #2563EB; color: #FFFFFF; text-decoration: none; font-weight: 600; padding: 12px 22px; border-radius: 9999px; font-size: 14px;">
        Join Meeting
      </a>
      <p style="margin: 18px 0 0; font-size: 12px; color: #64748B;">
        Or paste this link in your browser: <a href="${escapeHtml(joinUrl)}" style="color: #2563EB;">${escapeHtml(joinUrl)}</a>
      </p>
    </div>
  </div>`;

  return {
    subject: `Invitation: ${title} (${meetingCode})`,
    html,
    text: `${hostName} invited you to "${title}". When: ${formattedTime}. Join here: ${joinUrl} (Code: ${meetingCode})`,
  };
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
