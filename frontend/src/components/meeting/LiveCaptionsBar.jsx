import React, { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, Captions, SlidersHorizontal, X } from 'lucide-react';
import { getMeetingSocket } from '@/services/socket';
import { pushCaptionSegment } from '@/store/meetingSlice';
import { updateMediaPrefs } from '@/store/mediaPrefsSlice';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/overlays';

export const CAPTION_LANGUAGES = [
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'es-ES', label: 'Spanish' },
  { code: 'fr-FR', label: 'French' },
  { code: 'de-DE', label: 'German' },
  { code: 'hi-IN', label: 'Hindi' },
  { code: 'ja-JP', label: 'Japanese' },
  { code: 'pt-BR', label: 'Portuguese' },
];

const FONT_CLASSES = {
  sm: 'text-xs',
  md: 'text-sm',
  lg: 'text-base',
};

const CONTRAST_CLASSES = {
  dark: 'border-white/15 bg-black/78 text-white',
  high: 'border-white/30 bg-black/95 text-white',
  light: 'border-slate-300 bg-white/95 text-slate-900',
};

export function LiveCaptionsBar({ meetingCode, enabled, language, self, isMicMuted }) {
  const dispatch = useDispatch();
  const captions = useSelector((s) => s.meeting.liveCaptions);
  const prefs = useSelector((s) => s.mediaPrefs);
  const recognitionRef = useRef(null);
  const interimIdRef = useRef(`cap-${Date.now()}`);
  const lastInterimEmitRef = useRef(0);
  const retryTimerRef = useRef(null);
  const retryCountRef = useRef(0);

  const [captionStatus, setCaptionStatus] = useState('idle'); // idle | listening | muted | unsupported | error
  const [captionError, setCaptionError] = useState('');

  useEffect(() => {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!enabled) {
      setCaptionStatus('idle');
      setCaptionError('');
      return undefined;
    }
    if (!SpeechRec) {
      setCaptionStatus('unsupported');
      setCaptionError('');
      return undefined;
    }
    if (isMicMuted) {
      setCaptionStatus('muted');
      setCaptionError('');
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
        recognitionRef.current = null;
      }
      return undefined;
    }

    let stopped = false;
    retryCountRef.current = 0;

    const startRecognition = () => {
      if (stopped) return;
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = language || 'en-US';

      rec.onstart = () => {
        if (stopped) return;
        retryCountRef.current = 0;
        setCaptionStatus('listening');
        setCaptionError('');
      };

      rec.onresult = (event) => {
        if (stopped) return;
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result[0]?.transcript?.trim();
          if (!text) continue;

          const isFinal = Boolean(result.isFinal);
          const id = interimIdRef.current;
          const nowMs = Date.now();

          const segment = {
            id,
            speakerIdentity: self?.participantIdentity || 'local',
            speakerName: self?.displayName || 'You',
            text,
            language: language || 'en-US',
            timestampMs: nowMs,
            relativeSec: 0,
            isFinal,
          };

          dispatch(pushCaptionSegment(segment));

          // Always broadcast final segments immediately; throttle interim broadcasts to 250ms
          if (isFinal || nowMs - lastInterimEmitRef.current >= 250) {
            lastInterimEmitRef.current = nowMs;
            getMeetingSocket()?.emit('caption:segment', {
              meetingCode,
              id,
              text,
              language: language || 'en-US',
              timestampMs: nowMs,
              isFinal,
              saveToTranscript: true,
            });
          }

          if (isFinal) {
            interimIdRef.current = `cap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          }
        }
      };

      rec.onerror = (event) => {
        if (stopped) return;
        const errCode = event?.error || 'unknown';
        if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
          stopped = true;
          setCaptionStatus('error');
          setCaptionError('Microphone or speech recognition permission denied in browser.');
          return;
        }
        if (errCode === 'no-speech' || errCode === 'aborted') {
          return;
        }
        setCaptionStatus('error');
        setCaptionError(
          errCode === 'network'
            ? 'Speech recognition service temporarily unreachable. Retrying...'
            : `Caption engine error (${errCode}). Retrying...`
        );
      };

      rec.onend = () => {
        if (stopped || !enabled || isMicMuted) return;
        if (retryCountRef.current >= 5) {
          setCaptionStatus('error');
          setCaptionError('Live speech recognition stopped after repeated errors. Toggle captions to retry.');
          return;
        }
        const delayMs = Math.min(8000, 500 * 2 ** retryCountRef.current);
        retryCountRef.current += 1;
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = setTimeout(() => {
          if (!stopped && enabled && !isMicMuted) {
            startRecognition();
          }
        }, delayMs);
      };

      try {
        rec.start();
        recognitionRef.current = rec;
      } catch {
        // ignore rapid restart
      }
    };

    startRecognition();

    return () => {
      stopped = true;
      clearTimeout(retryTimerRef.current);
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
        recognitionRef.current = null;
      }
    };
  }, [enabled, isMicMuted, language, meetingCode, self?.participantIdentity, self?.displayName, dispatch]);

  if (!enabled) return null;

  const fontSizeClass = FONT_CLASSES[prefs.captionFontSize] || FONT_CLASSES.md;
  const contrastClass = CONTRAST_CLASSES[prefs.captionContrast] || CONTRAST_CLASSES.dark;
  const isLight = prefs.captionContrast === 'light';
  const positionClass =
    prefs.captionPosition === 'top'
      ? 'order-first mt-2 mb-1'
      : 'mb-2';

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 12 }}
        className={`mx-auto w-full max-w-3xl px-4 ${positionClass}`}
        aria-live="polite"
      >
        <div className={`pointer-events-auto rounded-2xl border px-4 py-2.5 shadow-lg backdrop-blur-md ${contrastClass}`}>
          <div className="mb-1 flex items-center justify-between gap-2 text-[11px] opacity-80">
            <div className="flex items-center gap-1.5">
              {captionStatus === 'error' ? (
                <AlertCircle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
              ) : (
                <Captions className="h-3.5 w-3.5 text-sky-400 shrink-0" />
              )}
              <span>
                {captionStatus === 'error'
                  ? captionError
                  : captionStatus === 'unsupported'
                    ? 'Browser speech recognition unavailable here — remote participant captions will still appear.'
                    : captionStatus === 'muted'
                      ? 'Mic muted — showing captions from other speakers'
                      : `Live captions (${language || 'en-US'})`}
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    title="Caption appearance & language"
                    className="rounded p-1 hover:bg-white/15 cursor-pointer"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-64 p-3 space-y-3 text-xs">
                  <div className="font-semibold text-[var(--text-primary)]">Caption Settings</div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-[var(--text-secondary)]">Spoken language</label>
                    <select
                      value={prefs.captionLanguage || 'en-US'}
                      onChange={(e) => dispatch(updateMediaPrefs({ captionLanguage: e.target.value }))}
                      className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
                    >
                      {CAPTION_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-[var(--text-secondary)]">Text size</label>
                    <div className="grid grid-cols-3 gap-1">
                      {[
                        ['sm', 'Small'],
                        ['md', 'Medium'],
                        ['lg', 'Large'],
                      ].map(([id, lbl]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => dispatch(updateMediaPrefs({ captionFontSize: id }))}
                          className={`rounded-md border py-1 text-[11px] cursor-pointer ${
                            (prefs.captionFontSize || 'md') === id
                              ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] font-semibold'
                              : 'border-[var(--border-subtle)]'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-[var(--text-secondary)]">Contrast</label>
                    <div className="grid grid-cols-3 gap-1">
                      {[
                        ['dark', 'Dark'],
                        ['high', 'High'],
                        ['light', 'Light'],
                      ].map(([id, lbl]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => dispatch(updateMediaPrefs({ captionContrast: id }))}
                          className={`rounded-md border py-1 text-[11px] cursor-pointer ${
                            (prefs.captionContrast || 'dark') === id
                              ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] font-semibold'
                              : 'border-[var(--border-subtle)]'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-[var(--text-secondary)]">Position</label>
                    <div className="grid grid-cols-2 gap-1">
                      {[
                        ['bottom', 'Bottom'],
                        ['top', 'Top'],
                      ].map(([id, lbl]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => dispatch(updateMediaPrefs({ captionPosition: id }))}
                          className={`rounded-md border py-1 text-[11px] cursor-pointer ${
                            (prefs.captionPosition || 'bottom') === id
                              ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] font-semibold'
                              : 'border-[var(--border-subtle)]'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                </PopoverContent>
              </Popover>
              <button
                type="button"
                title="Turn off captions"
                onClick={() => dispatch(updateMediaPrefs({ captionsEnabled: false }))}
                className="rounded p-1 hover:bg-white/15 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {captions.length > 0 && (
            <div className="space-y-1">
              {captions.slice(-2).map((cap) => (
                <div key={cap.id} className={`${fontSizeClass} leading-snug`}>
                  <span className={`font-semibold mr-2 ${isLight ? 'text-blue-700' : 'text-sky-300'}`}>
                    {cap.speakerName}:
                  </span>
                  <span className={cap.isFinal ? '' : 'opacity-75'}>{cap.text}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
