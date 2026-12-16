import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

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

async function summarizeWithOpenAI(title, transcriptText) {
  if (!env.ai.openaiApiKey) return null;
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.ai.openaiApiKey}`,
    },
    body: JSON.stringify({
      model: env.ai.openaiModel,
      response_format: { type: 'json_object' },
      temperature: 0.2,
      messages: [
        {
          role: 'system',
          content:
            'You summarize meeting transcripts strictly into JSON with keys: overview (string), keyPoints (string[]), decisions (string[]), actionItems ({task, owner, dueCue}[]), keyTimestamps ({relativeSec, label}[]). Be concise and accurate.',
        },
        {
          role: 'user',
          content: `Meeting Title: ${title}\n\nTranscript:\n${transcriptText}`,
        },
      ],
    }),
  });
  if (!response.ok) {
    throw new Error(`OpenAI HTTP ${response.status}`);
  }
  const json = await response.json();
  const content = json.choices?.[0]?.message?.content;
  if (!content) throw new Error('Empty OpenAI summary response');
  return { provider: `openai:${env.ai.openaiModel}`, ...JSON.parse(content) };
}

async function summarizeWithGemini(title, transcriptText) {
  if (!env.ai.geminiApiKey) return null;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    env.ai.geminiModel
  )}:generateContent?key=${encodeURIComponent(env.ai.geminiApiKey)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
      contents: [
        {
          parts: [
            {
              text: `Summarize this meeting strictly as JSON with keys: overview (string), keyPoints (string[]), decisions (string[]), actionItems (array of {task, owner, dueCue}), keyTimestamps (array of {relativeSec, label}).\n\nTitle: ${title}\n\nTranscript:\n${transcriptText}`,
            },
          ],
        },
      ],
    }),
  });
  if (!response.ok) {
    throw new Error(`Gemini HTTP ${response.status}`);
  }
  const json = await response.json();
  const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Empty Gemini summary response');
  return { provider: `gemini:${env.ai.geminiModel}`, ...JSON.parse(text) };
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
      lower: (plain.text || '').toLowerCase(),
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

export async function generateTranscriptSummary({ title, segments }) {
  const transcriptText = buildPromptText(title, segments);
  if (!segments.length) {
    return deterministicExtractiveSummary(title, segments);
  }

  try {
    const openai = await summarizeWithOpenAI(title, transcriptText);
    if (openai) return openai;
  } catch (err) {
    logger.warn({ err }, 'OpenAI summary failed, trying next provider');
  }

  try {
    const gemini = await summarizeWithGemini(title, transcriptText);
    if (gemini) return gemini;
  } catch (err) {
    logger.warn({ err }, 'Gemini summary failed, falling back to local extractive summary');
  }

  return deterministicExtractiveSummary(title, segments);
}

export async function answerTranscriptQuestion({ title, segments, question }) {
  const transcriptText = buildPromptText(title, segments);
  if (!segments.length) {
    return {
      answer: 'This meeting does not have transcript segments yet.',
      citations: [],
      provider: 'extractive-local',
    };
  }

  if (env.ai.openaiApiKey) {
    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.ai.openaiApiKey}`,
        },
        body: JSON.stringify({
          model: env.ai.openaiModel,
          temperature: 0.2,
          messages: [
            {
              role: 'system',
              content: 'Answer questions strictly based on the provided meeting transcript. Quote timestamps if relevant.',
            },
            {
              role: 'user',
              content: `Meeting: ${title}\n\nTranscript:\n${transcriptText}\n\nQuestion: ${question}`,
            },
          ],
        }),
      });
      if (response.ok) {
        const json = await response.json();
        const answer = json.choices?.[0]?.message?.content;
        if (answer) return { answer, citations: [], provider: `openai:${env.ai.openaiModel}` };
      }
    } catch (err) {
      logger.warn({ err }, 'OpenAI transcript Q&A failed, falling back');
    }
  }

  if (env.ai.geminiApiKey) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        env.ai.geminiModel
      )}:generateContent?key=${encodeURIComponent(env.ai.geminiApiKey)}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `Answer strictly based on this meeting transcript:\n\n${transcriptText}\n\nQuestion: ${question}`,
                },
              ],
            },
          ],
        }),
      });
      if (response.ok) {
        const json = await response.json();
        const answer = json.candidates?.[0]?.content?.parts?.[0]?.text;
        if (answer) return { answer, citations: [], provider: `gemini:${env.ai.geminiModel}` };
      }
    } catch (err) {
      logger.warn({ err }, 'Gemini transcript Q&A failed, falling back');
    }
  }

  // Deterministic keyword relevance matching fallback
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
