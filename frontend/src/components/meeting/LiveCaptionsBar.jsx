import React, { useEffect, useRef } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { AnimatePresence, motion } from 'framer-motion';
import { Captions } from 'lucide-react';
import { getMeetingSocket } from '@/services/socket';
import { pushCaptionSegment } from '@/store/meetingSlice';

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

export function LiveCaptionsBar({ meetingCode, enabled, language, self, isMicMuted }) {
  const dispatch = useDispatch();
  const captions = useSelector((s) => s.meeting.liveCaptions);
  const recognitionRef = useRef(null);
  const interimIdRef = useRef(`cap-${Date.now()}`);

  useEffect(() => {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!enabled || isMicMuted || !SpeechRec) {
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
    const rec = new SpeechRec();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = language || 'en-US';

    rec.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const text = result[0]?.transcript?.trim();
        if (!text) continue;

        const isFinal = result.isFinal;
        const id = interimIdRef.current;

        const segment = {
          id,
          speakerIdentity: self?.participantIdentity || 'local',
          speakerName: self?.displayName || 'You',
          text,
          language,
          timestampMs: Date.now(),
          relativeSec: 0,
          isFinal,
        };

        dispatch(pushCaptionSegment(segment));
        getMeetingSocket()?.emit('caption:segment', {
          meetingCode,
          id,
          text,
          language,
          isFinal,
          saveToTranscript: true,
        });

        if (isFinal) {
          interimIdRef.current = `cap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        }
      }
    };

    rec.onend = () => {
      if (!stopped && enabled && !isMicMuted) {
        try {
          rec.start();
        } catch {
          // ignore rapid restart
        }
      }
    };

    try {
      rec.start();
      recognitionRef.current = rec;
    } catch {
      // ignore already started error
    }

    return () => {
      stopped = true;
      try {
        rec.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    };
  }, [enabled, isMicMuted, language, meetingCode, self, dispatch]);

  if (!enabled && captions.length === 0) return null;
  if (!enabled) return null;

  const speechSupported = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 12 }}
        className="pointer-events-none mx-auto mb-2 w-full max-w-3xl px-4"
        aria-live="polite"
      >
        <div className="rounded-2xl border border-white/15 bg-black/78 px-4 py-2.5 text-white shadow-lg backdrop-blur-md">
          {captions.length === 0 ? (
            <div className="flex items-center gap-2 text-xs text-white/75">
              <Captions className="h-4 w-4 text-sky-400 shrink-0" />
              <span>
                {speechSupported
                  ? 'Live captions active. Start speaking to generate captions and transcript.'
                  : 'Browser speech recognition unavailable here — captions spoken by other participants will appear here.'}
              </span>
            </div>
          ) : (
            <div className="space-y-1">
              {captions.slice(-2).map((cap) => (
                <div key={cap.id} className="text-sm leading-snug">
                  <span className="font-semibold text-sky-300 mr-2">{cap.speakerName}:</span>
                  <span className={cap.isFinal ? 'text-white' : 'text-white/75'}>
                    {cap.text}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
