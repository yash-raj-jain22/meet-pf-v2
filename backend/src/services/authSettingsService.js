import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { SystemSetting } from '../database/models/index.js';

const AUTH_SETTING_KEY = 'auth';
const AUTH_SETTINGS_CACHE_TTL_MS = 60_000;
let cachedAuthSettings = null;
let cachedAuthSettingsAt = 0;

export function invalidateAuthSettingsCache() {
  cachedAuthSettings = null;
  cachedAuthSettingsAt = 0;
}

export async function getAuthSettings() {
  const defaults = {
    googleSignInEnabled: Boolean(env.googleSignIn.clientId),
    googleClientId: env.googleSignIn.clientId || '',
    emailOtpLoginEnabled: true,
    requireEmailVerification: false,
    allowAutoSignupWithGoogle: true,
    otpExpiryMinutes: 10,
    otpCooldownSeconds: 60,
    otpMaxAttempts: 5,
  };

  if (mongoose.connection.readyState !== 1) return defaults;
  if (cachedAuthSettings && Date.now() - cachedAuthSettingsAt < AUTH_SETTINGS_CACHE_TTL_MS) {
    return cachedAuthSettings;
  }

  const doc = await SystemSetting.findOne({ key: AUTH_SETTING_KEY }).lean();
  const stored = doc?.value || {};
  const googleClientId = String(stored.googleClientId || defaults.googleClientId || '').trim();
  const resolved = {
    ...defaults,
    ...stored,
    googleClientId,
    googleSignInEnabled:
      typeof stored.googleSignInEnabled === 'boolean'
        ? stored.googleSignInEnabled
        : Boolean(googleClientId),
  };

  cachedAuthSettings = resolved;
  cachedAuthSettingsAt = Date.now();
  return resolved;
}

export async function updateAuthSettings(patch = {}, actorUserId = null) {
  const curr = await getAuthSettings();
  const next = {
    ...curr,
    ...(typeof patch.googleSignInEnabled === 'boolean' ? { googleSignInEnabled: patch.googleSignInEnabled } : {}),
    ...(typeof patch.googleClientId === 'string' ? { googleClientId: patch.googleClientId.trim() } : {}),
    ...(typeof patch.emailOtpLoginEnabled === 'boolean' ? { emailOtpLoginEnabled: patch.emailOtpLoginEnabled } : {}),
    ...(typeof patch.requireEmailVerification === 'boolean'
      ? { requireEmailVerification: patch.requireEmailVerification }
      : {}),
    ...(typeof patch.allowAutoSignupWithGoogle === 'boolean'
      ? { allowAutoSignupWithGoogle: patch.allowAutoSignupWithGoogle }
      : {}),
    ...(patch.otpExpiryMinutes !== undefined
      ? { otpExpiryMinutes: Math.max(3, Math.min(30, Number(patch.otpExpiryMinutes) || 10)) }
      : {}),
    ...(patch.otpCooldownSeconds !== undefined
      ? { otpCooldownSeconds: Math.max(15, Math.min(300, Number(patch.otpCooldownSeconds) || 60)) }
      : {}),
    ...(patch.otpMaxAttempts !== undefined
      ? { otpMaxAttempts: Math.max(3, Math.min(10, Number(patch.otpMaxAttempts) || 5)) }
      : {}),
  };

  await SystemSetting.findOneAndUpdate(
    { key: AUTH_SETTING_KEY },
    { $set: { value: next, updatedBy: actorUserId } },
    { upsert: true, new: true }
  );
  invalidateAuthSettingsCache();
  return next;
}
