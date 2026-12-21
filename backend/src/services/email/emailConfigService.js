import mongoose from 'mongoose';
import { OAuth2Client } from 'google-auth-library';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { SystemSetting } from '../../database/models/index.js';
import { ApiError } from '../../utils/ApiError.js';
import { decryptSecret, encryptSecret } from '../../utils/crypto.js';

const SETTING_KEY = 'email';

export const DEFAULT_EMAIL_CONFIG = {
  primaryProvider: 'brevo',
  fallbackProvider: 'none', // 'brevo' | 'gmail_smtp' | 'none'
  senderName: env.brevo.senderName || env.appName || 'Meridian',
  senderEmail: env.brevo.senderEmail || env.gmail.userEmail || '',
  routing: {
    transactional: 'primary',
    newsletter: 'brevo',
    meeting_reminder: 'primary',
    security: 'primary',
    app_update: 'brevo',
  },
  brevo: {
    enabled: Boolean(
      (env.brevo.apiKey ||
        (env.brevo.smtpKey && env.brevo.smtpKey.startsWith('xkeysib-')) ||
        (env.brevo.smtpUser && env.brevo.smtpKey)) &&
        (env.brevo.senderEmail || env.gmail.userEmail)
    ),
    smtpHost: env.brevo.smtpHost || 'smtp-relay.brevo.com',
    smtpPort: Number(env.brevo.smtpPort || 587),
    encryption: 'starttls',
    smtpUser: env.brevo.smtpUser || '',
    smtpKeyEncrypted: '',
    apiKeyEncrypted: '',
    senderEmail: env.brevo.senderEmail || '',
    senderName: env.brevo.senderName || 'Meridian',
  },
  gmail: {
    enabled: Boolean(env.gmail.userEmail && (env.gmail.refreshToken || env.gmail.appPassword)),
    authMethod: env.gmail.refreshToken ? 'oauth2' : 'app_password', // 'oauth2' | 'workspace_relay' | 'app_password'
    smtpHost: env.gmail.smtpHost || 'smtp.gmail.com',
    smtpPort: Number(env.gmail.smtpPort || 587),
    encryption: 'starttls',
    userEmail: env.gmail.userEmail || '',
    appPasswordEncrypted: '',
    oauthClientId: env.gmail.clientId || '',
    oauthClientSecretEncrypted: '',
    oauthRedirectUri: env.gmail.redirectUri || '',
    oauthRefreshTokenEncrypted: '',
    senderName: env.appName || 'Meridian',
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

export async function getRawEmailConfig() {
  const base = JSON.parse(JSON.stringify(DEFAULT_EMAIL_CONFIG));
  if (mongoose.connection.readyState !== 1) {
    return {
      ...base,
      brevo: {
        ...base.brevo,
        smtpKey: env.brevo.smtpKey || '',
        apiKey: env.brevo.apiKey || '',
      },
      gmail: {
        ...base.gmail,
        appPassword: env.gmail.appPassword || '',
        oauthClientSecret: env.gmail.clientSecret || '',
        oauthRefreshToken: env.gmail.refreshToken || '',
      },
    };
  }

  const doc = await SystemSetting.findOne({ key: SETTING_KEY });
  const stored = doc?.value || {};
  const merged = {
    primaryProvider: stored.primaryProvider || base.primaryProvider,
    fallbackProvider: stored.fallbackProvider || base.fallbackProvider,
    senderName: stored.senderName ?? base.senderName,
    senderEmail: stored.senderEmail ?? base.senderEmail,
    routing: { ...base.routing, ...(stored.routing || {}) },
    brevo: { ...base.brevo, ...(stored.brevo || {}) },
    gmail: { ...base.gmail, ...(stored.gmail || {}) },
  };

  return {
    ...merged,
    brevo: {
      ...merged.brevo,
      smtpKey: merged.brevo.smtpKeyEncrypted
        ? decryptSafe(merged.brevo.smtpKeyEncrypted)
        : env.brevo.smtpKey || '',
      apiKey: merged.brevo.apiKeyEncrypted
        ? decryptSafe(merged.brevo.apiKeyEncrypted)
        : env.brevo.apiKey || '',
    },
    gmail: {
      ...merged.gmail,
      appPassword: merged.gmail.appPasswordEncrypted
        ? decryptSafe(merged.gmail.appPasswordEncrypted)
        : env.gmail.appPassword || '',
      oauthClientSecret: merged.gmail.oauthClientSecretEncrypted
        ? decryptSafe(merged.gmail.oauthClientSecretEncrypted)
        : env.gmail.clientSecret || '',
      oauthRefreshToken: merged.gmail.oauthRefreshTokenEncrypted
        ? decryptSafe(merged.gmail.oauthRefreshTokenEncrypted)
        : env.gmail.refreshToken || '',
    },
  };
}

export async function getMaskedEmailConfig() {
  const cfg = await getRawEmailConfig();
  const effectiveApiKey =
    cfg.brevo.apiKey ||
    (String(cfg.brevo.smtpKey || '').startsWith('xkeysib-') ? cfg.brevo.smtpKey : '');
  const effectiveSmtpKey = String(cfg.brevo.smtpKey || '').startsWith('xkeysib-')
    ? ''
    : cfg.brevo.smtpKey;

  return {
    primaryProvider: cfg.primaryProvider,
    fallbackProvider: cfg.fallbackProvider,
    senderName: cfg.senderName,
    senderEmail: cfg.senderEmail,
    routing: cfg.routing,
    brevo: {
      enabled: Boolean(cfg.brevo.enabled),
      effectiveMode: effectiveApiKey ? 'http_api' : 'smtp',
      smtpHost: cfg.brevo.smtpHost,
      smtpPort: cfg.brevo.smtpPort,
      encryption: cfg.brevo.encryption,
      smtpUser: cfg.brevo.smtpUser,
      hasSmtpKey: Boolean(effectiveSmtpKey),
      smtpKeyMasked: maskSecretValue(effectiveSmtpKey),
      hasApiKey: Boolean(effectiveApiKey),
      apiKeyMasked: maskSecretValue(effectiveApiKey),
      senderEmail: cfg.brevo.senderEmail,
      senderName: cfg.brevo.senderName,
    },
    gmail: {
      enabled: Boolean(cfg.gmail.enabled),
      authMethod: cfg.gmail.authMethod,
      smtpHost: cfg.gmail.smtpHost,
      smtpPort: cfg.gmail.smtpPort,
      encryption: cfg.gmail.encryption,
      userEmail: cfg.gmail.userEmail,
      connectedAccountEmail: cfg.gmail.connectedAccountEmail || cfg.gmail.userEmail || '',
      hasAppPassword: Boolean(cfg.gmail.appPassword),
      appPasswordMasked: maskSecretValue(cfg.gmail.appPassword),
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

  if (['brevo', 'gmail_smtp'].includes(patch.primaryProvider)) {
    next.primaryProvider = patch.primaryProvider;
  }
  if (['brevo', 'gmail_smtp', 'none'].includes(patch.fallbackProvider)) {
    next.fallbackProvider =
      patch.fallbackProvider === next.primaryProvider ? 'none' : patch.fallbackProvider;
  }
  if (typeof patch.senderName === 'string') next.senderName = patch.senderName.trim();
  if (typeof patch.senderEmail === 'string') next.senderEmail = patch.senderEmail.trim();
  if (patch.routing && typeof patch.routing === 'object') {
    next.routing = { ...(DEFAULT_EMAIL_CONFIG.routing), ...(next.routing || {}), ...patch.routing };
  }

  if (patch.brevo && typeof patch.brevo === 'object') {
    const b = { ...(DEFAULT_EMAIL_CONFIG.brevo), ...(next.brevo || {}) };
    if (typeof patch.brevo.enabled === 'boolean') b.enabled = patch.brevo.enabled;
    if (typeof patch.brevo.smtpHost === 'string') b.smtpHost = patch.brevo.smtpHost.trim();
    if (patch.brevo.smtpPort) b.smtpPort = Number(patch.brevo.smtpPort);
    if (['starttls', 'tls', 'auto'].includes(patch.brevo.encryption)) {
      b.encryption = patch.brevo.encryption;
    }
    if (typeof patch.brevo.smtpUser === 'string') b.smtpUser = patch.brevo.smtpUser.trim();
    if (typeof patch.brevo.senderEmail === 'string') b.senderEmail = patch.brevo.senderEmail.trim();
    if (typeof patch.brevo.senderName === 'string') b.senderName = patch.brevo.senderName.trim();
    if (patch.brevo.clearSmtpKey) {
      b.smtpKeyEncrypted = '';
    } else if (typeof patch.brevo.smtpKey === 'string' && patch.brevo.smtpKey.trim()) {
      const trimmedKey = patch.brevo.smtpKey.trim();
      if (trimmedKey.startsWith('xkeysib-')) {
        b.apiKeyEncrypted = encryptSecret(trimmedKey, getKey());
      } else {
        b.smtpKeyEncrypted = encryptSecret(trimmedKey, getKey());
      }
    }
    if (patch.brevo.clearApiKey) {
      b.apiKeyEncrypted = '';
    } else if (typeof patch.brevo.apiKey === 'string' && patch.brevo.apiKey.trim()) {
      b.apiKeyEncrypted = encryptSecret(patch.brevo.apiKey.trim(), getKey());
    }
    next.brevo = b;
  }

  if (patch.gmail && typeof patch.gmail === 'object') {
    const g = { ...(DEFAULT_EMAIL_CONFIG.gmail), ...(next.gmail || {}) };
    if (typeof patch.gmail.enabled === 'boolean') g.enabled = patch.gmail.enabled;
    if (['oauth2', 'workspace_relay', 'app_password'].includes(patch.gmail.authMethod)) {
      g.authMethod = patch.gmail.authMethod;
    }
    if (typeof patch.gmail.smtpHost === 'string') g.smtpHost = patch.gmail.smtpHost.trim();
    if (patch.gmail.smtpPort) g.smtpPort = Number(patch.gmail.smtpPort);
    if (['starttls', 'tls', 'auto'].includes(patch.gmail.encryption)) {
      g.encryption = patch.gmail.encryption;
    }
    if (typeof patch.gmail.userEmail === 'string') g.userEmail = patch.gmail.userEmail.trim();
    if (typeof patch.gmail.senderName === 'string') g.senderName = patch.gmail.senderName.trim();
    if (typeof patch.gmail.oauthClientId === 'string') g.oauthClientId = patch.gmail.oauthClientId.trim();
    if (typeof patch.gmail.oauthRedirectUri === 'string') g.oauthRedirectUri = patch.gmail.oauthRedirectUri.trim();
    if (typeof patch.gmail.allowBulkNewsletter === 'boolean') {
      g.allowBulkNewsletter = patch.gmail.allowBulkNewsletter;
    }
    if (patch.gmail.clearAppPassword) {
      g.appPasswordEncrypted = '';
    } else if (typeof patch.gmail.appPassword === 'string' && patch.gmail.appPassword.trim()) {
      g.appPasswordEncrypted = encryptSecret(patch.gmail.appPassword.trim(), getKey());
    }
    if (patch.gmail.clearOauthSecret) {
      g.oauthClientSecretEncrypted = '';
    } else if (typeof patch.gmail.oauthClientSecret === 'string' && patch.gmail.oauthClientSecret.trim()) {
      g.oauthClientSecretEncrypted = encryptSecret(patch.gmail.oauthClientSecret.trim(), getKey());
    }
    if (patch.gmail.disconnectOauth) {
      g.oauthRefreshTokenEncrypted = '';
      g.connectedAccountEmail = '';
    } else if (typeof patch.gmail.oauthRefreshToken === 'string' && patch.gmail.oauthRefreshToken.trim()) {
      g.oauthRefreshTokenEncrypted = encryptSecret(patch.gmail.oauthRefreshToken.trim(), getKey());
    }
    next.gmail = g;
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
      'Gmail OAuth client credentials are not configured yet.',
      'GMAIL_OAUTH_UNCONFIGURED'
    );
  }

  const client = new OAuth2Client(clientId, clientSecret, redirectUri);
  const state = jwt.sign(
    { type: 'gmail_smtp_oauth', sub: String(actorUserId), returnTo },
    env.jwt.accessSecret,
    { expiresIn: '15m' }
  );

  return client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: true,
    scope: ['https://mail.google.com/', 'https://www.googleapis.com/auth/userinfo.email'],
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
  if (payload?.type !== 'gmail_smtp_oauth' || !payload.sub) {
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
        authMethod: 'oauth2',
        userEmail: email,
        ...(tokens.refresh_token ? { oauthRefreshToken: tokens.refresh_token } : {}),
      },
    },
    payload.sub
  );

  // Also persist connectedAccountEmail cleanly
  const doc = await SystemSetting.findOne({ key: SETTING_KEY });
  if (doc?.value?.gmail) {
    doc.value.gmail.connectedAccountEmail = email;
    doc.markModified('value');
    await doc.save();
  }

  return { email, returnTo: payload.returnTo || '/admin?section=email' };
}
