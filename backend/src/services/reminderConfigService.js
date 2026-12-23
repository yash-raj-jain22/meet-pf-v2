import mongoose from 'mongoose';
import { SystemSetting } from '../database/models/index.js';

const REMINDER_SETTING_KEY = 'reminders';
const CACHE_TTL_MS = 30_000;

let cachedConfig = null;
let cachedAt = 0;

export const DEFAULT_REMINDER_CONFIG = {
  enabled: true,
  channels: {
    email: true,
    inApp: true,
    browser: true,
  },
  availableTimings: [5, 10, 15, 30, 60, 120, 1440],
  defaultTimings: [15],
  maxRetryAttempts: 3,
  retryBackoffSeconds: 60,
  deliveryBatchLimit: 25,
  retentionDays: 30,
  lateGraceMinutes: 60,
  emailTemplateKey: 'meeting_reminder',
  inAppTitleTemplate: 'Upcoming meeting: {{meetingTitle}}',
  inAppBodyTemplate: 'Starts {{timingLabel}} at {{localDateTime}} ({{timezone}})',
};

export function invalidateReminderConfigCache() {
  cachedConfig = null;
  cachedAt = 0;
}

function normalizeTimingsArray(arr, fallback) {
  if (!Array.isArray(arr)) return [...fallback];
  const cleaned = [...new Set(arr.map((n) => Math.round(Number(n))).filter((n) => Number.isFinite(n) && n >= 1 && n <= 10080))];
  cleaned.sort((a, b) => b - a);
  return cleaned.length > 0 ? cleaned : [...fallback];
}

function normalizeConfigDoc(stored = {}) {
  const availableTimings = normalizeTimingsArray(
    stored.availableTimings,
    DEFAULT_REMINDER_CONFIG.availableTimings
  );
  const rawDefaults = normalizeTimingsArray(
    stored.defaultTimings,
    DEFAULT_REMINDER_CONFIG.defaultTimings
  );
  const defaultTimings = rawDefaults.filter((t) => availableTimings.includes(t));

  return {
    enabled:
      typeof stored.enabled === 'boolean' ? stored.enabled : DEFAULT_REMINDER_CONFIG.enabled,
    channels: {
      email:
        typeof stored.channels?.email === 'boolean'
          ? stored.channels.email
          : DEFAULT_REMINDER_CONFIG.channels.email,
      inApp:
        typeof stored.channels?.inApp === 'boolean'
          ? stored.channels.inApp
          : DEFAULT_REMINDER_CONFIG.channels.inApp,
      browser:
        typeof stored.channels?.browser === 'boolean'
          ? stored.channels.browser
          : DEFAULT_REMINDER_CONFIG.channels.browser,
    },
    availableTimings,
    defaultTimings:
      defaultTimings.length > 0 ? defaultTimings : [availableTimings[0] || 15],
    maxRetryAttempts: Math.max(
      1,
      Math.min(10, Number(stored.maxRetryAttempts ?? DEFAULT_REMINDER_CONFIG.maxRetryAttempts) || 3)
    ),
    retryBackoffSeconds: Math.max(
      10,
      Math.min(3600, Number(stored.retryBackoffSeconds ?? DEFAULT_REMINDER_CONFIG.retryBackoffSeconds) || 60)
    ),
    deliveryBatchLimit: Math.max(
      1,
      Math.min(200, Number(stored.deliveryBatchLimit ?? DEFAULT_REMINDER_CONFIG.deliveryBatchLimit) || 25)
    ),
    retentionDays: Math.max(
      1,
      Math.min(365, Number(stored.retentionDays ?? DEFAULT_REMINDER_CONFIG.retentionDays) || 30)
    ),
    lateGraceMinutes: Math.max(
      0,
      Math.min(720, Number(stored.lateGraceMinutes ?? DEFAULT_REMINDER_CONFIG.lateGraceMinutes) || 60)
    ),
    emailTemplateKey: String(
      stored.emailTemplateKey || DEFAULT_REMINDER_CONFIG.emailTemplateKey
    ).trim(),
    inAppTitleTemplate: String(
      stored.inAppTitleTemplate || DEFAULT_REMINDER_CONFIG.inAppTitleTemplate
    ).trim(),
    inAppBodyTemplate: String(
      stored.inAppBodyTemplate || DEFAULT_REMINDER_CONFIG.inAppBodyTemplate
    ).trim(),
  };
}

export async function getRawReminderConfig() {
  if (mongoose.connection.readyState !== 1) {
    return normalizeConfigDoc();
  }
  if (cachedConfig && Date.now() - cachedAt < CACHE_TTL_MS) {
    return cachedConfig;
  }
  const doc = await SystemSetting.findOne({ key: REMINDER_SETTING_KEY }).lean();
  const normalized = normalizeConfigDoc(doc?.value || {});
  cachedConfig = normalized;
  cachedAt = Date.now();
  return normalized;
}

export async function getPublicReminderPolicy() {
  const cfg = await getRawReminderConfig();
  return {
    enabled: cfg.enabled,
    channels: { ...cfg.channels },
    availableTimings: [...cfg.availableTimings],
    defaultTimings: [...cfg.defaultTimings],
  };
}

export async function updateAdminReminderSettings(patch = {}, actorUserId = null) {
  const current = await getRawReminderConfig();

  const nextAvailable =
    patch.availableTimings !== undefined
      ? normalizeTimingsArray(patch.availableTimings, current.availableTimings)
      : current.availableTimings;

  const merged = normalizeConfigDoc({
    ...current,
    ...(typeof patch.enabled === 'boolean' ? { enabled: patch.enabled } : {}),
    channels: {
      ...current.channels,
      ...(typeof patch.channels?.email === 'boolean' ? { email: patch.channels.email } : {}),
      ...(typeof patch.channels?.inApp === 'boolean' ? { inApp: patch.channels.inApp } : {}),
      ...(typeof patch.channels?.browser === 'boolean' ? { browser: patch.channels.browser } : {}),
    },
    availableTimings: nextAvailable,
    defaultTimings:
      patch.defaultTimings !== undefined
        ? normalizeTimingsArray(patch.defaultTimings, current.defaultTimings)
        : current.defaultTimings,
    ...(patch.maxRetryAttempts !== undefined ? { maxRetryAttempts: patch.maxRetryAttempts } : {}),
    ...(patch.retryBackoffSeconds !== undefined
      ? { retryBackoffSeconds: patch.retryBackoffSeconds }
      : {}),
    ...(patch.deliveryBatchLimit !== undefined
      ? { deliveryBatchLimit: patch.deliveryBatchLimit }
      : {}),
    ...(patch.retentionDays !== undefined ? { retentionDays: patch.retentionDays } : {}),
    ...(patch.lateGraceMinutes !== undefined ? { lateGraceMinutes: patch.lateGraceMinutes } : {}),
    ...(typeof patch.emailTemplateKey === 'string' && patch.emailTemplateKey.trim()
      ? { emailTemplateKey: patch.emailTemplateKey.trim() }
      : {}),
    ...(typeof patch.inAppTitleTemplate === 'string' && patch.inAppTitleTemplate.trim()
      ? { inAppTitleTemplate: patch.inAppTitleTemplate.trim().slice(0, 160) }
      : {}),
    ...(typeof patch.inAppBodyTemplate === 'string' && patch.inAppBodyTemplate.trim()
      ? { inAppBodyTemplate: patch.inAppBodyTemplate.trim().slice(0, 400) }
      : {}),
  });

  await SystemSetting.findOneAndUpdate(
    { key: REMINDER_SETTING_KEY },
    { $set: { value: merged, updatedBy: actorUserId } },
    { upsert: true, new: true }
  );
  invalidateReminderConfigCache();
  return merged;
}
