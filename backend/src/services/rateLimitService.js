import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { RateLimitBucket, RateLimitEvent, SystemSetting } from '../database/models/index.js';
import { ApiError } from '../utils/ApiError.js';

const SETTING_KEY = 'rate_limits';

export const DEFAULT_RATE_LIMIT_RULES = {
  auth: {
    label: 'Authentication (login, register, 2FA, password reset)',
    enabled: true,
    windowMs: 15 * 60 * 1000,
    max: env.isTest ? 500 : 30,
    lockedSecurityFloor: true,
    minAllowedMax: 5,
    maxAllowedMax: 100,
  },
  chat_message: {
    label: 'In-meeting chat messages & attachments',
    enabled: true,
    windowMs: 10 * 1000,
    max: env.isTest ? 200 : 12,
    lockedSecurityFloor: false,
    minAllowedMax: 3,
    maxAllowedMax: 60,
  },
  chat_reaction: {
    label: 'Meeting reactions burst limit',
    enabled: true,
    windowMs: 10 * 1000,
    max: env.isTest ? 200 : 20,
    lockedSecurityFloor: false,
    minAllowedMax: 5,
    maxAllowedMax: 100,
  },
  meetings: {
    label: 'Meeting creation, joins & host controls',
    enabled: true,
    windowMs: 60 * 1000,
    max: env.isTest ? 500 : 45,
    lockedSecurityFloor: false,
    minAllowedMax: 10,
    maxAllowedMax: 200,
  },
  ai: {
    label: 'AI summaries, transcript Q&A & assistant',
    enabled: true,
    windowMs: 60 * 1000,
    max: env.isTest ? 200 : 20,
    lockedSecurityFloor: false,
    minAllowedMax: 3,
    maxAllowedMax: 120,
  },
  email: {
    label: 'Newsletter & email dispatch endpoints',
    enabled: true,
    windowMs: 60 * 1000,
    max: env.isTest ? 200 : 20,
    lockedSecurityFloor: false,
    minAllowedMax: 3,
    maxAllowedMax: 120,
  },
  email_otp: {
    label: 'Email OTP requests & verification attempts',
    enabled: true,
    windowMs: 10 * 60 * 1000,
    max: env.isTest ? 200 : 12,
    lockedSecurityFloor: true,
    minAllowedMax: 3,
    maxAllowedMax: 60,
  },
  uploads: {
    label: 'Avatars, chat uploads & storage actions',
    enabled: true,
    windowMs: 60 * 1000,
    max: env.isTest ? 200 : 25,
    lockedSecurityFloor: false,
    minAllowedMax: 5,
    maxAllowedMax: 150,
  },
  search: {
    label: 'Search & listing endpoints',
    enabled: true,
    windowMs: 60 * 1000,
    max: env.isTest ? 500 : 90,
    lockedSecurityFloor: false,
    minAllowedMax: 15,
    maxAllowedMax: 500,
  },
  admin: {
    label: 'Administrative actions',
    enabled: true,
    windowMs: 60 * 1000,
    max: env.isTest ? 1000 : 150,
    lockedSecurityFloor: true,
    minAllowedMax: 30,
    maxAllowedMax: 500,
  },
  api: {
    label: 'General API protection',
    enabled: true,
    windowMs: 60 * 1000,
    max: env.isTest ? 5000 : 450,
    lockedSecurityFloor: true,
    minAllowedMax: 100,
    maxAllowedMax: 2000,
  },
};

export async function getRateLimitRules() {
  const rules = JSON.parse(JSON.stringify(DEFAULT_RATE_LIMIT_RULES));
  if (mongoose.connection.readyState !== 1) return rules;

  const doc = await SystemSetting.findOne({ key: SETTING_KEY });
  const overrides = doc?.value?.rules || {};
  for (const [k, def] of Object.entries(rules)) {
    const ov = overrides[k];
    if (!ov) continue;
    if (!def.lockedSecurityFloor && typeof ov.enabled === 'boolean') {
      def.enabled = ov.enabled;
    }
    if (ov.windowMs !== undefined) {
      def.windowMs = Math.max(5000, Math.min(3600_000, Number(ov.windowMs) || def.windowMs));
    }
    if (ov.max !== undefined) {
      def.max = Math.max(def.minAllowedMax, Math.min(def.maxAllowedMax, Number(ov.max) || def.max));
    }
  }
  return rules;
}

export async function updateRateLimitRule(category, patch = {}, actorUserId = null) {
  const rules = await getRateLimitRules();
  const def = rules[category];
  if (!def) throw ApiError.notFound('Rate limit category not found', 'UNKNOWN_CATEGORY');

  if (def.lockedSecurityFloor && patch.enabled === false) {
    throw ApiError.forbidden(
      `Security-critical rate limit "${category}" cannot be disabled`,
      'SECURITY_LIMIT_LOCKED'
    );
  }

  const doc = await SystemSetting.findOne({ key: SETTING_KEY });
  const nextVal = doc?.value || { rules: {} };
  nextVal.rules = nextVal.rules || {};
  const nextRule = { ...(nextVal.rules[category] || {}) };

  if (typeof patch.enabled === 'boolean' && !def.lockedSecurityFloor) {
    nextRule.enabled = patch.enabled;
  }
  if (patch.windowMs !== undefined) {
    nextRule.windowMs = Math.max(5000, Math.min(3600_000, Number(patch.windowMs) || def.windowMs));
  }
  if (patch.max !== undefined) {
    nextRule.max = Math.max(def.minAllowedMax, Math.min(def.maxAllowedMax, Number(patch.max) || def.max));
  }

  nextVal.rules[category] = nextRule;
  await SystemSetting.findOneAndUpdate(
    { key: SETTING_KEY },
    { $set: { value: nextVal, updatedBy: actorUserId } },
    { upsert: true, new: true }
  );

  return getRateLimitRules();
}

export async function consumeRateLimit({
  category,
  identifier,
  userId = null,
  ipAddress = '',
  meetingCode = '',
  route = '',
  bypassTestHeader = false,
  overrideMax = null,
}) {
  if (mongoose.connection.readyState !== 1) {
    return { allowed: true, remaining: 999, limit: 999, retryAfterSec: 0 };
  }

  const rules = await getRateLimitRules();
  const rule = rules[category] || rules.api;
  if (!rule.enabled && !rule.lockedSecurityFloor) {
    return { allowed: true, remaining: 999, limit: 999, retryAfterSec: 0 };
  }

  // Allow automated test suites to run unconstrained unless explicitly exercising rate limits with a dedicated header/override
  const limit = overrideMax || rule.max;
  if (env.isTest && !bypassTestHeader && !overrideMax) {
    return { allowed: true, remaining: limit, limit, retryAfterSec: 0 };
  }

  const nowMs = Date.now();
  const windowMs = rule.windowMs || 60_000;
  const bucketSlot = Math.floor(nowMs / windowMs);
  const windowStart = new Date(bucketSlot * windowMs);
  const windowEnd = new Date((bucketSlot + 1) * windowMs + 2000);
  const retryAfterSec = Math.max(1, Math.ceil(((bucketSlot + 1) * windowMs - nowMs) / 1000));
  const fullKey = `${category}:${identifier}:${bucketSlot}`;

  const bucket = await RateLimitBucket.findOneAndUpdate(
    { key: fullKey },
    {
      $inc: { count: 1 },
      $setOnInsert: {
        category,
        windowStart,
        expireAt: windowEnd,
      },
    },
    { upsert: true, new: true }
  );

  const count = bucket?.count || 1;
  if (count > limit) {
    await RateLimitEvent.create({
      category,
      key: fullKey,
      userId: userId || null,
      ipAddress: ipAddress || '',
      meetingCode: meetingCode || '',
      route: route || '',
      limit,
      count,
      retryAfterSec,
    }).catch(() => {});

    return {
      allowed: false,
      remaining: 0,
      limit,
      count,
      retryAfterSec,
      message: `Too many requests in ${category.replace('_', ' ')}. Try again in ${retryAfterSec}s.`,
    };
  }

  return {
    allowed: true,
    remaining: Math.max(0, limit - count),
    limit,
    count,
    retryAfterSec: 0,
  };
}

export async function getRateLimitOverview() {
  const [rules, recentEvents, blockedByCategory] = await Promise.all([
    getRateLimitRules(),
    RateLimitEvent.find()
      .select('category userId ipAddress meetingCode route limit count retryAfterSec createdAt')
      .sort({ createdAt: -1 })
      .limit(40),
    RateLimitEvent.aggregate([
      { $group: { _id: '$category', blockedCount: { $sum: 1 } } },
    ]),
  ]);

  return {
    rules,
    recentEvents,
    blockedByCategory: Object.fromEntries(blockedByCategory.map((b) => [b._id, b.blockedCount])),
  };
}
