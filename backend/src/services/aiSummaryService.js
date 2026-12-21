import mongoose from 'mongoose';
import { logger } from '../config/logger.js';
import { AIUsageLog, User } from '../database/models/index.js';
import { getRawAiConfig } from './ai/aiConfigService.js';
import { GeminiProvider } from './ai/geminiProvider.js';
import { GroqProvider } from './ai/groqProvider.js';

let aiProviderOverrides = null;

/**
 * Deterministic test hook for Groq / Gemini fallback tests without external calls.
 */
export function setAiProviderTestOverrides(overrides = null) {
  aiProviderOverrides = overrides;
}

function getProviderModule(name) {
  if (aiProviderOverrides?.[name]) return aiProviderOverrides[name];
  if (name === 'groq') return GroqProvider;
  if (name === 'gemini') return GeminiProvider;
  return null;
}

export function isTransientAiError(err) {
  const status = Number(err?.status || err?.response?.status || 0);
  const code = String(err?.code || '').toUpperCase();
  const msg = String(err?.message || '').toLowerCase();

  // Never failover or retry bad payload (400), invalid key (401), permission denied (403)
  if ([400, 401, 403, 404, 422].includes(status)) {
    return false;
  }
  if (['NO_API_KEY', 'INVALID_PAYLOAD'].includes(code)) {
    return false;
  }
  if (
    msg.includes('invalid api key') ||
    msg.includes('api key not valid') ||
    msg.includes('unauthorized') ||
    msg.includes('bad request')
  ) {
    return false;
  }

  // Transient outages / timeouts / rate limits
  if ([408, 429, 500, 502, 503, 504].includes(status)) return true;
  if (['ABORT_ERR', 'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN'].includes(code)) {
    return true;
  }
  if (
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('abort') ||
    msg.includes('rate limit') ||
    msg.includes('temporarily unavailable')
  ) {
    return true;
  }
  return false;
}

function estimateCost(providerCfg, totalTokens) {
  const rate = Number(providerCfg?.costPer1MTokensUsd || 0);
  if (!rate || !totalTokens) return 0;
  return Number(((totalTokens / 1_000_000) * rate).toFixed(6));
}

async function logUsageSafe(entry) {
  if (mongoose.connection.readyState !== 1) return;
  await AIUsageLog.create(entry).catch(() => {});
}

async function checkDailyAiQuota(cfg) {
  if (mongoose.connection.readyState !== 1) return;
  const limit = Number(cfg.dailyRequestLimit || 500);
  if (!limit) return;
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const countToday = await AIUsageLog.countDocuments({
    createdAt: { $gte: startOfDay },
    status: { $in: ['success', 'fallback_success'] },
  });
  if (countToday >= limit) {
    throw Object.assign(new Error(`Daily AI request limit (${limit}) reached`), {
      status: 429,
      code: 'AI_DAILY_LIMIT_REACHED',
    });
  }
}

function resolveFeatureChain(cfg, feature) {
  const route = cfg.routing?.[feature] || {};
  const primary =
    route.provider && route.provider !== 'default' ? route.provider : cfg.defaultProvider || 'groq';
  let fallback =
    route.fallback && route.fallback !== 'default' ? route.fallback : cfg.fallbackProvider || 'none';
  if (fallback === primary) fallback = 'none';
  return { primary, fallback };
}

export async function runAiTaskWithFallback({
  feature = 'meeting_summary',
  systemPrompt,
  userPrompt,
  jsonMode = false,
  userId = null,
  meetingId = null,
  forceProvider = '',
  testOverrides = null,
}) {
  if (userId && mongoose.connection.readyState === 1) {
    const u = await User.findById(userId).select('preferences.privacy');
    if (u?.preferences?.privacy?.allowExternalAi === false) {
      return { skippedByPrivacy: true, reason: 'EXTERNAL_AI_DISABLED_BY_USER' };
    }
  }

  const cfg = await getRawAiConfig();
  if (forceProvider && cfg[forceProvider]) {
    const targetCfg = { ...cfg[forceProvider] };
    if (testOverrides?.apiKey) targetCfg.apiKey = testOverrides.apiKey;
    if (testOverrides?.model) targetCfg.model = testOverrides.model;
    if (feature === 'connection_test' && targetCfg.apiKey) {
      targetCfg.enabled = true;
    }
    cfg[forceProvider] = targetCfg;
  }
  await checkDailyAiQuota(cfg);

  const { primary, fallback } = forceProvider
    ? { primary: forceProvider, fallback: 'none' }
    : resolveFeatureChain(cfg, feature);

  const tried = new Set();
  const tryOrder = [primary, ...(fallback && fallback !== 'none' ? [fallback] : [])];
  let primaryErr = null;
  let primaryName = '';

  for (let i = 0; i < tryOrder.length; i += 1) {
    const name = tryOrder[i];
    if (!name || tried.has(name)) continue;
    tried.add(name);

    const impl = getProviderModule(name);
    const providerCfg = cfg[name] || {};
    const hasOverride = Boolean(aiProviderOverrides?.[name]);
    const configured = hasOverride || (impl && impl.isConfigured(cfg));

    if (!configured) {
      if (i === 0) {
        primaryName = name;
        primaryErr = Object.assign(new Error(`${name} provider not configured`), {
          status: 503,
          code: 'PROVIDER_UNCONFIGURED',
        });
      }
      continue;
    }

    const maxAttempts = i === 0 ? Math.max(1, Number(cfg.maxRetries || 0) + 1) : 1;
    let lastAttemptErr = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const res = await impl.generate({
          apiKey: providerCfg.apiKey,
          model: providerCfg.model,
          systemPrompt,
          userPrompt,
          jsonMode,
          timeoutMs: cfg.timeoutMs || 20000,
        });

        await logUsageSafe({
          userId,
          meetingId,
          feature,
          provider: name,
          model: res.model || providerCfg.model || '',
          fallbackFrom: i > 0 ? primaryName : '',
          status: i > 0 ? 'fallback_success' : 'success',
          promptTokens: res.promptTokens || 0,
          completionTokens: res.completionTokens || 0,
          totalTokens: res.totalTokens || 0,
          estimatedCostUsd: estimateCost(providerCfg, res.totalTokens || 0),
          latencyMs: res.latencyMs || 0,
        });

        return {
          ...res,
          fallbackUsed: i > 0,
          fallbackFrom: i > 0 ? primaryName : '',
        };
      } catch (err) {
        lastAttemptErr = err;
        if (!isTransientAiError(err)) {
          break;
        }
      }
    }

    await logUsageSafe({
      userId,
      meetingId,
      feature,
      provider: name,
      model: providerCfg.model || '',
      status: 'failed',
      errorCode: String(lastAttemptErr?.code || lastAttemptErr?.status || 'AI_ERROR'),
      errorMessage: String(lastAttemptErr?.message || 'AI request failed').slice(0, 240),
    });

    if (i === 0) {
      primaryName = name;
      primaryErr = lastAttemptErr;
      // Do not fall back for bad auth keys or invalid payloads!
      if (!isTransientAiError(lastAttemptErr) && lastAttemptErr?.code !== 'PROVIDER_UNCONFIGURED') {
        throw lastAttemptErr;
      }
    } else {
      throw Object.assign(
        new Error(
          `Both primary (${primaryName}) and fallback (${name}) AI providers failed: ${lastAttemptErr?.message || ''}`
        ),
        { status: lastAttemptErr?.status || 502 }
      );
    }
  }

  if (primaryErr) throw primaryErr;
  return null;
}

export async function testAiProviderConnection(providerName, overrides = {}) {
  const cfg = await getRawAiConfig();
  const effectiveKey = overrides?.apiKey || cfg?.[providerName]?.apiKey || '';

  const res = await runAiTaskWithFallback({
    feature: 'connection_test',
    systemPrompt: 'Reply strictly with the word OK.',
    userPrompt: 'Connection check',
    jsonMode: false,
    forceProvider: providerName,
    testOverrides: overrides,
  });

  const availableModels =
    providerName === 'groq' && effectiveKey
      ? await GroqProvider.listModels(effectiveKey, 8000).catch(() => [])
      : [];

  return {
    ok: Boolean(res?.text),
    reachable: Boolean(res?.text),
    provider: providerName,
    model: res?.model || '',
    latencyMs: res?.latencyMs || 0,
    availableModels,
  };
}

function buildPromptText(title, segments) {
  return segments
    .map((s) => {
      const mm = String(Math.floor((s.relativeSec || 0) / 60)).padStart(2, '0');
      const ss = String(Math.floor((s.relativeSec || 0) % 60)).padStart(2, '0');
      return `[${mm}:${ss}] ${s.speakerName}: ${s.text}`;
    })
    .join('\n')
    .slice(0, 28000);
}

function deterministicExtractiveSummary(title, segments) {
  if (!segments.length) {
    return {
      provider: 'extractive-local',
      overview: `No spoken transcript segments were recorded for "${title}".`,
      keyPoints: [],
      decisions: [],
      actionItems: [],
      keyTimestamps: [],
    };
  }

  const speakers = [...new Set(segments.map((s) => s.speakerName))];
  const sentences = segments.map((s) => {
    const plain = s.toObject ? s.toObject() : s;
    return {
      ...plain,
      text: plain.text || '',
    };
  });

  const actionRegex = /\b(will|todo|to-do|action item|follow up|send|prepare|schedule|review|share|assign|need to|must)\b/i;
  const decisionRegex = /\b(decided|agreed|approved|confirmed|let's go with|we will use|finalized|settled)\b/i;

  const actionItems = sentences
    .filter((s) => actionRegex.test(s.text))
    .slice(0, 8)
    .map((s) => ({
      task: s.text,
      owner: s.speakerName,
      dueCue: '',
    }));

  const decisions = sentences
    .filter((s) => decisionRegex.test(s.text))
    .slice(0, 6)
    .map((s) => `${s.speakerName}: ${s.text}`);

  const keyPoints = sentences
    .filter((s) => s.text.length > 25)
    .slice(0, 6)
    .map((s) => `${s.speakerName}: ${s.text}`);

  const step = Math.max(1, Math.floor(sentences.length / 4));
  const keyTimestamps = sentences
    .filter((_, idx) => idx % step === 0)
    .slice(0, 5)
    .map((s) => ({
      relativeSec: Math.round(s.relativeSec || 0),
      label: `${s.speakerName}: ${s.text.slice(0, 72)}${s.text.length > 72 ? '...' : ''}`,
    }));

  return {
    provider: 'extractive-local',
    overview: `Meeting "${title}" captured ${segments.length} transcript segments across ${speakers.length} participant(s): ${speakers.join(', ')}.`,
    keyPoints,
    decisions,
    actionItems,
    keyTimestamps,
  };
}

export async function generateTranscriptSummary({ title, segments, userId = null, meetingId = null }) {
  if (!segments.length) {
    return deterministicExtractiveSummary(title, segments);
  }
  const transcriptText = buildPromptText(title, segments);

  try {
    const res = await runAiTaskWithFallback({
      feature: 'meeting_summary',
      userId,
      meetingId,
      jsonMode: true,
      systemPrompt:
        'Summarize meeting transcripts strictly into JSON with keys: overview (string), keyPoints (string[]), decisions (string[]), actionItems ({task, owner, dueCue}[]), keyTimestamps ({relativeSec, label}[]). Be concise and accurate.',
      userPrompt: `Meeting Title: ${title}\n\nTranscript:\n${transcriptText}`,
    });
    if (res && !res.skippedByPrivacy && res.text) {
      let parsedSummary = {};
      try {
        parsedSummary = JSON.parse(res.text);
      } catch {
        const cleaned = String(res.text)
          .replace(/```json\s*/gi, '')
          .replace(/```/g, '')
          .trim();
        const match = cleaned.match(/\{[\s\S]*\}/);
        parsedSummary = match ? JSON.parse(match[0]) : {};
      }
      return {
        provider: `${res.provider}:${res.model}`,
        fallbackUsed: Boolean(res.fallbackUsed),
        ...parsedSummary,
      };
    }
  } catch (err) {
    logger.warn({ err: err?.message }, 'External AI summary unavailable; using deterministic local summary');
  }

  return deterministicExtractiveSummary(title, segments);
}

export async function answerTranscriptQuestion({
  title,
  segments,
  question,
  userId = null,
  meetingId = null,
}) {
  if (!segments.length) {
    return {
      answer: 'This meeting does not have transcript segments yet.',
      citations: [],
      provider: 'extractive-local',
    };
  }

  const transcriptText = buildPromptText(title, segments);

  try {
    const res = await runAiTaskWithFallback({
      feature: 'transcript_qa',
      userId,
      meetingId,
      jsonMode: false,
      systemPrompt:
        'Answer questions strictly based on the provided meeting transcript. Quote timestamps if relevant.',
      userPrompt: `Meeting: ${title}\n\nTranscript:\n${transcriptText}\n\nQuestion: ${question}`,
    });
    if (res && !res.skippedByPrivacy && res.text) {
      return {
        answer: res.text,
        citations: [],
        provider: `${res.provider}:${res.model}`,
        fallbackUsed: Boolean(res.fallbackUsed),
      };
    }
  } catch (err) {
    logger.warn({ err: err?.message }, 'External AI transcript Q&A failed; falling back to local relevance match');
  }

  const terms = String(question)
    .toLowerCase()
    .split(/\W+/)
    .filter((t) => t.length > 2);
  const scored = segments
    .map((seg) => {
      const textLower = seg.text.toLowerCase();
      const score = terms.reduce((acc, term) => (textLower.includes(term) ? acc + 1 : acc), 0);
      return { seg, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  if (!scored.length) {
    return {
      answer: 'No matching discussion points were found in the transcript for that query.',
      citations: [],
      provider: 'extractive-local',
    };
  }

  const lines = scored.map(
    ({ seg }) => `[${Math.floor(seg.relativeSec / 60)}m${Math.floor(seg.relativeSec % 60)}s] ${seg.speakerName}: "${seg.text}"`
  );
  return {
    answer: `Relevant excerpts from the transcript:\n${lines.join('\n')}`,
    citations: scored.map(({ seg }) => ({
      relativeSec: seg.relativeSec,
      speakerName: seg.speakerName,
      text: seg.text,
    })),
    provider: 'extractive-local',
  };
}
