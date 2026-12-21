import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { AIUsageLog, SystemSetting } from '../../database/models/index.js';
import { decryptSecret, encryptSecret } from '../../utils/crypto.js';
import { maskSecretValue } from '../email/emailConfigService.js';

const SETTING_KEY = 'ai';

export const DEFAULT_AI_CONFIG = {
  defaultProvider: env.ai.groqApiKey ? 'groq' : env.ai.geminiApiKey ? 'gemini' : 'groq',
  fallbackProvider: env.ai.geminiApiKey ? 'gemini' : 'none', // 'groq' | 'gemini' | 'none'
  timeoutMs: 20000,
  maxRetries: 1,
  dailyRequestLimit: 500,
  groq: {
    enabled: Boolean(env.ai.groqApiKey),
    model: env.ai.groqModel || 'llama-3.3-70b-versatile',
    apiKeyEncrypted: '',
    costPer1MTokensUsd: 0,
  },
  gemini: {
    enabled: Boolean(env.ai.geminiApiKey),
    model: env.ai.geminiModel || 'gemini-2.5-flash',
    apiKeyEncrypted: '',
    costPer1MTokensUsd: 0,
  },
  routing: {
    meeting_summary: { provider: 'default', fallback: 'default' },
    transcript_qa: { provider: 'default', fallback: 'default' },
    meeting_assistant: { provider: 'default', fallback: 'default' },
    chat_assistant: { provider: 'default', fallback: 'default' },
    document_analysis: { provider: 'default', fallback: 'default' },
  },
};

function getKey() {
  return env.googleDrive.tokenEncryptionKey || env.totpEncryptionKey;
}

function decryptSafe(val) {
  if (!val) return '';
  try {
    return decryptSecret(val, getKey());
  } catch {
    return '';
  }
}

export async function getRawAiConfig() {
  const base = JSON.parse(JSON.stringify(DEFAULT_AI_CONFIG));
  if (mongoose.connection.readyState !== 1) {
    return {
      ...base,
      groq: { ...base.groq, apiKey: env.ai.groqApiKey || '' },
      gemini: { ...base.gemini, apiKey: env.ai.geminiApiKey || '' },
    };
  }

  const doc = await SystemSetting.findOne({ key: SETTING_KEY });
  const stored = doc?.value || {};
  const merged = {
    defaultProvider: stored.defaultProvider || base.defaultProvider,
    fallbackProvider: stored.fallbackProvider ?? base.fallbackProvider,
    timeoutMs: Number(stored.timeoutMs || base.timeoutMs),
    maxRetries: Number(stored.maxRetries ?? base.maxRetries),
    dailyRequestLimit: Number(stored.dailyRequestLimit ?? base.dailyRequestLimit),
    groq: { ...base.groq, ...(stored.groq || {}) },
    gemini: { ...base.gemini, ...(stored.gemini || {}) },
    routing: { ...base.routing, ...(stored.routing || {}) },
  };

  return {
    ...merged,
    groq: {
      ...merged.groq,
      apiKey: merged.groq.apiKeyEncrypted
        ? decryptSafe(merged.groq.apiKeyEncrypted)
        : env.ai.groqApiKey || '',
    },
    gemini: {
      ...merged.gemini,
      apiKey: merged.gemini.apiKeyEncrypted
        ? decryptSafe(merged.gemini.apiKeyEncrypted)
        : env.ai.geminiApiKey || '',
    },
  };
}

export async function getMaskedAiConfig() {
  const cfg = await getRawAiConfig();
  return {
    defaultProvider: cfg.defaultProvider,
    fallbackProvider: cfg.fallbackProvider,
    timeoutMs: cfg.timeoutMs,
    maxRetries: cfg.maxRetries,
    dailyRequestLimit: cfg.dailyRequestLimit,
    groq: {
      enabled: Boolean(cfg.groq.enabled),
      model: cfg.groq.model,
      hasApiKey: Boolean(cfg.groq.apiKey),
      apiKeyMasked: maskSecretValue(cfg.groq.apiKey),
      costPer1MTokensUsd: cfg.groq.costPer1MTokensUsd || 0,
    },
    gemini: {
      enabled: Boolean(cfg.gemini.enabled),
      model: cfg.gemini.model,
      hasApiKey: Boolean(cfg.gemini.apiKey),
      apiKeyMasked: maskSecretValue(cfg.gemini.apiKey),
      costPer1MTokensUsd: cfg.gemini.costPer1MTokensUsd || 0,
    },
    routing: cfg.routing,
  };
}

export async function updateAiConfig(patch = {}, actorUserId = null) {
  const doc = await SystemSetting.findOne({ key: SETTING_KEY });
  const prev = doc?.value || JSON.parse(JSON.stringify(DEFAULT_AI_CONFIG));
  const next = JSON.parse(JSON.stringify(prev));

  if (['groq', 'gemini'].includes(patch.defaultProvider)) {
    next.defaultProvider = patch.defaultProvider;
  }
  if (['groq', 'gemini', 'none'].includes(patch.fallbackProvider)) {
    next.fallbackProvider =
      patch.fallbackProvider === next.defaultProvider ? 'none' : patch.fallbackProvider;
  }
  if (patch.timeoutMs !== undefined) {
    next.timeoutMs = Math.max(3000, Math.min(60000, Number(patch.timeoutMs) || 20000));
  }
  if (patch.maxRetries !== undefined) {
    next.maxRetries = Math.max(0, Math.min(3, Number(patch.maxRetries) || 0));
  }
  if (patch.dailyRequestLimit !== undefined) {
    next.dailyRequestLimit = Math.max(10, Math.min(50000, Number(patch.dailyRequestLimit) || 500));
  }

  for (const keyName of ['groq', 'gemini']) {
    if (patch[keyName] && typeof patch[keyName] === 'object') {
      const target = { ...(DEFAULT_AI_CONFIG[keyName]), ...(next[keyName] || {}) };
      if (typeof patch[keyName].enabled === 'boolean') target.enabled = patch[keyName].enabled;
      if (typeof patch[keyName].model === 'string' && patch[keyName].model.trim()) {
        target.model = patch[keyName].model.trim();
      }
      if (patch[keyName].costPer1MTokensUsd !== undefined) {
        target.costPer1MTokensUsd = Math.max(0, Number(patch[keyName].costPer1MTokensUsd) || 0);
      }
      if (patch[keyName].clearApiKey) {
        target.apiKeyEncrypted = '';
      } else if (typeof patch[keyName].apiKey === 'string' && patch[keyName].apiKey.trim()) {
        target.apiKeyEncrypted = encryptSecret(patch[keyName].apiKey.trim(), getKey());
      }
      next[keyName] = target;
    }
  }

  if (patch.routing && typeof patch.routing === 'object') {
    next.routing = { ...(DEFAULT_AI_CONFIG.routing), ...(next.routing || {}), ...patch.routing };
  }

  await SystemSetting.findOneAndUpdate(
    { key: SETTING_KEY },
    { $set: { value: next, updatedBy: actorUserId } },
    { upsert: true, new: true }
  );

  return getMaskedAiConfig();
}

export async function getAiMonitoringStats({ days = 30 } = {}) {
  const since = new Date(Date.now() - Math.max(1, Number(days)) * 86400_000);
  const [byProvider, fallbacks, recentErrors] = await Promise.all([
    AIUsageLog.aggregate([
      { $match: { createdAt: { $gte: since } } },
      {
        $group: {
          _id: { provider: '$provider', status: '$status' },
          requests: { $sum: 1 },
          totalTokens: { $sum: '$totalTokens' },
          estimatedCostUsd: { $sum: '$estimatedCostUsd' },
        },
      },
    ]),
    AIUsageLog.countDocuments({ createdAt: { $gte: since }, status: 'fallback_success' }),
    AIUsageLog.find({ createdAt: { $gte: since }, status: 'failed' })
      .select('feature provider model errorCode errorMessage latencyMs createdAt')
      .sort({ createdAt: -1 })
      .limit(20),
  ]);

  return {
    windowDays: Number(days),
    byProvider,
    fallbackCount: fallbacks,
    recentErrors,
  };
}
