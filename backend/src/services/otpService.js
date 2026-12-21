import crypto from 'crypto';
import { env } from '../config/env.js';
import { JOB_PRIORITY, JOB_TYPE } from '../constants/index.js';
import { EmailOtp } from '../database/models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { getAuthSettings } from './authSettingsService.js';
import { buildEmailOtpEmail } from './emailService.js';
import { renderTemplateByKey } from './email/emailTemplateService.js';
import { enqueueJob } from './jobQueueService.js';
import { processSingleJob } from '../workers/jobRunner.js';

let otpTestObserver = null;

export function setOtpTestObserver(fn) {
  if (env.isProduction) return;
  otpTestObserver = fn;
}

const PURPOSE_LABELS = {
  register_verify: 'Account Email Verification',
  login_otp: 'Sign-In Verification',
  email_change: 'Email Change Confirmation',
  sensitive_action: 'Security Action Verification',
  google_link: 'Google Account Linking',
};

function generateNumericOtp(digits = 6) {
  const max = 10 ** digits;
  const n = crypto.randomInt(0, max);
  return String(n).padStart(digits, '0');
}

function hashOtpCode({ email, purpose, code, salt }) {
  return crypto
    .createHash('sha256')
    .update(`${purpose}:${String(email).toLowerCase()}:${code}:${salt}`)
    .digest('hex');
}

export async function issueEmailOtp({
  email,
  userId = null,
  name = '',
  purpose,
  metadata = {},
  ipAddress = '',
  queueOnly = false,
}) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw ApiError.badRequest('Valid email address is required', 'INVALID_EMAIL');
  }

  const settings = await getAuthSettings();
  const now = new Date();
  const latestActive = await EmailOtp.findOne({
    email: cleanEmail,
    purpose,
    usedAt: null,
    expiresAt: { $gt: now },
  }).sort({ createdAt: -1 });

  if (latestActive && latestActive.resendAvailableAt > now) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((latestActive.resendAvailableAt.getTime() - now.getTime()) / 1000)
    );
    throw Object.assign(
      ApiError.tooManyRequests(
        `Please wait ${retryAfterSeconds}s before requesting another verification code.`,
        'OTP_RESEND_COOLDOWN'
      ),
      { retryAfterSeconds }
    );
  }

  // Invalidate any earlier unused OTPs for the same email & purpose
  await EmailOtp.updateMany(
    { email: cleanEmail, purpose, usedAt: null },
    { $set: { usedAt: now } }
  );

  const code = generateNumericOtp(6);
  const salt = crypto.randomBytes(16).toString('hex');
  const codeHash = hashOtpCode({ email: cleanEmail, purpose, code, salt });
  const expiryMinutes = Number(settings.otpExpiryMinutes || 10);
  const cooldownSeconds = Number(settings.otpCooldownSeconds || 60);

  const otpDoc = await EmailOtp.create({
    email: cleanEmail,
    userId,
    purpose,
    codeHash,
    salt,
    attempts: 0,
    maxAttempts: Number(settings.otpMaxAttempts || 5),
    resendAvailableAt: new Date(now.getTime() + cooldownSeconds * 1000),
    expiresAt: new Date(now.getTime() + expiryMinutes * 60_000),
    metadata,
    ipAddress,
  });

  if (otpTestObserver && !env.isProduction) {
    otpTestObserver({ email: cleanEmail, purpose, code, id: String(otpDoc._id) });
  }

  const purposeLabel = PURPOSE_LABELS[purpose] || 'Verification';
  let mailContent;
  try {
    const rendered = await renderTemplateByKey('email_otp', {
      userName: name || cleanEmail.split('@')[0],
      userEmail: cleanEmail,
      otpCode: code,
      expiresMinutes: String(expiryMinutes),
      purposeLabel,
    });
    mailContent = {
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    };
  } catch {
    mailContent = buildEmailOtpEmail({
      name: name || cleanEmail.split('@')[0],
      code,
      purposeLabel,
      expiresMinutes: expiryMinutes,
    });
  }

  await enqueueJob({
    type: JOB_TYPE.SEND_EMAIL,
    priority: JOB_PRIORITY.HIGH,
    maxAttempts: 3,
    idempotencyKey: `otp:${otpDoc._id}`,
    payload: {
      to: cleanEmail,
      category: 'otp',
      priority: 'high',
      templateKey: 'email_otp',
      subject: mailContent.subject,
      html: mailContent.html,
      text: mailContent.text,
      idempotencyKey: `otp_mail:${otpDoc._id}`,
    },
  });

  // Flush high-priority OTP job immediately outside test-queue assertions so users receive OTP instantly
  if (!queueOnly && !env.isTest) {
    processSingleJob().catch(() => {});
  }

  return {
    expiresAt: otpDoc.expiresAt,
    resendAvailableAt: otpDoc.resendAvailableAt,
    expiryMinutes,
    cooldownSeconds,
  };
}

export async function verifyEmailOtp({ email, purpose, code }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanCode = String(code || '').trim();
  if (!cleanEmail || !/^\d{6}$/.test(cleanCode)) {
    throw ApiError.badRequest('Enter the 6-digit verification code', 'OTP_INVALID_FORMAT');
  }

  const otpDoc = await EmailOtp.findOne({
    email: cleanEmail,
    purpose,
    usedAt: null,
  }).sort({ createdAt: -1 });

  if (!otpDoc) {
    throw ApiError.badRequest('No active verification code found. Request a new code.', 'OTP_INVALID');
  }

  const now = new Date();
  if (otpDoc.expiresAt <= now) {
    throw ApiError.badRequest('Verification code has expired. Request a new code.', 'OTP_EXPIRED');
  }

  if (otpDoc.attempts >= otpDoc.maxAttempts) {
    throw ApiError.tooManyRequests(
      'Too many incorrect attempts. Request a new verification code.',
      'OTP_MAX_ATTEMPTS'
    );
  }

  const expectedHash = hashOtpCode({
    email: cleanEmail,
    purpose,
    code: cleanCode,
    salt: otpDoc.salt,
  });
  const a = Buffer.from(otpDoc.codeHash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  const matches = a.length === b.length && crypto.timingSafeEqual(a, b);

  if (!matches) {
    const incremented = await EmailOtp.findByIdAndUpdate(
      otpDoc._id,
      { $inc: { attempts: 1 } },
      { new: true }
    );
    const remaining = Math.max(0, (incremented?.maxAttempts || 5) - (incremented?.attempts || 0));
    if (remaining <= 0) {
      throw ApiError.tooManyRequests(
        'Too many incorrect attempts. Request a new verification code.',
        'OTP_MAX_ATTEMPTS'
      );
    }
    throw ApiError.badRequest(
      `Invalid verification code (${remaining} attempt${remaining === 1 ? '' : 's'} remaining).`,
      'OTP_INVALID'
    );
  }

  const consumed = await EmailOtp.findOneAndUpdate(
    { _id: otpDoc._id, usedAt: null },
    { $set: { usedAt: now } },
    { new: true }
  );
  if (!consumed) {
    throw ApiError.badRequest('Verification code has already been used.', 'OTP_ALREADY_USED');
  }

  return {
    verified: true,
    userId: consumed.userId,
    metadata: consumed.metadata || {},
  };
}
