import React, { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Track } from 'livekit-client';
import { Mic, Volume2 } from 'lucide-react';
import { toast } from 'sonner';
import { updateMediaPrefs } from '@/store/mediaPrefsSlice';
import {
  applyLocalAudioSettings,
  createMicLevelMonitor,
  enumerateMediaDevices,
  getMediaCapabilities,
  playSpeakerTestTone,
} from '@/services/mediaEngine';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';

export function AudioSettingsPopover({ room }) {
  const dispatch = useDispatch();
  const prefs = useSelector((s) => s.mediaPrefs);
  const [devices, setDevices] = useState({ microphones: [], speakers: [] });
  const [micLevel, setMicLevel] = useState(0);
  const [testingMic, setTestingMic] = useState(false);
  const caps = getMediaCapabilities();

  useEffect(() => {
    enumerateMediaDevices()
      .then((d) => setDevices({ microphones: d.microphones, speakers: d.speakers }))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const pub = room?.localParticipant?.getTrackPublication(Track.Source.Microphone);
    const mediaTrack = pub?.audioTrack?.mediaStreamTrack;
    if (!mediaTrack || pub?.isMuted) {
      setMicLevel(0);
      return undefined;
    }
    return createMicLevelMonitor(new MediaStream([mediaTrack]), setMicLevel);
  }, [room, prefs.micMuted, prefs.preferredMicId]);

  const updateAudio = async (patch) => {
    const next = { ...prefs, ...patch };
    dispatch(updateMediaPrefs(patch));
    try {
      await applyLocalAudioSettings(room, next);
    } catch (err) {
      toast.error(err?.message || 'Failed to update audio setting');
    }
  };

  const handleTestMic = async () => {
    const pub = room?.localParticipant?.getTrackPublication(Track.Source.Microphone);
    const mediaTrack = pub?.audioTrack?.mediaStreamTrack;
    if (!mediaTrack || pub?.isMuted) {
      toast.info('Unmute your microphone to record a test clip');
      return;
    }
    setTestingMic(true);
    const recorder = new MediaRecorder(new MediaStream([mediaTrack]));
    const chunks = [];
    recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
    recorder.start();
    setTimeout(() => recorder.stop(), 2500);
    recorder.onstop = async () => {
      const audio = new Audio(URL.createObjectURL(new Blob(chunks)));
      if (prefs.preferredSpeakerId && typeof audio.setSinkId === 'function') {
        await audio.setSinkId(prefs.preferredSpeakerId).catch(() => {});
      }
      await audio.play().catch(() => {});
      setTestingMic(false);
    };
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Audio settings</h3>
        <div className="flex items-center gap-1.5">
          <Mic className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
          <div className="h-1.5 w-14 overflow-hidden rounded-full bg-[var(--bg-surface-subtle)]">
            <div
              className="h-full bg-[var(--success)] transition-all duration-75"
              style={{ width: `${micLevel}%` }}
            />
          </div>
        </div>
      </div>

      <div className="space-y-2.5">
        <div className="space-y-1">
          <label className="text-xs font-medium text-[var(--text-secondary)]">Microphone</label>
          <select
            value={prefs.preferredMicId}
            onChange={(e) => updateAudio({ preferredMicId: e.target.value })}
            className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs"
          >
            <option value="">Default microphone</option>
            {devices.microphones.map((d, i) => (
              <option key={d.deviceId || i} value={d.deviceId}>
                {d.label || `Microphone ${i + 1}`}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label className="text-xs font-medium text-[var(--text-secondary)]">Speakers</label>
          {caps.speakerSelectionSupported ? (
            <select
              value={prefs.preferredSpeakerId}
              onChange={(e) => updateAudio({ preferredSpeakerId: e.target.value })}
              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs"
            >
              <option value="">System default</option>
              {devices.speakers.map((d, i) => (
                <option key={d.deviceId || i} value={d.deviceId}>
                  {d.label || `Speaker ${i + 1}`}
                </option>
              ))}
            </select>
          ) : (
            <div className="rounded-lg bg-[var(--bg-surface-subtle)] px-2.5 py-2 text-xs text-[var(--text-muted)]">
              Output selection managed by browser/OS
            </div>
          )}
        </div>
      </div>

      <div className="flex gap-2">
        <Button size="sm" variant="secondary" className="flex-1" onClick={handleTestMic} loading={testingMic}>
          <Mic className="h-3.5 w-3.5" />
          {testingMic ? 'Recording...' : 'Test mic'}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          className="flex-1"
          onClick={() => playSpeakerTestTone(prefs.preferredSpeakerId)}
        >
          <Volume2 className="h-3.5 w-3.5" />
          Test speaker
        </Button>
      </div>

      <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-3 text-xs">
        <div className="flex items-center justify-between">
          <div>
            <div className="font-medium">Original sound mode</div>
            <div className="text-[var(--text-muted)]">Disables browser DSP filters</div>
          </div>
          <Switch
            checked={prefs.originalSound}
            onCheckedChange={(v) => updateAudio({ originalSound: v })}
          />
        </div>

        <div className="flex items-center justify-between">
          <span>Noise suppression</span>
          <Switch
            disabled={prefs.originalSound}
            checked={!prefs.originalSound && prefs.noiseSuppression}
            onCheckedChange={(v) => updateAudio({ noiseSuppression: v })}
          />
        </div>

        <div className="flex items-center justify-between">
          <span>Echo cancellation</span>
          <Switch
            disabled={prefs.originalSound}
            checked={!prefs.originalSound && prefs.echoCancellation}
            onCheckedChange={(v) => updateAudio({ echoCancellation: v })}
          />
        </div>

        <div className="flex items-center justify-between">
          <span>Auto gain control</span>
          <Switch
            disabled={prefs.originalSound}
            checked={!prefs.originalSound && prefs.autoGainControl}
            onCheckedChange={(v) => updateAudio({ autoGainControl: v })}
          />
        </div>

        <div className="flex items-center justify-between">
          <div>
            <div className="font-medium">Push-to-talk (Spacebar)</div>
            <div className="text-[var(--text-muted)]">Hold Space while muted to speak</div>
          </div>
          <Switch
            checked={prefs.pushToTalk}
            onCheckedChange={(v) => dispatch(updateMediaPrefs({ pushToTalk: v }))}
          />
        </div>
      </div>
    </div>
  );
}
