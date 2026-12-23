import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { ConnectionQuality, RoomEvent, Track } from 'livekit-client';
import {
  Activity,
  AlertTriangle,
  Camera,
  CheckCircle2,
  Mic,
  MicOff,
  RefreshCw,
  Video,
  VideoOff,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import {
  createMicLevelMonitor,
  readVideoDiagnostics,
} from '@/services/mediaEngine';
import {
  classifyMediaError,
  collectUnifiedMediaDiagnostics,
  subscribeDeviceChanges,
} from '@/services/deviceDiagnosticsService';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/surfaces';

function formatQualityLabel(quality) {
  switch (quality) {
    case ConnectionQuality.Excellent:
      return { label: 'Excellent', variant: 'success' };
    case ConnectionQuality.Good:
      return { label: 'Good', variant: 'accent' };
    case ConnectionQuality.Poor:
      return { label: 'Unstable / Poor', variant: 'warning' };
    case ConnectionQuality.Lost:
      return { label: 'Reconnecting', variant: 'danger' };
    default:
      return { label: 'Unknown', variant: 'default' };
  }
}

function StatusPill({ ok, labelOk, labelFail, neutral = false }) {
  if (neutral) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
        {labelFail}
      </span>
    );
  }
  return ok ? (
    <span className="inline-flex items-center gap-1 text-[11px] text-[var(--success)] font-medium">
      <CheckCircle2 className="h-3 w-3 shrink-0" />
      {labelOk}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-[11px] text-[var(--danger)] font-medium">
      <XCircle className="h-3 w-3 shrink-0" />
      {labelFail}
    </span>
  );
}

export function DiagnosticsPanel({
  room = null,
  socketConnected = null,
  mediaErrors = null,
  audioPlaybackBlocked = false,
  compact = false,
}) {
  const prefs = useSelector((s) => s.mediaPrefs);
  const self = useSelector((s) => s.meeting.self);

  const [snapshot, setSnapshot] = useState(null);
  const [videoStats, setVideoStats] = useState(null);
  const [remoteVideoFeeds, setRemoteVideoFeeds] = useState([]);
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
  const liveAudioLevelRef = useRef(0);

  useEffect(() => {
    liveAudioLevelRef.current = audioLevel;
  }, [audioLevel]);

  const refreshDiagnostics = useCallback(async () => {
    try {
      const diag = await collectUnifiedMediaDiagnostics({
        room,
        prefs,
        localAudioTrack: localTestStreamRef.current?.getAudioTracks?.()?.[0]
          ? { mediaStreamTrack: localTestStreamRef.current.getAudioTracks()[0] }
          : null,
        localVideoTrack: localTestStreamRef.current?.getVideoTracks?.()?.[0]
          ? { mediaStreamTrack: localTestStreamRef.current.getVideoTracks()[0] }
          : null,
        socketConnected: socketConnected ?? true,
        remoteAudioBlocked: audioPlaybackBlocked || (room ? room.canPlaybackAudio === false : false),
        audioError: mediaErrors?.audio || null,
        videoError: mediaErrors?.video || null,
        liveInputLevel: liveAudioLevelRef.current,
      });
      setSnapshot(diag);

      if (room?.remoteParticipants) {
        const feeds = [];
        room.remoteParticipants.forEach((rp) => {
          const camPub = rp.getTrackPublication(Track.Source.Camera);
          const msTrack = camPub?.videoTrack?.mediaStreamTrack;
          feeds.push({
            identity: rp.identity,
            name: rp.name || rp.identity,
            trackSid: camPub?.trackSid || '',
            subscribed: Boolean(camPub?.isSubscribed),
            enabled: camPub ? camPub.isEnabled !== false : false,
            muted: Boolean(camPub?.isMuted),
            streamState: camPub?.videoTrack?.streamState || 'unknown',
            readyState: msTrack?.readyState || 'none',
          });
        });
        setRemoteVideoFeeds(feeds);
      } else {
        setRemoteVideoFeeds([]);
      }
    } catch {
      // ignore transient enumeration failures
    }
  }, [room, prefs, socketConnected, audioPlaybackBlocked, mediaErrors]);

  useEffect(() => {
    refreshDiagnostics();
    const onOnline = () => {
      setOnline(true);
      refreshDiagnostics();
    };
    const onOffline = () => {
      setOnline(false);
      refreshDiagnostics();
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    const unsubDevices = subscribeDeviceChanges(refreshDiagnostics);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      unsubDevices();
    };
  }, [refreshDiagnostics]);

  useEffect(() => {
    if (!room) {
      setLkState('disconnected');
      setLkQuality(ConnectionQuality.Unknown);
      return undefined;
    }

    setLkState(room.state);
    setLkQuality(room.localParticipant?.connectionQuality ?? ConnectionQuality.Unknown);

    const onStateChanged = (state) => {
      setLkState(state);
      refreshDiagnostics();
    };
    const onQualityChanged = (quality, participant) => {
      if (participant?.isLocal) setLkQuality(quality);
    };

    room.on(RoomEvent.ConnectionStateChanged, onStateChanged);
    room.on(RoomEvent.ConnectionQualityChanged, onQualityChanged);
    room.on(RoomEvent.TrackSubscribed, refreshDiagnostics);
    room.on(RoomEvent.TrackUnsubscribed, refreshDiagnostics);
    room.on(RoomEvent.TrackStreamStateChanged, refreshDiagnostics);
    room.on(RoomEvent.LocalTrackPublished, refreshDiagnostics);
    room.on(RoomEvent.LocalTrackUnpublished, refreshDiagnostics);

    let active = true;
    const poll = () => {
      setLkState(room.state);
      readVideoDiagnostics(room)
        .then((s) => {
          if (active && s) setVideoStats(s);
        })
        .catch(() => {});
      refreshDiagnostics();
    };
    poll();
    const id = setInterval(poll, 2500);

    return () => {
      active = false;
      clearInterval(id);
      room.off(RoomEvent.ConnectionStateChanged, onStateChanged);
      room.off(RoomEvent.ConnectionQualityChanged, onQualityChanged);
      room.off(RoomEvent.TrackSubscribed, refreshDiagnostics);
      room.off(RoomEvent.TrackUnsubscribed, refreshDiagnostics);
      room.off(RoomEvent.TrackStreamStateChanged, refreshDiagnostics);
      room.off(RoomEvent.LocalTrackPublished, refreshDiagnostics);
      room.off(RoomEvent.LocalTrackUnpublished, refreshDiagnostics);
    };
  }, [room, refreshDiagnostics]);

  // Monitor live audio input level from active LiveKit mic track ONLY (never opens mic when muted)
  useEffect(() => {
    if (!room?.localParticipant) return undefined;
    const micPub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
    const mediaTrack = micPub?.audioTrack?.mediaStreamTrack;
    const isMuted = !micPub?.track || micPub.isMuted;
    if (!mediaTrack || mediaTrack.readyState !== 'live' || isMuted) {
      setAudioLevel(0);
      return undefined;
    }
    const stream = new MediaStream([mediaTrack]);
    return createMicLevelMonitor(stream, setAudioLevel);
  }, [room, self?.isMuted, prefs.micMuted, lkState, snapshot?.audio?.published]);

  // Attach live in-room camera preview if active and not in standalone test mode
  useEffect(() => {
    if (!room?.localParticipant || testingPreview) return undefined;
    const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
    const videoTrack = camPub?.videoTrack;
    const el = previewVideoRef.current;
    const isCamOff = !videoTrack || camPub?.isMuted || videoTrack.mediaStreamTrack?.readyState === 'ended';
    if (!el || !videoTrack || isCamOff) return undefined;

    videoTrack.attach(el);
    el.play?.().catch(() => {});
    return () => {
      videoTrack.detach(el);
    };
  }, [room, testingPreview, self?.isCameraOff, prefs.camOff, lkState, snapshot?.video?.published]);

  // Standalone user-initiated hardware check (for Personal Settings when not in a meeting)
  useEffect(() => {
    if (!testingPreview || room) return undefined;
    let active = true;
    let stopMonitor = () => {};

    const startTest = async () => {
      setTestError('');
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: prefs.preferredMicId ? { deviceId: prefs.preferredMicId } : true,
          video: prefs.preferredCamId
            ? { deviceId: prefs.preferredCamId, width: { ideal: 640 }, height: { ideal: 360 } }
            : { width: { ideal: 640 }, height: { ideal: 360 } },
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
        refreshDiagnostics();
      } catch (err) {
        if (active) {
          const classified = classifyMediaError(err, 'audio');
          setTestError(`${classified.message} ${classified.suggestion}`);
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
  }, [testingPreview, room, prefs.preferredMicId, prefs.preferredCamId, refreshDiagnostics]);

  const qualityInfo = formatQualityLabel(lkQuality);
  const netInfo = typeof navigator !== 'undefined' ? navigator.connection : null;
  const audioInfo = snapshot?.audio;
  const videoInfo = snapshot?.video;
  const inRoomMicActive = Boolean(room?.localParticipant && audioInfo?.published);
  const inRoomCamActive = Boolean(room?.localParticipant && videoInfo?.published);

  return (
    <div className={compact ? 'space-y-3 text-xs' : 'space-y-4 text-sm'}>
      {/* Actionable Issues */}
      {snapshot?.issues?.length > 0 && (
        <div className="space-y-2">
          {snapshot.issues.map((issue) => (
            <div
              key={`${issue.code}-${issue.kind}`}
              className="rounded-xl border border-[var(--danger)]/35 bg-[var(--danger-soft)] p-3 text-xs text-[var(--danger)]"
            >
              <div className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                {issue.message}
              </div>
              {issue.suggestion && (
                <div className="mt-1 text-[11px] opacity-90">{issue.suggestion}</div>
              )}
            </div>
          ))}
        </div>
      )}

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
          <div className="text-[11px] font-mono text-[var(--text-secondary)] pt-0.5 space-y-0.5">
            <div>
              Bitrate: {videoStats.bitrateKbps} kbps · RTT: {videoStats.rttMs ?? snapshot?.connection?.rttMs ?? '—'} ms · Loss:{' '}
              {videoStats.packetLossPct ?? snapshot?.connection?.packetLossPct ?? 0}% · Codec: {videoStats.codec}
            </div>
            {(snapshot?.connection?.jitterMs != null ||
              snapshot?.connection?.audioPacketLossPct != null ||
              snapshot?.connection?.availableOutgoingKbps != null) && (
              <div>
                Audio Jitter: {snapshot?.connection?.jitterMs ?? '—'} ms · Audio Loss:{' '}
                {snapshot?.connection?.audioPacketLossPct ?? 0}%
                {snapshot?.connection?.availableOutgoingKbps != null
                  ? ` · Est Up: ${snapshot.connection.availableOutgoingKbps} kbps`
                  : ''}
                {snapshot?.connection?.availableIncomingKbps != null
                  ? ` · Down: ${snapshot.connection.availableIncomingKbps} kbps`
                  : ''}
              </div>
            )}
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

      {/* Unified Audio & Video Device Health */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-xs">Active devices & publication</span>
          {!room ? (
            <Button
              size="sm"
              variant={testingPreview ? 'destructive' : 'secondary'}
              className="h-7 text-xs"
              onClick={() => setTestingPreview((v) => !v)}
            >
              {testingPreview ? 'Stop test' : 'Test mic & camera'}
            </Button>
          ) : (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Refresh diagnostics"
              onClick={refreshDiagnostics}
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

        <div className="space-y-2.5 text-xs">
          {/* Mic row */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[var(--text-secondary)] gap-2">
              <span className="inline-flex items-center gap-1.5 truncate">
                {inRoomMicActive || testingPreview ? (
                  <Mic className="h-3.5 w-3.5 text-[var(--accent-primary)] shrink-0" />
                ) : (
                  <MicOff className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                )}
                <span className="truncate">{audioInfo?.selectedDeviceLabel || 'Checking microphone...'}</span>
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
            {audioInfo && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]">
                <span>Perm: {audioInfo.permission}</span>
                {room && (
                  <StatusPill
                    ok={audioInfo.published}
                    labelOk="Published"
                    labelFail={audioInfo.trackCreated ? 'Muted' : 'Not published'}
                    neutral={!audioInfo.published && audioInfo.muted}
                  />
                )}
                <span>
                  Output:{' '}
                  {audioInfo.remoteAudioBlocked ? 'Blocked by browser' : audioInfo.selectedSpeakerLabel}
                </span>
              </div>
            )}
          </div>

          {/* Camera row */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[var(--text-secondary)] gap-2">
              <span className="inline-flex items-center gap-1.5 truncate">
                {inRoomCamActive || testingPreview ? (
                  <Camera className="h-3.5 w-3.5 text-[var(--accent-primary)] shrink-0" />
                ) : (
                  <VideoOff className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                )}
                <span className="truncate">{videoInfo?.selectedDeviceLabel || 'Checking camera...'}</span>
              </span>
              <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                {videoInfo?.width ? `${videoInfo.width}×${videoInfo.height}` : inRoomCamActive || testingPreview ? 'Active' : 'Off'}
              </span>
            </div>

            {videoInfo && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]">
                <span>Perm: {videoInfo.permission}</span>
                {room && (
                  <StatusPill
                    ok={videoInfo.published}
                    labelOk="Published"
                    labelFail={videoInfo.muted ? 'Camera off' : 'Not published'}
                    neutral={!videoInfo.published && videoInfo.muted}
                  />
                )}
                {videoInfo.frameRate && <span>{videoInfo.frameRate} fps</span>}
              </div>
            )}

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

      {/* Remote Participant Video Delivery Diagnostics */}
      {room && remoteVideoFeeds.length > 0 && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 space-y-2">
          <div className="text-xs font-medium">Remote video delivery ({remoteVideoFeeds.length})</div>
          <div className="space-y-1.5">
            {remoteVideoFeeds.map((f) => (
              <div
                key={f.identity}
                className="flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-surface-subtle)] px-2.5 py-1.5 text-[11px]"
              >
                <span className="truncate font-medium">{f.name}</span>
                <span className="font-mono text-[10px] text-[var(--text-secondary)] shrink-0">
                  {!f.trackSid
                    ? 'Camera unpublished'
                    : f.muted
                      ? 'Muted'
                      : !f.subscribed
                        ? 'Not subscribed'
                        : f.streamState === 'paused'
                          ? 'Adaptive pause'
                          : f.readyState === 'live'
                            ? 'Active · Subscribed'
                            : 'Track ended'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
