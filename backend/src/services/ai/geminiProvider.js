export const GeminiProvider = {
  name: 'gemini',

  isConfigured(cfg) {
    return Boolean(cfg?.gemini?.enabled && cfg?.gemini?.apiKey);
  },

  async generate({ apiKey, model = 'gemini-2.5-flash', systemPrompt, userPrompt, jsonMode = false, timeoutMs = 20000 }) {
    if (!apiKey) {
      throw Object.assign(new Error('Gemini API key not configured'), { status: 401, code: 'NO_API_KEY' });
    }
    const started = Date.now();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const prompt = systemPrompt ? `${systemPrompt}\n\n${userPrompt}` : userPrompt;
    const response = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        generationConfig: {
          temperature: 0.2,
          ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
        },
        contents: [{ parts: [{ text: prompt }] }],
      }),
    });

    const latencyMs = Date.now() - started;
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw Object.assign(new Error(`Gemini HTTP ${response.status}: ${errText.slice(0, 180)}`), {
        status: response.status,
        code: `HTTP_${response.status}`,
      });
    }

    const json = await response.json();
    const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      throw Object.assign(new Error('Empty response returned from Gemini'), {
        status: 502,
        code: 'EMPTY_RESPONSE',
      });
    }

    const usage = json.usageMetadata || {};
    return {
      provider: 'gemini',
      model,
      text,
      promptTokens: usage.promptTokenCount || 0,
      completionTokens: usage.candidatesTokenCount || 0,
      totalTokens: usage.totalTokenCount || 0,
      latencyMs,
    };
  },
};
