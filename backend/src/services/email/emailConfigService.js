import mongoose from 'mongoose';
import { OAuth2Client } from 'google-auth-library';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { SystemSetting } from '../../database/models/index.js';
import { ApiError } from '../../utils/ApiError.js';
import { decryptSecret, encryptSecret } from '../../utils/crypto.js';

const SETTING_KEY = 'email';
const QUEUE_SETTING_KEY = 'email_queue';
const HEALTH_SETTING_KEY = 'email_provider_health';

export const EMAIL_CATEGORIES = [
  'transactional',
  'otp',
  'security',
  'meeting_reminder',
  'newsletter',
  'marketing',
  'app_update',
];

export function normalizeEmailProviderId(provider) {
  if (!provider) return '';
  if (provider === 'gmail_smtp') return 'gmail_api';
  return provider;
}

export const DEFAULT_EMAIL_QUEUE_CONFIG = {
  batchSize: 50,
  maxConcurrency: 3,
  batchDelayMs: 1000,
  maxRetries: 4,
  retryBackoffBaseMs: 5000,
  providerTimeoutMs: 15000,
  maxCampaignThroughputPerMin: 300,
  workerProcessingLimit: 25,
};

export const DEFAULT_EMAIL_CONFIG = {
  primaryProvider: 'brevo',
  fallbackProvider: 'none', // 'brevo' | 'gmail_api' | 'none'
  senderName: env.brevo.senderName || env.appName || 'Meridian',
  // Never silently fall back to personal Gmail addresses here
  senderEmail: env.brevo.senderEmail || '',
  replyToName: env.brevo.replyToName || '',
  replyToEmail: env.brevo.replyToEmail || '',
  categorySenders: {}, // { [category]: { senderName, senderEmail } }
  routing: {
    transactional: 'primary',
    otp: 'primary',
    security: 'primary',
    meeting_reminder: 'primary',
    newsletter: 'brevo',
    marketing: 'brevo',
    app_update: 'brevo',
  },
  brevo: {
    enabled: Boolean(env.brevo.apiKey && env.brevo.senderEmail),
    apiKeyEncrypted: '',
    senderEmail: env.brevo.senderEmail || '',
    senderName: env.brevo.senderName || env.appName || 'Meridian',
    replyToEmail: env.brevo.replyToEmail || '',
  },
  gmail: {
    enabled: Boolean(env.gmail.clientId && env.gmail.clientSecret && env.gmail.refreshToken && env.gmail.userEmail),
    authMethod: 'oauth2_api',
    userEmail: env.gmail.userEmail || '',
    oauthClientId: env.gmail.clientId || '',
    oauthClientSecretEncrypted: '',
    oauthRedirectUri: env.gmail.redirectUri || '',
    oauthRefreshTokenEncrypted: '',
    senderName: env.gmail.senderName || env.appName || 'Meridian',
    connectedAccountEmail: '',
    allowBulkNewsletter: false,
  },
};

function getKey() {
  return env.googleDrive.tokenEncryptionKey || env.totpEncryptionKey;
}

export function maskSecretValue(secret) {
  if (!secret || typeof secret !== 'string') return '';
  if (secret.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(12, secret.length - 4))}${secret.slice(-4)}`;
}

function decryptSafe(cipherText) {
  if (!cipherText) return '';
  try {
    return decryptSecret(cipherText, getKey());
  } catch {
    return '';
  }
}

export async function getEmailQueueConfig() {
  if (mongoose.connection.readyState !== 1) {
    return { ...DEFAULT_EMAIL_QUEUE_CONFIG };
  }
  const doc = await SystemSetting.findOne({ key: QUEUE_SETTING_KEY });
  const stored = doc?.value || {};
  return {
    batchSize: Math.max(5, Math.min(500, Number(stored.batchSize || DEFAULT_EMAIL_QUEUE_CONFIG.batchSize))),
    maxConcurrency: Math.max(1, Math.min(10, Number(stored.maxConcurrency || DEFAULT_EMAIL_QUEUE_CONFIG.maxConcurrency))),
    batchDelayMs: Math.max(0, Math.min(60000, Number(stored.batchDelayMs ?? DEFAULT_EMAIL_QUEUE_CONFIG.batchDelayMs))),
    maxRetries: Math.max(1, Math.min(10, Number(stored.maxRetries || DEFAULT_EMAIL_QUEUE_CONFIG.maxRetries))),
    retryBackoffBaseMs: Math.max(1000, Math.min(60000, Number(stored.retryBackoffBaseMs || DEFAULT_EMAIL_QUEUE_CONFIG.retryBackoffBaseMs))),
    providerTimeoutMs: Math.max(3000, Math.min(60000, Number(stored.providerTimeoutMs || DEFAULT_EMAIL_QUEUE_CONFIG.providerTimeoutMs))),
    maxCampaignThroughputPerMin: Math.max(10, Math.min(5000, Number(stored.maxCampaignThroughputPerMin || DEFAULT_EMAIL_QUEUE_CONFIG.maxCampaignThroughputPerMin))),
    workerProcessingLimit: Math.max(1, Math.min(200, Number(stored.workerProcessingLimit || DEFAULT_EMAIL_QUEUE_CONFIG.workerProcessingLimit))),
  };
}

export async function updateEmailQueueConfig(patch = {}, actorUserId = null) {
  const curr = await getEmailQueueConfig();
  const next = {
    batchSize: patch.batchSize !== undefined ? Math.max(5, Math.min(500, Number(patch.batchSize))) : curr.batchSize,
    maxConcurrency: patch.maxConcurrency !== undefined ? Math.max(1, Math.min(10, Number(patch.maxConcurrency))) : curr.maxConcurrency,
    batchDelayMs: patch.batchDelayMs !== undefined ? Math.max(0, Math.min(60000, Number(patch.batchDelayMs))) : curr.batchDelayMs,
    maxRetries: patch.maxRetries !== undefined ? Math.max(1, Math.min(10, Number(patch.maxRetries))) : curr.maxRetries,
    retryBackoffBaseMs: patch.retryBackoffBaseMs !== undefined ? Math.max(1000, Math.min(60000, Number(patch.retryBackoffBaseMs))) : curr.retryBackoffBaseMs,
    providerTimeoutMs: patch.providerTimeoutMs !== undefined ? Math.max(3000, Math.min(60000, Number(patch.providerTimeoutMs))) : curr.providerTimeoutMs,
    maxCampaignThroughputPerMin: patch.maxCampaignThroughputPerMin !== undefined ? Math.max(10, Math.min(5000, Number(patch.maxCampaignThroughputPerMin))) : curr.maxCampaignThroughputPerMin,
    workerProcessingLimit: patch.workerProcessingLimit !== undefined ? Math.max(1, Math.min(200, Number(patch.workerProcessingLimit))) : curr.workerProcessingLimit,
  };
  await SystemSetting.findOneAndUpdate(
    { key: QUEUE_SETTING_KEY },
    { $set: { value: next, updatedBy: actorUserId } },
    { upsert: true, new: true }
  );
  return next;
}

export async function getProviderHealthTelemetry() {
  const base = {
    brevo: { lastSuccessAt: null, lastErrorMessage: '', lastErrorAt: null },
    gmail_api: { lastSuccessAt: null, lastErrorMessage: '', lastErrorAt: null },
  };
  if (mongoose.connection.readyState !== 1) return base;
  const doc = await SystemSetting.findOne({ key: HEALTH_SETTING_KEY });
  const stored = doc?.value || {};
  return {
    brevo: { ...base.brevo, ...(stored.brevo || {}) },
    gmail_api: { ...base.gmail_api, ...(stored.gmail_api || stored.gmail_smtp || {}) },
  };
}

export async function recordProviderHealthTelemetry(providerName, { ok, error = '' }) {
  const norm = normalizeEmailProviderId(providerName);
  if (!['brevo', 'gmail_api'].includes(norm)) return;
  if (mongoose.connection.readyState !== 1) return;

  const update = ok
    ? { [`value.${norm}.lastSuccessAt`]: new Date(), [`value.${norm}.lastErrorMessage`]: '' }
    : {
        [`value.${norm}.lastErrorMessage`]: String(error || 'Delivery error').slice(0, 320),
        [`value.${norm}.lastErrorAt`]: new Date(),
      };
  await SystemSetting.findOneAndUpdate(
    { key: HEALTH_SETTING_KEY },
    { $set: update },
    { upsert: true }
  ).catch(() => {});
}

export async function getRawEmailConfig() {
  const base = JSON.parse(JSON.stringify(DEFAULT_EMAIL_CONFIG));
  if (mongoose.connection.readyState !== 1) {
    return {
      ...base,
      brevo: {
        ...base.brevo,
        apiKey: env.brevo.apiKey || '',
      },
      gmail: {
        ...base.gmail,
        oauthClientSecret: env.gmail.clientSecret || '',
        oauthRefreshToken: env.gmail.refreshToken || '',
      },
    };
  }

  const doc = await SystemSetting.findOne({ key: SETTING_KEY });
  const stored = doc?.value || {};
  const mergedRouting = { ...base.routing, ...(stored.routing || {}) };
  for (const k of Object.keys(mergedRouting)) {
    mergedRouting[k] = normalizeEmailProviderId(mergedRouting[k]);
  }

  const storedBrevo = { ...base.brevo, ...(stored.brevo || {}) };
  const storedGmail = { ...base.gmail, ...(stored.gmail || {}) };

  let decryptedBrevoKey = '';
  if (storedBrevo.apiKeyEncrypted) {
    decryptedBrevoKey = decryptSafe(storedBrevo.apiKeyEncrypted);
  } else if (storedBrevo.smtpKeyEncrypted) {
    const legacy = decryptSafe(storedBrevo.smtpKeyEncrypted);
    if (legacy.startsWith('xkeysib-')) decryptedBrevoKey = legacy;
  }

  return {
    primaryProvider: normalizeEmailProviderId(stored.primaryProvider || base.primaryProvider),
    fallbackProvider: normalizeEmailProviderId(stored.fallbackProvider || base.fallbackProvider),
    senderName: stored.senderName ?? base.senderName,
    senderEmail: stored.senderEmail ?? base.senderEmail,
    replyToName: stored.replyToName ?? base.replyToName,
    replyToEmail: stored.replyToEmail ?? base.replyToEmail,
    categorySenders: stored.categorySenders || {},
    routing: mergedRouting,
    brevo: {
      enabled: Boolean(storedBrevo.enabled),
      senderEmail: storedBrevo.senderEmail ?? base.brevo.senderEmail,
      senderName: storedBrevo.senderName ?? base.brevo.senderName,
      replyToEmail: storedBrevo.replyToEmail ?? base.brevo.replyToEmail,
      apiKey: decryptedBrevoKey || env.brevo.apiKey || '',
    },
    gmail: {
      enabled: Boolean(storedGmail.enabled),
      authMethod: 'oauth2_api',
      userEmail: storedGmail.userEmail ?? base.gmail.userEmail,
      connectedAccountEmail: storedGmail.connectedAccountEmail || '',
      senderName: storedGmail.senderName ?? base.gmail.senderName,
      allowBulkNewsletter: Boolean(storedGmail.allowBulkNewsletter),
      oauthClientId: storedGmail.oauthClientId || env.gmail.clientId || '',
      oauthRedirectUri: storedGmail.oauthRedirectUri || env.gmail.redirectUri || '',
      oauthClientSecret: storedGmail.oauthClientSecretEncrypted
        ? decryptSafe(storedGmail.oauthClientSecretEncrypted)
        : env.gmail.clientSecret || '',
      oauthRefreshToken: storedGmail.oauthRefreshTokenEncrypted
        ? decryptSafe(storedGmail.oauthRefreshTokenEncrypted)
        : env.gmail.refreshToken || '',
    },
  };
}

/**
 * Predictable, centralized sender hierarchy (NEVER silently falls back to personal emails):
 *   1. Explicit approved template-level sender override
 *   2. Admin-configured category sender
 *   3. Selected provider verified sender OR Admin global default sender
 */
export function resolveEffectiveSender({
  cfg,
  providerName,
  category = 'transactional',
  templateOverride = null,
}) {
  const normProvider = normalizeEmailProviderId(providerName || cfg?.primaryProvider || 'brevo');
  const defaultReplyToEmail = cfg?.replyToEmail || '';
  const defaultReplyToName = cfg?.replyToName || '';

  // 1. Explicit approved template-specific sender override
  if (templateOverride?.senderOverrideEnabled && templateOverride?.senderEmail) {
    const email = String(templateOverride.senderEmail).trim();
    const name = String(
      templateOverride.senderName || cfg?.senderName || cfg?.brevo?.senderName || 'Meridian'
    ).trim();
    const replyToEmail = String(templateOverride.replyToEmail || defaultReplyToEmail).trim();
    return {
      senderEmail: email,
      senderName: name,
      replyToEmail,
      replyToName: defaultReplyToName,
      source: 'template_override',
      provider: normProvider,
    };
  }

  // 2. Admin-configured per-category sender
  const catSender = cfg?.categorySenders?.[category];
  if (catSender?.senderEmail && String(catSender.senderEmail).trim()) {
    return {
      senderEmail: String(catSender.senderEmail).trim(),
      senderName: String(catSender.senderName || cfg?.senderName || 'Meridian').trim(),
      replyToEmail: defaultReplyToEmail,
      replyToName: defaultReplyToName,
      source: 'category_config',
      provider: normProvider,
    };
  }

  // 3. Provider verified sender vs Global Default Sender
  if (normProvider === 'gmail_api') {
    const gmailEmail = String(cfg?.gmail?.connectedAccountEmail || cfg?.gmail?.userEmail || '').trim();
    if (!gmailEmail) {
      throw ApiError.badRequest(
        'Gmail API has no connected OAuth sender email. Authorize Gmail API in Admin Email Settings.',
        'EMAIL_SENDER_MISSING'
      );
    }
    return {
      senderEmail: gmailEmail,
      senderName: String(cfg?.gmail?.senderName || cfg?.senderName || 'Meridian').trim(),
      replyToEmail: defaultReplyToEmail,
      replyToName: defaultReplyToName,
      source: cfg?.gmail?.connectedAccountEmail ? 'provider_verified' : 'gmail_config',
      provider: 'gmail_api',
    };
  }

  const brevoSender = String(cfg?.brevo?.senderEmail || '').trim();
  const globalSender = String(cfg?.senderEmail || '').trim();

  // If explicit Brevo provider sender is set separately from global, use it; otherwise use global default
  const chosenEmail = brevoSender || globalSender;
  if (!chosenEmail) {
    throw ApiError.badRequest(
      'No verified sender email is configured for Brevo. Set Default Sender Email or Brevo Sender Email in Admin Email Settings.',
      'EMAIL_SENDER_MISSING'
    );
  }

  return {
    senderEmail: chosenEmail,
    senderName: String(cfg?.brevo?.senderName || cfg?.senderName || 'Meridian').trim(),
    replyToEmail: String(cfg?.brevo?.replyToEmail || defaultReplyToEmail).trim(),
    replyToName: defaultReplyToName,
    source: brevoSender && brevoSender !== globalSender ? 'provider_verified' : 'global_default',
    provider: 'brevo',
  };
}

export async function getMaskedEmailConfig() {
  const [cfg, queueConfig, providerHealth] = await Promise.all([
    getRawEmailConfig(),
    getEmailQueueConfig(),
    getProviderHealthTelemetry(),
  ]);

  let effectiveSender = null;
  let senderError = '';
  try {
    effectiveSender = resolveEffectiveSender({ cfg, providerName: cfg.primaryProvider });
  } catch (err) {
    senderError = err?.message || 'Sender email not configured';
  }

  return {
    primaryProvider: cfg.primaryProvider,
    fallbackProvider: cfg.fallbackProvider,
    senderName: cfg.senderName,
    senderEmail: cfg.senderEmail,
    replyToName: cfg.replyToName,
    replyToEmail: cfg.replyToEmail,
    categorySenders: cfg.categorySenders,
    routing: cfg.routing,
    effectiveSender,
    senderError,
    providerHealth,
    queueConfig,
    brevo: {
      enabled: Boolean(cfg.brevo.enabled),
      mode: 'rest_api',
      hasApiKey: Boolean(cfg.brevo.apiKey),
      apiKeyMasked: maskSecretValue(cfg.brevo.apiKey),
      senderEmail: cfg.brevo.senderEmail,
      senderName: cfg.brevo.senderName,
      replyToEmail: cfg.brevo.replyToEmail,
    },
    gmail: {
      enabled: Boolean(cfg.gmail.enabled),
      authMethod: 'oauth2_api',
      userEmail: cfg.gmail.userEmail,
      connectedAccountEmail: cfg.gmail.connectedAccountEmail || cfg.gmail.userEmail || '',
      oauthClientId: cfg.gmail.oauthClientId,
      hasOauthClientSecret: Boolean(cfg.gmail.oauthClientSecret),
      oauthClientSecretMasked: maskSecretValue(cfg.gmail.oauthClientSecret),
      oauthRedirectUri: cfg.gmail.oauthRedirectUri,
      hasOauthRefreshToken: Boolean(cfg.gmail.oauthRefreshToken),
      senderName: cfg.gmail.senderName,
      allowBulkNewsletter: Boolean(cfg.gmail.allowBulkNewsletter),
    },
  };
}

export async function updateEmailConfig(patch = {}, actorUserId = null) {
  const doc = await SystemSetting.findOne({ key: SETTING_KEY });
  const prev = doc?.value || JSON.parse(JSON.stringify(DEFAULT_EMAIL_CONFIG));
  const next = JSON.parse(JSON.stringify(prev));

  const normPrimary = normalizeEmailProviderId(patch.primaryProvider);
  if (['brevo', 'gmail_api'].includes(normPrimary)) {
    next.primaryProvider = normPrimary;
  } else {
    next.primaryProvider = normalizeEmailProviderId(next.primaryProvider || 'brevo');
  }

  const normFallback = normalizeEmailProviderId(patch.fallbackProvider);
  if (['brevo', 'gmail_api', 'none'].includes(normFallback)) {
    next.fallbackProvider = normFallback === next.primaryProvider ? 'none' : normFallback;
  } else {
    next.fallbackProvider = normalizeEmailProviderId(next.fallbackProvider || 'none');
  }

  const prevGlobalSender = next.senderEmail || '';
  if (typeof patch.senderName === 'string') next.senderName = patch.senderName.trim();
  if (typeof patch.senderEmail === 'string') next.senderEmail = patch.senderEmail.trim();
  if (typeof patch.replyToName === 'string') next.replyToName = patch.replyToName.trim();
  if (typeof patch.replyToEmail === 'string') next.replyToEmail = patch.replyToEmail.trim();

  if (patch.routing && typeof patch.routing === 'object') {
    const cleaned = { ...DEFAULT_EMAIL_CONFIG.routing, ...(next.routing || {}) };
    for (const [k, v] of Object.entries(patch.routing)) {
      cleaned[k] = normalizeEmailProviderId(v);
    }
    next.routing = cleaned;
  }

  if (patch.categorySenders && typeof patch.categorySenders === 'object') {
    const cleaned = {};
    for (const [cat, val] of Object.entries(patch.categorySenders)) {
      if (val && typeof val === 'object' && String(val.senderEmail || '').trim()) {
        cleaned[cat] = {
          senderName: String(val.senderName || '').trim(),
          senderEmail: String(val.senderEmail || '').trim(),
        };
      }
    }
    next.categorySenders = cleaned;
  }

  // Update Brevo config safely and keep sender synced unless explicitly overridden
  const b = { ...(DEFAULT_EMAIL_CONFIG.brevo), ...(next.brevo || {}) };
  if (patch.brevo && typeof patch.brevo === 'object') {
    if (typeof patch.brevo.enabled === 'boolean') b.enabled = patch.brevo.enabled;
    if (typeof patch.brevo.senderName === 'string') b.senderName = patch.brevo.senderName.trim();
    if (typeof patch.brevo.replyToEmail === 'string') b.replyToEmail = patch.brevo.replyToEmail.trim();
    if (typeof patch.brevo.senderEmail === 'string') {
      b.senderEmail = patch.brevo.senderEmail.trim();
    } else if (
      typeof patch.senderEmail === 'string' &&
      (!b.senderEmail || b.senderEmail === prevGlobalSender)
    ) {
      b.senderEmail = patch.senderEmail.trim();
    }

    if (patch.brevo.clearApiKey) {
      b.apiKeyEncrypted = '';
      b.smtpKeyEncrypted = '';
    } else if (typeof patch.brevo.apiKey === 'string' && patch.brevo.apiKey.trim()) {
      b.apiKeyEncrypted = encryptSecret(patch.brevo.apiKey.trim(), getKey());
      b.smtpKeyEncrypted = '';
      // If a brand-new API key is saved without explicit brevo.senderEmail, align with global sender
      if (patch.brevo.senderEmail === undefined && next.senderEmail) {
        b.senderEmail = next.senderEmail;
      }
    } else if (typeof patch.brevo.smtpKey === 'string' && patch.brevo.smtpKey.trim().startsWith('xkeysib-')) {
      b.apiKeyEncrypted = encryptSecret(patch.brevo.smtpKey.trim(), getKey());
      b.smtpKeyEncrypted = '';
    }
  } else if (typeof patch.senderEmail === 'string' && (!b.senderEmail || b.senderEmail === prevGlobalSender)) {
    b.senderEmail = patch.senderEmail.trim();
  }
  next.brevo = b;

  if (patch.gmail && typeof patch.gmail === 'object') {
    const g = { ...(DEFAULT_EMAIL_CONFIG.gmail), ...(next.gmail || {}) };
    if (typeof patch.gmail.enabled === 'boolean') g.enabled = patch.gmail.enabled;
    g.authMethod = 'oauth2_api';
    if (typeof patch.gmail.userEmail === 'string') g.userEmail = patch.gmail.userEmail.trim();
    if (typeof patch.gmail.senderName === 'string') g.senderName = patch.gmail.senderName.trim();
    if (typeof patch.gmail.oauthClientId === 'string') g.oauthClientId = patch.gmail.oauthClientId.trim();
    if (typeof patch.gmail.oauthRedirectUri === 'string') g.oauthRedirectUri = patch.gmail.oauthRedirectUri.trim();
    if (typeof patch.gmail.allowBulkNewsletter === 'boolean') {
      g.allowBulkNewsletter = patch.gmail.allowBulkNewsletter;
    }
    if (patch.gmail.clearOauthSecret) {
      g.oauthClientSecretEncrypted = '';
    } else if (typeof patch.gmail.oauthClientSecret === 'string' && patch.gmail.oauthClientSecret.trim()) {
      g.oauthClientSecretEncrypted = encryptSecret(patch.gmail.oauthClientSecret.trim(), getKey());
    }
    if (patch.gmail.disconnectOauth) {
      g.oauthRefreshTokenEncrypted = '';
      g.connectedAccountEmail = '';
      g.userEmail = '';
    } else if (typeof patch.gmail.oauthRefreshToken === 'string' && patch.gmail.oauthRefreshToken.trim()) {
      g.oauthRefreshTokenEncrypted = encryptSecret(patch.gmail.oauthRefreshToken.trim(), getKey());
    }
    next.gmail = g;
  }

  if (patch.queueConfig && typeof patch.queueConfig === 'object') {
    await updateEmailQueueConfig(patch.queueConfig, actorUserId);
  }

  await SystemSetting.findOneAndUpdate(
    { key: SETTING_KEY },
    { $set: { value: next, updatedBy: actorUserId } },
    { upsert: true, new: true }
  );

  return getMaskedEmailConfig();
}

export async function createGmailOAuthConnectUrl(actorUserId, returnTo = '/admin?section=email') {
  const cfg = await getRawEmailConfig();
  const clientId = cfg.gmail.oauthClientId || env.gmail.clientId || env.googleDrive.clientId;
  const clientSecret =
    cfg.gmail.oauthClientSecret || env.gmail.clientSecret || env.googleDrive.clientSecret;
  const redirectUri =
    cfg.gmail.oauthRedirectUri ||
    env.gmail.redirectUri ||
    `${env.frontendUrl.replace(/:\d+$/, ':5000')}/api/v1/admin/email/gmail/callback`;

  if (!clientId || !clientSecret) {
    throw ApiError.serviceUnavailable(
      'Gmail API OAuth client credentials are not configured yet.',
      'GMAIL_OAUTH_UNCONFIGURED'
    );
  }

  const client = new OAuth2Client(clientId, clientSecret, redirectUri);
  const state = jwt.sign(
    { type: 'gmail_api_sender_oauth', sub: String(actorUserId), returnTo },
    env.jwt.accessSecret,
    { expiresIn: '15m' }
  );

  return client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: true,
    scope: [
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/userinfo.email',
    ],
    state,
  });
}

export async function completeGmailOAuthCallback({ code, state }) {
  let payload;
  try {
    payload = jwt.verify(String(state || ''), env.jwt.accessSecret);
  } catch {
    throw ApiError.unauthorized('Gmail OAuth state expired or invalid', 'INVALID_STATE');
  }
  if (!['gmail_api_sender_oauth', 'gmail_smtp_oauth'].includes(payload?.type) || !payload.sub) {
    throw ApiError.unauthorized('Invalid Gmail OAuth state', 'INVALID_STATE');
  }

  const cfg = await getRawEmailConfig();
  const clientId = cfg.gmail.oauthClientId || env.gmail.clientId || env.googleDrive.clientId;
  const clientSecret =
    cfg.gmail.oauthClientSecret || env.gmail.clientSecret || env.googleDrive.clientSecret;
  const redirectUri =
    cfg.gmail.oauthRedirectUri ||
    env.gmail.redirectUri ||
    `${env.frontendUrl.replace(/:\d+$/, ':5000')}/api/v1/admin/email/gmail/callback`;

  const client = new OAuth2Client(clientId, clientSecret, redirectUri);
  const { tokens } = await client.getToken(code);
  client.setCredentials(tokens);

  const infoRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  const infoJson = infoRes.ok ? await infoRes.json() : {};
  const email = infoJson.email || cfg.gmail.userEmail;

  if (!tokens.refresh_token && !cfg.gmail.oauthRefreshToken) {
    throw ApiError.badRequest(
      'Google did not return a refresh token. Re-consent with offline access enabled.',
      'REFRESH_TOKEN_MISSING'
    );
  }

  await updateEmailConfig(
    {
      gmail: {
        enabled: true,
        authMethod: 'oauth2_api',
        userEmail: email,
        ...(tokens.refresh_token ? { oauthRefreshToken: tokens.refresh_token } : {}),
      },
    },
    payload.sub
  );

  await SystemSetting.updateOne(
    { key: SETTING_KEY },
    { $set: { 'value.gmail.connectedAccountEmail': email } }
  );

  return { email, returnTo: payload.returnTo || '/admin?section=email' };
}
