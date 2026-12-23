import dotenv from 'dotenv';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const nodeEnv = process.env.NODE_ENV || 'development';
if (nodeEnv !== 'test') {
  dotenv.config({ path: path.resolve(__dirname, '../../.env') });
}
const isProduction = nodeEnv === 'production';
const isTest = nodeEnv === 'test';

function resolveSecret(envKey, fallbackSeed) {
  const val = process.env[envKey];
  if (val && val.trim().length >= 16) return val.trim();
  if (isProduction) {
    throw new Error(`Missing or weak required production secret: ${envKey}`);
  }
  return crypto.createHash('sha256').update(`meridian-dev-${fallbackSeed}`).digest('hex');
}

export const env = {
  nodeEnv,
  isProduction,
  isTest,
  port: Number(process.env.PORT || 5000),
  appName: process.env.APP_NAME || 'Meridian',
  frontendUrl: (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, ''),
  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean),
  mongoUri: process.env.MONGODB_URI || '',
  jwt: {
    accessSecret: resolveSecret('JWT_ACCESS_SECRET', 'access'),
    refreshSecret: resolveSecret('JWT_REFRESH_SECRET', 'refresh'),
    meetingSecret: resolveSecret('JWT_MEETING_SECRET', 'meeting'),
    accessTtl: '60m',
    refreshTtlDays: 30,
  },
  totpEncryptionKey: resolveSecret('TOTP_ENCRYPTION_KEY', 'totp-aes-key').slice(0, 64),
  allowRegistration: process.env.ALLOW_REGISTRATION !== 'false',
  cookieDomain: process.env.COOKIE_DOMAIN || undefined,
  livekit: {
    url: process.env.LIVEKIT_URL || '',
    apiKey: process.env.LIVEKIT_API_KEY || '',
    apiSecret: process.env.LIVEKIT_API_SECRET || '',
    webhookApiKey: process.env.LIVEKIT_WEBHOOK_API_KEY || process.env.LIVEKIT_API_KEY || '',
  },
  egressS3: {
    bucket: process.env.EGRESS_S3_BUCKET || '',
    region: process.env.EGRESS_S3_REGION || '',
    accessKey: process.env.EGRESS_S3_ACCESS_KEY || '',
    secretKey: process.env.EGRESS_S3_SECRET_KEY || '',
    endpoint: process.env.EGRESS_S3_ENDPOINT || '',
  },
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || '',
    apiKey: process.env.CLOUDINARY_API_KEY || '',
    apiSecret: process.env.CLOUDINARY_API_SECRET || '',
  },
  googleSignIn: {
    clientId: (process.env.GOOGLE_SIGNIN_CLIENT_ID || process.env.GOOGLE_CLIENT_ID || '').trim(),
    clientSecret: (process.env.GOOGLE_SIGNIN_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET || '').trim(),
    redirectUri: (process.env.GOOGLE_SIGNIN_REDIRECT_URI || '').trim(),
  },
  googleDrive: {
    clientId: (process.env.GOOGLE_CLIENT_ID || '').trim(),
    clientSecret: (process.env.GOOGLE_CLIENT_SECRET || '').trim(),
    redirectUri: (process.env.GOOGLE_REDIRECT_URI || '').trim(),
    tokenEncryptionKey:
      process.env.GOOGLE_TOKEN_ENCRYPTION_KEY ||
      resolveSecret('TOTP_ENCRYPTION_KEY', 'google-drive-aes-key'),
  },
  brevo: {
    apiKey:
      process.env.BREVO_API_KEY ||
      (String(process.env.BREVO_SMTP_KEY || '').startsWith('xkeysib-')
        ? process.env.BREVO_SMTP_KEY
        : ''),
    senderEmail: process.env.BREVO_SENDER_EMAIL || '',
    senderName: process.env.BREVO_SENDER_NAME || process.env.APP_NAME || 'Meridian',
    replyToEmail: process.env.BREVO_REPLY_TO_EMAIL || '',
    replyToName: process.env.BREVO_REPLY_TO_NAME || '',
    webhookSecret: process.env.BREVO_WEBHOOK_SECRET || '',
  },
  gmail: {
    userEmail: process.env.GMAIL_API_SENDER_EMAIL || process.env.GMAIL_SMTP_USER || '',
    senderName: process.env.GMAIL_SENDER_NAME || process.env.APP_NAME || 'Meridian',
    clientId: process.env.GMAIL_OAUTH_CLIENT_ID || process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GMAIL_OAUTH_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET || '',
    redirectUri: process.env.GMAIL_OAUTH_REDIRECT_URI || '',
    refreshToken: process.env.GMAIL_OAUTH_REFRESH_TOKEN || '',
  },
  ai: {
    groqApiKey: process.env.GROQ_API_KEY || '',
    groqModel: process.env.GROQ_MODEL || 'openai/gpt-oss-20b',
    openaiApiKey: process.env.OPENAI_API_KEY || '',
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  },
  onedrive: {
    clientId: process.env.ONEDRIVE_CLIENT_ID || '',
    clientSecret: process.env.ONEDRIVE_CLIENT_SECRET || '',
    redirectUri: process.env.ONEDRIVE_REDIRECT_URI || '',
    tenantId: process.env.ONEDRIVE_TENANT_ID || 'common',
  },
  dropbox: {
    clientId: process.env.DROPBOX_CLIENT_ID || '',
    clientSecret: process.env.DROPBOX_CLIENT_SECRET || '',
    redirectUri: process.env.DROPBOX_REDIRECT_URI || '',
  },
  worker: {
    runEmbedded: process.env.RUN_EMBEDDED_WORKER !== 'false',
    pollIntervalMs: Math.max(1000, Number(process.env.WORKER_POLL_INTERVAL_MS || 5000)),
  },
  cronSecret: (process.env.CRON_SECRET || '').trim(),
};

export function isLiveKitConfigured() {
  return Boolean(env.livekit.url && env.livekit.apiKey && env.livekit.apiSecret);
}

export function isEgressS3Configured() {
  return Boolean(
    isLiveKitConfigured() &&
      env.egressS3.bucket &&
      env.egressS3.accessKey &&
      env.egressS3.secretKey
  );
}

export function isCloudinaryConfigured() {
  return Boolean(env.cloudinary.cloudName && env.cloudinary.apiKey && env.cloudinary.apiSecret);
}

export function isGoogleDriveConfigured() {
  return Boolean(
    env.googleDrive.clientId &&
      env.googleDrive.clientSecret &&
      env.googleDrive.redirectUri
  );
}

export function isBrevoConfigured() {
  return Boolean(env.brevo.apiKey && env.brevo.senderEmail);
}

export function isGmailApiConfigured() {
  return Boolean(
    env.gmail.clientId &&
      env.gmail.clientSecret &&
      env.gmail.refreshToken &&
      env.gmail.userEmail
  );
}
