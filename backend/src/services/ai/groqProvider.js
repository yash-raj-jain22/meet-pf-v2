export const GroqProvider = {
  name: 'groq',

  isConfigured(cfg) {
    return Boolean(cfg?.groq?.enabled && cfg?.groq?.apiKey);
  },

  async generate({ apiKey, model = 'llama-3.3-70b-versatile', systemPrompt, userPrompt, jsonMode = false, timeoutMs = 20000 }) {
    if (!apiKey) {
      throw Object.assign(new Error('Groq API key not configured'), { status: 401, code: 'NO_API_KEY' });
    }
    const started = Date.now();
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
        messages: [
          ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
          { role: 'user', content: userPrompt },
        ],
      }),
    });

    const latencyMs = Date.now() - started;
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
      model: json.model || model,
      text,
      promptTokens: json.usage?.prompt_tokens || 0,
      completionTokens: json.usage?.completion_tokens || 0,
      totalTokens: json.usage?.total_tokens || 0,
      latencyMs,
    };
  },
};
