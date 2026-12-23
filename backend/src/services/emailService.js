import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import {
  EmailCampaign,
  EmailLog,
  EmailTemplate,
  MeetingReminder,
  NewsletterSubscriber,
} from '../database/models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { BrevoProvider } from './email/brevoProvider.js';
import { GmailApiProvider } from './email/gmailApiProvider.js';
import {
  getEmailQueueConfig,
  getRawEmailConfig,
  normalizeEmailProviderId,
  recordProviderHealthTelemetry,
  resolveEffectiveSender,
} from './email/emailConfigService.js';
import { isAmbiguousDeliveryError, isTransientEmailError, normalizeSendResult } from './email/emailProvider.interface.js';

let testTransportOverride = null;

export function setEmailTransportOverride(customTransport) {
  testTransportOverride = customTransport;
}

function getProviderImpl(name) {
  const norm = normalizeEmailProviderId(name);
  if (norm === 'gmail_api') return GmailApiProvider;
  if (norm === 'brevo') return BrevoProvider;
  return null;
}

export function resolveProviderOrder(cfg, category = 'transactional') {
  const categoryPref = normalizeEmailProviderId(cfg?.routing?.[category] || 'primary');
  const defaultPrimary = normalizeEmailProviderId(cfg?.primaryProvider || 'brevo');
  const primary =
    categoryPref === 'brevo' || categoryPref === 'gmail_api'
      ? categoryPref
      : defaultPrimary;

  const normFallback = normalizeEmailProviderId(cfg?.fallbackProvider || 'none');
  const fallback =
    normFallback && normFallback !== 'none' && normFallback !== primary
      ? normFallback
      : null;

  return { primary, fallback };
}

export async function previewEffectiveSender({
  category = 'transactional',
  templateKey = '',
  forceProvider = '',
} = {}) {
  const cfg = await getRawEmailConfig();
  const { primary } = forceProvider
    ? { primary: normalizeEmailProviderId(forceProvider) }
    : resolveProviderOrder(cfg, category);

  let templateOverride = null;
  if (templateKey && mongoose.connection.readyState === 1) {
    const tpl = await EmailTemplate.findOne({ key: templateKey }).select(
      'senderOverrideEnabled senderName senderEmail replyToEmail'
    );
    if (tpl?.senderOverrideEnabled && tpl?.senderEmail) {
      templateOverride = tpl;
    }
  }

  return resolveEffectiveSender({
    cfg,
    providerName: primary,
    category,
    templateOverride,
  });
}

export async function verifyBrevoConnection() {
  const cfg = await getRawEmailConfig();
  let senderEmail = cfg?.brevo?.senderEmail || cfg?.senderEmail || '';
  try {
    const resolved = resolveEffectiveSender({ cfg, providerName: 'brevo' });
    senderEmail = resolved.senderEmail;
  } catch {
    // keep empty senderEmail for verification report
  }
  return BrevoProvider.verifyConnection(cfg, senderEmail);
}

export async function verifyEmailProviders() {
  const [cfg, brevoRes, gmailRes] = await Promise.all([
    getRawEmailConfig(),
    verifyBrevoConnection(),
    getRawEmailConfig().then((c) => GmailApiProvider.verifyConnection(c)),
  ]);
  return {
    brevo: brevoRes,
    gmail: gmailRes,
    primaryProvider: cfg.primaryProvider,
    fallbackProvider: cfg.fallbackProvider,
  };
}

export async function sendEmail({
  to,
  subject,
  html,
  text,
  attachments = [],
  category = 'transactional',
  priority = 'normal',
  templateKey = '',
  templateOverride = null,
  campaignId = null,
  idempotencyKey = '',
  forceProvider = '',
  isBulkCampaign = false,
  tags = [],
}) {
  const normalizedTo = Array.isArray(to)
    ? to.map((x) => String(x).trim().toLowerCase()).filter(Boolean)
    : String(to || '')
        .split(',')
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean);

  if (!normalizedTo.length) {
    throw ApiError.badRequest('Recipient email address is required', 'EMAIL_RECIPIENT_MISSING');
  }

  const recipientStr = normalizedTo.join(', ');

  // 1. Idempotency check (prevents duplicate sends across retries or worker restarts)
  if (idempotencyKey && mongoose.connection.readyState === 1) {
    const existingLog = await EmailLog.findOne({ idempotencyKey });
    if (
      existingLog &&
      ['sent', 'accepted', 'delivered', 'opened', 'clicked', 'ambiguous'].includes(existingLog.status)
    ) {
      return {
        duplicate: true,
        ambiguous: existingLog.status === 'ambiguous',
        messageId: existingLog.messageId,
        provider: existingLog.provider,
        status: existingLog.status,
      };
    }
  }

  // 2. Suppression & explicit unsubscribe check strictly for marketing/newsletter categories
  if (
    (category === 'newsletter' || category === 'marketing' || category === 'app_update') &&
    normalizedTo.length === 1 &&
    mongoose.connection.readyState === 1
  ) {
    const sub = await NewsletterSubscriber.findOne({ email: normalizedTo[0] }).select(
      'suppressed suppressionReason status'
    );
    if (sub && (sub.suppressed || sub.status === 'unsubscribed' || sub.status === 'bounced')) {
      await EmailLog.create({
        to: normalizedTo[0],
        subject,
        category,
        priority,
        templateKey,
        campaignId,
        provider: 'none',
        status: 'suppressed',
        errorMessage: `Recipient suppressed (${sub.suppressionReason || sub.status || 'unsubscribed'})`,
        ...(idempotencyKey ? { idempotencyKey } : {}),
      }).catch(() => {});
      return { skipped: true, suppressed: true, reason: 'RECIPIENT_SUPPRESSED' };
    }
  }

  const [cfg, queueCfg] = await Promise.all([getRawEmailConfig(), getEmailQueueConfig()]);

  // Look up approved template-level sender override if caller didn't pass one
  let resolvedTplOverride = templateOverride;
  if (!resolvedTplOverride && templateKey && mongoose.connection.readyState === 1) {
    const tpl = await EmailTemplate.findOne({ key: templateKey }).select(
      'senderOverrideEnabled senderName senderEmail replyToEmail'
    );
    if (tpl?.senderOverrideEnabled && tpl?.senderEmail) {
      resolvedTplOverride = tpl;
    }
  }

  // Test transport override hook (used in scheduling / integration tests without network dependency)
  if (testTransportOverride) {
    let previewSenderEmail = cfg.senderEmail || cfg.brevo?.senderEmail || 'test@meridian.local';
    let previewSenderName = (cfg.senderName || env.appName || 'Meridian').replace(/"/g, '');
    try {
      const s = resolveEffectiveSender({
        cfg,
        providerName: cfg.primaryProvider,
        category,
        templateOverride: resolvedTplOverride,
      });
      previewSenderEmail = s.senderEmail;
      previewSenderName = s.senderName;
    } catch {
      // allow isolated tests to use test transport without full production config
    }

    const info = await testTransportOverride.sendMail({
      from: `"${previewSenderName}" <${previewSenderEmail}>`,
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
            from: previewSenderEmail,
            subject,
            category,
            priority,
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
    ? { primary: normalizeEmailProviderId(forceProvider), fallback: null }
    : resolveProviderOrder(cfg, category);

  const primaryImpl = getProviderImpl(primary);
  const fallbackImpl = fallback ? getProviderImpl(fallback) : null;

  let initialSender = { senderEmail: '', senderName: cfg.senderName || 'Meridian', replyToEmail: '', source: '' };
  try {
    initialSender = resolveEffectiveSender({
      cfg,
      providerName: primary,
      category,
      templateOverride: resolvedTplOverride,
    });
  } catch (senderErr) {
    // Only fail upfront if no fallback can supply a valid sender either
    if (!fallbackImpl?.isConfigured(cfg)) {
      if (mongoose.connection.readyState === 1) {
        await EmailLog.findOneAndUpdate(
          idempotencyKey ? { idempotencyKey } : { _id: new mongoose.Types.ObjectId() },
          {
            $set: {
              to: recipientStr,
              subject,
              category,
              priority,
              templateKey,
              campaignId,
              provider: primary || 'none',
              status: 'failed',
              errorMessage: senderErr.message,
            },
          },
          { upsert: true }
        ).catch(() => {});
      }
      throw senderErr;
    }
  }

  const logDoc =
    mongoose.connection.readyState === 1
      ? await EmailLog.findOneAndUpdate(
          idempotencyKey ? { idempotencyKey } : { _id: new mongoose.Types.ObjectId() },
          {
            $setOnInsert: {
              to: recipientStr,
              from: initialSender.senderEmail,
              replyTo: initialSender.replyToEmail,
              senderSource: initialSender.source,
              subject,
              category,
              priority,
              templateKey,
              campaignId,
              provider: primary || 'none',
              status: 'queued',
            },
          },
          { upsert: true, new: true }
        ).catch(() => null)
      : null;

  const attempts = [];
  let primaryErr = null;

  // Attempt primary HTTPS API provider
  if (primaryImpl && primaryImpl.isConfigured(cfg)) {
    const startMs = Date.now();
    try {
      const sender = resolveEffectiveSender({
        cfg,
        providerName: primary,
        category,
        templateOverride: resolvedTplOverride,
      });

      const res = await primaryImpl.send(cfg, {
        senderEmail: sender.senderEmail,
        senderName: sender.senderName,
        replyToEmail: sender.replyToEmail,
        replyToName: sender.replyToName,
        to: normalizedTo,
        subject,
        html,
        text,
        attachments,
        category,
        isBulkCampaign,
        tags,
        headers: idempotencyKey ? { 'X-Meridian-Idempotency-Key': idempotencyKey } : {},
        timeoutMs: queueCfg.providerTimeoutMs,
      });

      attempts.push({
        provider: res.provider,
        status: res.status,
        durationMs: Date.now() - startMs,
        attemptedAt: new Date(),
      });

      await recordProviderHealthTelemetry(res.provider, { ok: true });

      if (logDoc) {
        await EmailLog.updateOne(
          { _id: logDoc._id },
          {
            $set: {
              messageId: res.messageId,
              from: res.from || sender.senderEmail,
              replyTo: sender.replyToEmail,
              senderSource: sender.source,
              provider: res.provider,
              fallbackUsed: false,
              status: res.status,
              providerResponse: res.providerResponse,
              attempts,
              sentAt: new Date(),
            },
          }
        ).catch(() => {});
      }

      logger.info(
        { provider: res.provider, from: res.from, messageId: res.messageId, category },
        'Email accepted by HTTPS email API'
      );
      return {
        ...res,
        senderSource: sender.source,
        fallbackUsed: false,
      };
    } catch (err) {
      primaryErr = err;
      const ambiguous = isAmbiguousDeliveryError(err);
      attempts.push({
        provider: primary,
        status: ambiguous ? 'ambiguous' : 'failed',
        errorCode: String(err?.status || err?.responseCode || err?.code || ''),
        errorMessage: String(err?.message || 'Error').slice(0, 300),
        ambiguousDelivery: ambiguous,
        durationMs: Date.now() - startMs,
        attemptedAt: new Date(),
      });
      await recordProviderHealthTelemetry(primary, { ok: false, error: err?.message });
      logger.warn(
        { provider: primary, ambiguous, err: err?.message },
        'Primary HTTPS email API attempt failed'
      );
    }
  } else if (fallbackImpl && fallbackImpl.isConfigured(cfg)) {
    primaryErr = new Error(`${primary} provider is not configured`);
  } else {
    logger.info({ to: recipientStr, subject }, 'No email provider configured; skipping email safely');
    if (logDoc) {
      await EmailLog.updateOne(
        { _id: logDoc._id },
        { $set: { status: 'skipped', errorMessage: 'No active HTTPS email API provider configured' } }
      ).catch(() => {});
    }
    return { skipped: true, reason: 'EMAIL_UNCONFIGURED' };
  }

  // Ambiguous post-dispatch timeout MUST NOT blindly double-send through fallback provider
  if (isAmbiguousDeliveryError(primaryErr)) {
    if (logDoc) {
      await EmailLog.updateOne(
        { _id: logDoc._id },
        {
          $set: {
            status: 'ambiguous',
            errorMessage: `Primary (${primary}) response timed out after dispatch; fallback skipped to prevent duplicate delivery.`,
            retryCount: attempts.length,
            attempts,
          },
        }
      ).catch(() => {});
    }
    throw primaryErr;
  }

  // Safe fallback ONLY if primary definitely did NOT accept and failure is transient (or primary disabled)
  const canTryFallback =
    fallbackImpl &&
    fallbackImpl.isConfigured(cfg) &&
    (isTransientEmailError(primaryErr) || !primaryImpl?.isConfigured(cfg));

  if (canTryFallback) {
    const startMs = Date.now();
    try {
      const fbSender = resolveEffectiveSender({
        cfg,
        providerName: fallback,
        category,
        templateOverride: resolvedTplOverride,
      });

      const res = await fallbackImpl.send(cfg, {
        senderEmail: fbSender.senderEmail,
        senderName: fbSender.senderName,
        replyToEmail: fbSender.replyToEmail,
        replyToName: fbSender.replyToName,
        to: normalizedTo,
        subject,
        html,
        text,
        attachments,
        category,
        isBulkCampaign,
        tags,
        headers: idempotencyKey ? { 'X-Meridian-Idempotency-Key': idempotencyKey } : {},
        timeoutMs: queueCfg.providerTimeoutMs,
      });

      attempts.push({
        provider: res.provider,
        status: res.status,
        durationMs: Date.now() - startMs,
        attemptedAt: new Date(),
      });
      await recordProviderHealthTelemetry(res.provider, { ok: true });

      if (logDoc) {
        await EmailLog.updateOne(
          { _id: logDoc._id },
          {
            $set: {
              messageId: res.messageId,
              from: res.from || fbSender.senderEmail,
              replyTo: fbSender.replyToEmail,
              senderSource: fbSender.source,
              provider: res.provider,
              fallbackUsed: true,
              status: res.status,
              providerResponse: res.providerResponse,
              errorMessage: `Primary (${primary}) failed: ${primaryErr?.message || ''}`.slice(0, 400),
              retryCount: attempts.length,
              attempts,
              sentAt: new Date(),
            },
          }
        ).catch(() => {});
      }
      return { ...res, senderSource: fbSender.source, fallbackUsed: true };
    } catch (fbErr) {
      attempts.push({
        provider: fallback,
        status: 'failed',
        errorCode: String(fbErr?.status || fbErr?.responseCode || fbErr?.code || ''),
        errorMessage: String(fbErr?.message || 'Fallback error').slice(0, 300),
        ambiguousDelivery: isAmbiguousDeliveryError(fbErr),
        durationMs: Date.now() - startMs,
        attemptedAt: new Date(),
      });
      await recordProviderHealthTelemetry(fallback, { ok: false, error: fbErr?.message });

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
              retryCount: attempts.length,
              attempts,
            },
          }
        ).catch(() => {});
      }
      throw Object.assign(new Error(errMsg), {
        status: fbErr?.status || primaryErr?.status,
        responseCode: fbErr?.responseCode || primaryErr?.responseCode,
      });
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
          retryCount: attempts.length,
          attempts,
        },
      }
    ).catch(() => {});
  }
  throw primaryErr;
}

/**
 * Processes inbound Brevo transactional/marketing webhook events cleanly
 * to distinguish provider acceptance from actual delivery, bounces, opens, clicks, and unsubscribes.
 */
export async function processBrevoWebhookEvents(events = []) {
  const list = Array.isArray(events) ? events : [events];
  let processed = 0;

  for (const evt of list) {
    if (!evt || typeof evt !== 'object') continue;
    const messageId = String(evt['message-id'] || evt.messageId || '').trim();
    const email = String(evt.email || '').trim().toLowerCase();
    const eventType = String(evt.event || '').trim().toLowerCase();
    if (!eventType) continue;

    const filter = messageId
      ? { $or: [{ messageId }, { messageId: messageId.replace(/[<>]/g, '') }, { messageId: `<${messageId.replace(/[<>]/g, '')}>` }] }
      : email
        ? { to: email }
        : null;
    if (!filter) continue;

    const log = await EmailLog.findOne(filter).sort({ createdAt: -1 });
    const now = evt.ts_event ? new Date(Number(evt.ts_event) * 1000) : new Date();

    if (log) {
      if (eventType === 'delivered') {
        log.status = 'delivered';
        log.deliveredAt = now;
        if (log.campaignId) {
          await EmailCampaign.updateOne({ _id: log.campaignId }, { $inc: { deliveredCount: 1 } }).catch(() => {});
        }
      } else if (['hard_bounce', 'soft_bounce', 'invalid_email', 'blocked', 'error'].includes(eventType)) {
        log.status = 'bounced';
        log.bouncedAt = now;
        log.errorMessage = String(evt.reason || eventType).slice(0, 400);
        if (log.campaignId) {
          await EmailCampaign.updateOne({ _id: log.campaignId }, { $inc: { bouncedCount: 1 } }).catch(() => {});
        }
        if (email && ['hard_bounce', 'invalid_email', 'blocked'].includes(eventType)) {
          await NewsletterSubscriber.updateOne(
            { email },
            {
              $set: {
                status: 'bounced',
                suppressed: true,
                suppressionReason: eventType,
                suppressedAt: now,
              },
            }
          ).catch(() => {});
        }
      } else if (['opened', 'unique_opened'].includes(eventType)) {
        log.openedAt = log.openedAt || now;
        log.openedCount = (log.openedCount || 0) + 1;
        if (log.status === 'accepted' || log.status === 'sent' || log.status === 'delivered') {
          log.status = 'opened';
        }
        if (log.campaignId && eventType === 'unique_opened') {
          await EmailCampaign.updateOne({ _id: log.campaignId }, { $inc: { openedCount: 1 } }).catch(() => {});
        }
      } else if (['click', 'clicked'].includes(eventType)) {
        log.clickedAt = log.clickedAt || now;
        log.clickedCount = (log.clickedCount || 0) + 1;
        if (log.campaignId) {
          await EmailCampaign.updateOne({ _id: log.campaignId }, { $inc: { clickedCount: 1 } }).catch(() => {});
        }
      } else if (['unsubscribed', 'spam', 'complaint'].includes(eventType)) {
        log.unsubscribedAt = now;
        if (log.campaignId) {
          await EmailCampaign.updateOne({ _id: log.campaignId }, { $inc: { unsubscribedCount: 1 } }).catch(() => {});
        }
        if (email) {
          await NewsletterSubscriber.updateOne(
            { email },
            {
              $set: {
                status: 'unsubscribed',
                suppressed: true,
                suppressionReason: eventType,
                unsubscribedAt: now,
                suppressedAt: now,
              },
            }
          ).catch(() => {});
        }
      }
      await log.save().catch(() => {});
      if (eventType === 'delivered') {
        await MeetingReminder.updateMany(
          {
            channel: 'email',
            status: { $in: ['accepted', 'processing'] },
            $or: [
              { 'deliveryResult.emailLogId': log._id },
              ...(log.messageId ? [{ 'deliveryResult.messageId': log.messageId }] : []),
            ],
          },
          {
            $set: {
              status: 'delivered',
              deliveredAt: now,
              'deliveryResult.providerStatus': 'delivered',
            },
          }
        ).catch(() => {});
      } else if (['hard_bounce', 'soft_bounce', 'invalid_email', 'blocked', 'error'].includes(eventType)) {
        await MeetingReminder.updateMany(
          {
            channel: 'email',
            status: { $in: ['accepted', 'processing'] },
            $or: [
              { 'deliveryResult.emailLogId': log._id },
              ...(log.messageId ? [{ 'deliveryResult.messageId': log.messageId }] : []),
            ],
          },
          {
            $set: {
              status: 'failed',
              lastError: String(evt.reason || eventType).slice(0, 400),
              'deliveryResult.providerStatus': eventType,
            },
          }
        ).catch(() => {});
      }
      processed += 1;
    }
  }

  return { processed };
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

export function buildEmailOtpEmail({ name, code, purposeLabel = 'Verification', expiresMinutes = 10 }) {
  const bodyHtml = `
    <p style="margin: 0 0 12px;">Hi ${escapeHtml(name || 'there')},</p>
    <p style="margin: 0 0 16px;">Use the one-time verification code below for <strong>${escapeHtml(purposeLabel)}</strong>. This code expires in ${expiresMinutes} minutes and can only be used once.</p>
    <div style="background: #F1F5F9; border: 1px solid #E2E8F0; border-radius: 12px; padding: 18px; text-align: center; letter-spacing: 0.32em; font-family: 'JetBrains Mono', monospace; font-size: 28px; font-weight: 700; color: #0F172A;">
      ${escapeHtml(code)}
    </div>
    <p style="margin: 14px 0 0; font-size: 12px; color: #64748B;">Never share this code with anyone. If you did not request it, you can ignore this message.</p>
  `;

  return {
    subject: `${code} is your Meridian ${purposeLabel} code`,
    html: wrapEmailLayout({
      eyebrow: 'Security Verification Code',
      title: `${purposeLabel} Code`,
      bodyHtml,
    }),
    text: `Your Meridian ${purposeLabel} code is ${code}. It expires in ${expiresMinutes} minutes.`,
  };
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
  minutesBefore = 15,
}) {
  const formattedTime = formatDateTime(startTime, timezone);
  const m = Number(minutesBefore || 0);
  const timingText =
    m >= 1440 && m % 1440 === 0
      ? `in ${m / 1440} day(s)`
      : m >= 60 && m % 60 === 0
        ? `in ${m / 60} hour(s)`
        : m > 0
          ? `in ${m} minute(s)`
          : 'soon';
  const bodyHtml = `
    <p style="margin: 0 0 14px;">This is a reminder that <strong>${escapeHtml(title)}</strong> hosted by <strong>${escapeHtml(hostName)}</strong> starts <strong>${escapeHtml(timingText)}</strong>.</p>
    <div style="background: #F1F5F9; border-radius: 12px; padding: 14px 16px;">
      <div><strong>Starts:</strong> ${escapeHtml(formattedTime)} (${escapeHtml(timezone || 'UTC')})</div>
      ${durationMinutes ? `<div style="margin-top: 4px;"><strong>Duration:</strong> ${durationMinutes} minutes</div>` : ''}
      <div style="margin-top: 4px;"><strong>Reminder window:</strong> ${escapeHtml(timingText)}</div>
      <div style="margin-top: 4px;"><strong>Meeting Code:</strong> <code style="font-family: monospace;">${escapeHtml(meetingCode)}</code></div>
    </div>
    ${description ? `<p style="margin: 12px 0 0;">${escapeHtml(description)}</p>` : ''}
  `;

  return {
    subject: `Reminder (${timingText}): ${title} (${meetingCode})`,
    html: wrapEmailLayout({
      eyebrow: 'Meeting Reminder',
      title,
      bodyHtml,
      ctaLabel: 'Join Now',
      ctaUrl: joinUrl,
    }),
    text: `Reminder (${timingText}): "${title}" starts at ${formattedTime} (${timezone || 'UTC'}). Join: ${joinUrl} (Code: ${meetingCode})`,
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
  const destLabel =
    destination === 'google_drive'
      ? 'your Google Drive'
      : destination === 'onedrive'
        ? 'your OneDrive'
        : destination === 'dropbox'
          ? 'your Dropbox'
          : 'Meridian application storage';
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
