import React, { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { RoomEvent, Track } from 'livekit-client';
import { AlertCircle, Mic, Volume2 } from 'lucide-react';
import { toast } from 'sonner';
import { updateMediaPrefs } from '@/store/mediaPrefsSlice';
import {
  applyLocalAudioSettings,
  createMicLevelMonitor,
  enumerateMediaDevices,
  getMediaCapabilities,
  playSpeakerTestTone,
} from '@/services/mediaEngine';
import {
  classifyMediaError,
  getBrowserMediaCapabilities,
  subscribeDeviceChanges,
} from '@/services/deviceDiagnosticsService';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/surfaces';
import { Switch } from '@/components/ui/switch';

export function AudioSettingsPopover({ room, audioError = null }) {
  const dispatch = useDispatch();
  const prefs = useSelector((s) => s.mediaPrefs);
  const [devices, setDevices] = useState({ microphones: [], speakers: [] });
  const [micLevel, setMicLevel] = useState(0);
  const [testingMic, setTestingMic] = useState(false);
  const [trackTick, setTrackTick] = useState(0);
  const caps = getMediaCapabilities();
  const browserCaps = getBrowserMediaCapabilities();

  const refreshAudioDevices = () => {
    enumerateMediaDevices()
      .then((d) => setDevices({ microphones: d.microphones, speakers: d.speakers }))
      .catch(() => {});
  };

  useEffect(() => {
    refreshAudioDevices();
    return subscribeDeviceChanges(refreshAudioDevices);
  }, []);

  useEffect(() => {
    if (!room) return undefined;
    const bump = () => setTrackTick((t) => t + 1);
    room.on(RoomEvent.LocalTrackPublished, bump);
    room.on(RoomEvent.LocalTrackUnpublished, bump);
    room.on(RoomEvent.TrackMuted, bump);
    room.on(RoomEvent.TrackUnmuted, bump);
    return () => {
      room.off(RoomEvent.LocalTrackPublished, bump);
      room.off(RoomEvent.LocalTrackUnpublished, bump);
      room.off(RoomEvent.TrackMuted, bump);
      room.off(RoomEvent.TrackUnmuted, bump);
    };
  }, [room]);

  const micPub = room?.localParticipant?.getTrackPublication(Track.Source.Microphone);
  const micMediaTrack = micPub?.audioTrack?.mediaStreamTrack;
  const micLive = Boolean(micMediaTrack && micMediaTrack.readyState === 'live' && !micPub?.isMuted);

  useEffect(() => {
    void trackTick;
    if (!micLive || !micMediaTrack) {
      setMicLevel(0);
      return undefined;
    }
    return createMicLevelMonitor(new MediaStream([micMediaTrack]), setMicLevel);
  }, [micLive, micMediaTrack, micMediaTrack?.id, prefs.preferredMicId, trackTick]);

  const updateAudio = async (patch) => {
    const next = { ...prefs, ...patch };
    dispatch(updateMediaPrefs(patch));
    try {
      await applyLocalAudioSettings(room, next, {
        ...(patch.preferredMicId !== undefined ? { deviceIdOverride: patch.preferredMicId } : {}),
      });
      refreshAudioDevices();
    } catch (err) {
      const classified = classifyMediaError(err, 'audio');
      toast.error(`${classified.message} ${classified.suggestion}`);
    }
  };

  const handleTestMic = async () => {
    if (!micLive || !micMediaTrack) {
      toast.info('Unmute your microphone to record a local 2.5-second loopback test');
      return;
    }
    try {
      setTestingMic(true);
      const recorder = new MediaRecorder(new MediaStream([micMediaTrack]));
      const chunks = [];
      recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
      recorder.start();
      setTimeout(() => {
        if (recorder.state !== 'inactive') recorder.stop();
      }, 2500);
      recorder.onstop = async () => {
        const objectUrl = URL.createObjectURL(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }));
        const audio = new Audio(objectUrl);
        audio.onended = () => URL.revokeObjectURL(objectUrl);
        audio.onerror = () => URL.revokeObjectURL(objectUrl);
        if (prefs.preferredSpeakerId && typeof audio.setSinkId === 'function') {
          await audio.setSinkId(prefs.preferredSpeakerId).catch(() => {});
        }
        await audio.play().catch((err) => {
          toast.error(classifyMediaError(err, 'playback').message);
        });
        setTestingMic(false);
      };
    } catch (err) {
      setTestingMic(false);
      toast.error(classifyMediaError(err, 'audio').message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold">Audio settings</h3>
          {room && (
            <Badge variant={micLive ? 'success' : 'default'}>
              {micLive ? 'Live' : 'Muted'}
            </Badge>
          )}
        </div>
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

      {audioError && (
        <div className="flex items-start gap-2 rounded-lg border border-[var(--danger)]/30 bg-[var(--danger-soft)] p-2.5 text-xs text-[var(--danger)]">
          <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <div>
            <div className="font-medium">{audioError.message}</div>
            {audioError.suggestion && <div className="text-[11px] opacity-90">{audioError.suggestion}</div>}
          </div>
        </div>
      )}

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

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span>Background noise removal</span>
            {prefs.originalSound && (
              <span className="text-[10px] text-[var(--text-muted)]">Off in original sound</span>
            )}
          </div>
          <div className="grid grid-cols-3 gap-1">
            {[
              ['off', 'Off'],
              ['standard', 'Standard'],
              ['strong', 'Strong'],
            ].map(([lvl, lbl]) => {
              const currentLvl =
                prefs.originalSound
                  ? 'off'
                  : prefs.noiseSuppressionLevel || (prefs.noiseSuppression === false ? 'off' : 'standard');
              const active = currentLvl === lvl;
              return (
                <button
                  key={lvl}
                  type="button"
                  disabled={prefs.originalSound}
                  onClick={() =>
                    updateAudio({
                      noiseSuppressionLevel: lvl,
                      noiseSuppression: lvl !== 'off',
                    })
                  }
                  className={`rounded-lg border py-1 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-45 ${
                    active
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                      : 'border-[var(--border-subtle)] hover:bg-[var(--bg-surface-subtle)]'
                  }`}
                >
                  {lbl}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-between">
          <span>Echo cancellation</span>
          <Switch
            disabled={prefs.originalSound || !browserCaps.supportedConstraints.echoCancellation}
            checked={!prefs.originalSound && browserCaps.supportedConstraints.echoCancellation && prefs.echoCancellation}
            onCheckedChange={(v) => updateAudio({ echoCancellation: v })}
          />
        </div>

        <div className="flex items-center justify-between">
          <span>Auto gain control</span>
          <Switch
            disabled={prefs.originalSound || !browserCaps.supportedConstraints.autoGainControl}
            checked={!prefs.originalSound && browserCaps.supportedConstraints.autoGainControl && prefs.autoGainControl}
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
