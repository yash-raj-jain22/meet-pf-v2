const PREFERRED_GROQ_CHAT_ORDER = [
  'openai/gpt-oss-20b',
  'openai/gpt-oss-120b',
  'qwen/qwen3.8-27b',
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'allam-2-7b',
];

function isChatCapableGroqModel(id) {
  const lower = String(id || '').toLowerCase();
  if (!lower) return false;
  if (lower.includes('whisper') || lower.includes('orpheus') || lower.includes('prompt-guard')) {
    return false;
  }
  return true;
}

export const GroqProvider = {
  name: 'groq',

  isConfigured(cfg) {
    return Boolean(cfg?.groq?.enabled && cfg?.groq?.apiKey);
  },

  async listModels(apiKey, timeoutMs = 10000) {
    if (!apiKey) return [];
    try {
      const res = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) return [];
      const json = await res.json();
      const ids = (json.data || []).map((m) => m.id).filter(isChatCapableGroqModel);
      return ids.sort((a, b) => {
        const ia = PREFERRED_GROQ_CHAT_ORDER.indexOf(a);
        const ib = PREFERRED_GROQ_CHAT_ORDER.indexOf(b);
        return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      });
    } catch {
      return [];
    }
  },

  async generate({ apiKey, model = 'openai/gpt-oss-20b', systemPrompt, userPrompt, jsonMode = false, timeoutMs = 20000 }) {
    if (!apiKey) {
      throw Object.assign(new Error('Groq API key not configured'), { status: 401, code: 'NO_API_KEY' });
    }

    const invoke = async (chosenModel) => {
      const started = Date.now();
      const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: chosenModel,
          temperature: 0.2,
          ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
          messages: [
            ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      const latencyMs = Date.now() - started;
      return { response, latencyMs };
    };

    const requestedModel = (model || 'openai/gpt-oss-20b').trim();
    let { response, latencyMs } = await invoke(requestedModel);

    // Auto-recover if the configured model is not provisioned on this Groq account (HTTP 404 model_not_found)
    if (response.status === 404) {
      const available = await this.listModels(apiKey, Math.min(timeoutMs, 10000));
      const fallbackModel = available.find((m) => m !== requestedModel);
      if (fallbackModel) {
        ({ response, latencyMs } = await invoke(fallbackModel));
      }
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw Object.assign(new Error(`Groq HTTP ${response.status}: ${errText.slice(0, 180)}`), {
        status: response.status,
        code: `HTTP_${response.status}`,
      });
    }

    const json = await response.json();
    const text = json.choices?.[0]?.message?.content;
    if (!text) {
      throw Object.assign(new Error('Empty response returned from Groq'), {
        status: 502,
        code: 'EMPTY_RESPONSE',
      });
    }

    return {
      provider: 'groq',
      model: json.model || requestedModel,
      text,
      promptTokens: json.usage?.prompt_tokens || 0,
      completionTokens: json.usage?.completion_tokens || 0,
      totalTokens: json.usage?.total_tokens || 0,
      latencyMs,
    };
  },
};
