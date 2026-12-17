import React, { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { ConnectionQuality, RoomEvent, Track } from 'livekit-client';
import {
  Activity,
  AlertTriangle,
  Camera,
  Mic,
  MicOff,
  RefreshCw,
  Video,
  VideoOff,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  createMicLevelMonitor,
  enumerateMediaDevices,
  readVideoDiagnostics,
} from '@/services/mediaEngine';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/surfaces';

function formatQualityLabel(quality) {
  switch (quality) {
    case ConnectionQuality.Excellent:
      return { label: 'Excellent', variant: 'success' };
    case ConnectionQuality.Good:
      return { label: 'Good', variant: 'accent' };
    case ConnectionQuality.Poor:
      return { label: 'Poor', variant: 'warning' };
    case ConnectionQuality.Lost:
      return { label: 'Lost', variant: 'danger' };
    default:
      return { label: 'Unknown', variant: 'default' };
  }
}

export function DiagnosticsPanel({
  room = null,
  socketConnected = null,
  compact = false,
}) {
  const prefs = useSelector((s) => s.mediaPrefs);
  const self = useSelector((s) => s.meeting.self);

  const [devices, setDevices] = useState({ microphones: [], cameras: [], speakers: [] });
  const [videoStats, setVideoStats] = useState(null);
  const [audioLevel, setAudioLevel] = useState(0);
  const [lkState, setLkState] = useState(room?.state || 'disconnected');
  const [lkQuality, setLkQuality] = useState(
    room?.localParticipant?.connectionQuality ?? ConnectionQuality.Unknown
  );
  const [online, setOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [testingPreview, setTestingPreview] = useState(false);
  const [testError, setTestError] = useState('');

  const previewVideoRef = useRef(null);
  const localTestStreamRef = useRef(null);

  const refreshDevices = () => {
    enumerateMediaDevices().then(setDevices).catch(() => {});
  };

  useEffect(() => {
    refreshDevices();
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshDevices);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      navigator.mediaDevices?.removeEventListener?.('devicechange', refreshDevices);
    };
  }, []);

  // LiveKit connection quality & state listeners when inside a room
  useEffect(() => {
    if (!room) {
      setLkState('disconnected');
      setLkQuality(ConnectionQuality.Unknown);
      return undefined;
    }

    setLkState(room.state);
    setLkQuality(room.localParticipant?.connectionQuality ?? ConnectionQuality.Unknown);

    const onStateChanged = (state) => setLkState(state);
    const onQualityChanged = (quality, participant) => {
      if (participant?.isLocal) setLkQuality(quality);
    };

    room.on(RoomEvent.ConnectionStateChanged, onStateChanged);
    room.on(RoomEvent.ConnectionQualityChanged, onQualityChanged);

    let active = true;
    const poll = () => {
      setLkState(room.state);
      readVideoDiagnostics(room)
        .then((s) => {
          if (active && s) setVideoStats(s);
        })
        .catch(() => {});
    };
    poll();
    const id = setInterval(poll, 2000);

    return () => {
      active = false;
      clearInterval(id);
      room.off(RoomEvent.ConnectionStateChanged, onStateChanged);
      room.off(RoomEvent.ConnectionQualityChanged, onQualityChanged);
    };
  }, [room]);

  // Monitor live audio input level from already-active LiveKit mic track (never activates muted mic)
  useEffect(() => {
    if (!room?.localParticipant) return undefined;
    const micPub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
    const mediaTrack = micPub?.audioTrack?.mediaStreamTrack;
    const isMuted = self?.isMuted ?? micPub?.isMuted ?? prefs.micMuted;
    if (!mediaTrack || mediaTrack.readyState !== 'live' || isMuted) {
      setAudioLevel(0);
      return undefined;
    }
    const stream = new MediaStream([mediaTrack]);
    return createMicLevelMonitor(stream, setAudioLevel);
  }, [room, self?.isMuted, prefs.micMuted, lkState]);

  // Attach live in-room camera preview if active and not in standalone test mode
  useEffect(() => {
    if (!room?.localParticipant || testingPreview) return undefined;
    const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
    const videoTrack = camPub?.videoTrack;
    const el = previewVideoRef.current;
    const isCamOff = self?.isCameraOff ?? camPub?.isMuted ?? prefs.camOff;
    if (!el || !videoTrack || isCamOff) return undefined;

    videoTrack.attach(el);
    return () => {
      videoTrack.detach(el);
    };
  }, [room, testingPreview, self?.isCameraOff, prefs.camOff, lkState]);

  // Standalone user-initiated hardware check (for Personal Settings when not in a meeting)
  useEffect(() => {
    if (!testingPreview || room) return undefined;
    let active = true;
    let stopMonitor = () => {};

    const startTest = async () => {
      setTestError('');
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: prefs.preferredMicId ? { deviceId: { exact: prefs.preferredMicId } } : true,
          video: prefs.preferredCamId
            ? { deviceId: { exact: prefs.preferredCamId }, width: 640, height: 360 }
            : { width: 640, height: 360 },
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        localTestStreamRef.current = stream;
        if (previewVideoRef.current) {
          previewVideoRef.current.srcObject = stream;
        }
        stopMonitor = createMicLevelMonitor(stream, setAudioLevel);
        refreshDevices();
      } catch (err) {
        if (active) {
          setTestError(err?.message || 'Unable to access camera or microphone');
          setTestingPreview(false);
        }
      }
    };

    startTest();
    return () => {
      active = false;
      stopMonitor();
      setAudioLevel(0);
      if (localTestStreamRef.current) {
        localTestStreamRef.current.getTracks().forEach((t) => t.stop());
        localTestStreamRef.current = null;
      }
      if (previewVideoRef.current) {
        previewVideoRef.current.srcObject = null;
      }
    };
  }, [testingPreview, room, prefs.preferredMicId, prefs.preferredCamId]);

  const activeMicLabel =
    room?.localParticipant?.getTrackPublication(Track.Source.Microphone)?.audioTrack?.mediaStreamTrack
      ?.label ||
    devices.microphones.find((d) => d.deviceId === prefs.preferredMicId)?.label ||
    devices.microphones[0]?.label ||
    'Default microphone';

  const activeCamLabel =
    room?.localParticipant?.getTrackPublication(Track.Source.Camera)?.videoTrack?.mediaStreamTrack
      ?.label ||
    devices.cameras.find((d) => d.deviceId === prefs.preferredCamId)?.label ||
    devices.cameras[0]?.label ||
    'Default camera';

  const qualityInfo = formatQualityLabel(lkQuality);
  const netInfo = typeof navigator !== 'undefined' ? navigator.connection : null;
  const inRoomMicActive =
    Boolean(room?.localParticipant) && !(self?.isMuted ?? prefs.micMuted);
  const inRoomCamActive =
    Boolean(room?.localParticipant) &&
    !(self?.isCameraOff ?? prefs.camOff) &&
    Boolean(room?.localParticipant?.getTrackPublication(Track.Source.Camera)?.videoTrack);

  return (
    <div className={compact ? 'space-y-3 text-xs' : 'space-y-4 text-sm'}>
      {/* Connection & Network Quality */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium flex items-center gap-1.5 text-xs">
            <Activity className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
            Connection diagnostics
          </span>
          <div className="flex items-center gap-1.5">
            {!online ? (
              <Badge variant="danger">
                <WifiOff className="h-3 w-3" />
                Offline
              </Badge>
            ) : (
              <Badge variant={qualityInfo.variant}>
                <Wifi className="h-3 w-3" />
                {room ? `Network: ${qualityInfo.label}` : 'Online'}
              </Badge>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          {socketConnected !== null && (
            <div className="rounded-lg bg-[var(--bg-surface-subtle)] px-2.5 py-2">
              <div className="text-[11px] text-[var(--text-muted)]">Signaling</div>
              <div className="font-medium">
                {socketConnected ? 'Connected' : 'Reconnecting...'}
              </div>
            </div>
          )}
          {room && (
            <div className="rounded-lg bg-[var(--bg-surface-subtle)] px-2.5 py-2">
              <div className="text-[11px] text-[var(--text-muted)]">Media engine</div>
              <div className="font-medium capitalize">{String(lkState)}</div>
            </div>
          )}
          {netInfo?.effectiveType && (
            <div className="rounded-lg bg-[var(--bg-surface-subtle)] px-2.5 py-2">
              <div className="text-[11px] text-[var(--text-muted)]">Browser link</div>
              <div className="font-medium uppercase">
                {netInfo.effectiveType}
                {netInfo.downlink ? ` · ${netInfo.downlink} Mbps` : ''}
              </div>
            </div>
          )}
          {videoStats && (
            <div className="rounded-lg bg-[var(--bg-surface-subtle)] px-2.5 py-2">
              <div className="text-[11px] text-[var(--text-muted)]">Publishing</div>
              <div className="font-medium font-mono text-[11px]">
                {videoStats.width || 0}×{videoStats.height || 0} @ {videoStats.fps}fps
              </div>
            </div>
          )}
        </div>

        {videoStats && (
          <div className="text-[11px] font-mono text-[var(--text-secondary)] pt-0.5">
            Bitrate: {videoStats.bitrateKbps} kbps · RTT: {videoStats.rttMs ?? '—'} ms · Loss:{' '}
            {videoStats.packetLossPct}% · Codec: {videoStats.codec}
          </div>
        )}

        {videoStats?.qualityLimitationReason &&
          videoStats.qualityLimitationReason !== 'none' && (
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--warning)]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              Limited by {videoStats.qualityLimitationReason}
            </div>
          )}
      </div>

      {/* Selected Devices & Live Input Level */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-xs">Active devices</span>
          {!room && (
            <Button
              size="sm"
              variant={testingPreview ? 'destructive' : 'secondary'}
              className="h-7 text-xs"
              onClick={() => setTestingPreview((v) => !v)}
            >
              {testingPreview ? 'Stop test' : 'Test mic & camera'}
            </Button>
          )}
          {room && (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Refresh devices"
              onClick={refreshDevices}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>

        {testError && (
          <div className="rounded-lg bg-[var(--danger-soft)] px-2.5 py-1.5 text-xs text-[var(--danger)]">
            {testError}
          </div>
        )}

        <div className="space-y-2 text-xs">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5 truncate">
                {inRoomMicActive || testingPreview ? (
                  <Mic className="h-3.5 w-3.5 text-[var(--accent-primary)] shrink-0" />
                ) : (
                  <MicOff className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                )}
                <span className="truncate">{activeMicLabel}</span>
              </span>
              <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                {room && !inRoomMicActive ? 'Muted' : `${audioLevel}%`}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface-subtle)]">
              <div
                className="h-full bg-[var(--success)] transition-all duration-100"
                style={{ width: `${audioLevel}%` }}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5 truncate">
                {inRoomCamActive || testingPreview ? (
                  <Camera className="h-3.5 w-3.5 text-[var(--accent-primary)] shrink-0" />
                ) : (
                  <VideoOff className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                )}
                <span className="truncate">{activeCamLabel}</span>
              </span>
              <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                {inRoomCamActive || testingPreview ? 'Active' : 'Off'}
              </span>
            </div>

            {(inRoomCamActive || testingPreview) ? (
              <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-[var(--bg-tile)]">
                <video
                  ref={previewVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className={`h-full w-full object-cover ${prefs.mirrorVideo ? '-scale-x-100' : ''}`}
                />
              </div>
            ) : (
              !compact && (
                <div className="flex items-center gap-2 rounded-lg bg-[var(--bg-surface-subtle)] px-3 py-2 text-[11px] text-[var(--text-muted)]">
                  <Video className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {room
                      ? 'Turn on your camera to inspect live preview and outbound video bitrate.'
                      : 'Click "Test mic & camera" to check your microphone level and camera preview.'}
                  </span>
                </div>
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
