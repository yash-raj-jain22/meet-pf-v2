import dotenv from 'dotenv';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const nodeEnv = process.env.NODE_ENV || 'development';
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
  googleDrive: {
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    redirectUri: process.env.GOOGLE_REDIRECT_URI || '',
    tokenEncryptionKey:
      process.env.GOOGLE_TOKEN_ENCRYPTION_KEY ||
      resolveSecret('TOTP_ENCRYPTION_KEY', 'google-drive-aes-key'),
  },
  brevo: {
    smtpHost: process.env.BREVO_SMTP_HOST || 'smtp-relay.brevo.com',
    smtpPort: Number(process.env.BREVO_SMTP_PORT || 587),
    smtpUser: process.env.BREVO_SMTP_USER || '',
    smtpKey: process.env.BREVO_SMTP_KEY || '',
    senderEmail: process.env.BREVO_SENDER_EMAIL || '',
    senderName: process.env.BREVO_SENDER_NAME || 'Meridian',
  },
  ai: {
    openaiApiKey: process.env.OPENAI_API_KEY || '',
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  },
  worker: {
    runEmbedded: process.env.RUN_EMBEDDED_WORKER !== 'false',
    pollIntervalMs: Math.max(1000, Number(process.env.WORKER_POLL_INTERVAL_MS || 5000)),
  },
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
  return Boolean(
    env.brevo.smtpHost &&
      env.brevo.smtpUser &&
      env.brevo.smtpKey &&
      env.brevo.senderEmail
  );
}
