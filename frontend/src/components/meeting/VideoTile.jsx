import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Track, TrackEvent, VideoQuality } from 'livekit-client';
import {
  Crown,
  Hand,
  Mic,
  MicOff,
  MoreVertical,
  Pin,
  PinOff,
  ScreenShare,
  Shield,
  Star,
  UserX,
  VideoOff,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { VIDEO_QUALITY_PRESETS, recoverVideoElementAttachment } from '@/services/mediaEngine';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { cn } from '@/lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/overlays';

function QualityIndicator({ quality }) {
  if (quality === 'lost') {
    return <WifiOff className="h-3.5 w-3.5 text-red-400" title="Connection lost" />;
  }
  const color =
    quality === 'poor'
      ? 'text-amber-400'
      : quality === 'good' || quality === 'excellent'
        ? 'text-emerald-400'
        : 'text-white/60';
  return <Wifi className={cn('h-3.5 w-3.5', color)} title={`Connection: ${quality || 'unknown'}`} />;
}

export function classifyOrientation(width, height) {
  if (!width || !height) return { ratio: 16 / 9, orientation: 'landscape' };
  const ratio = width / height;
  const orientation = ratio < 0.9 ? 'portrait' : ratio <= 1.15 ? 'square' : 'landscape';
  return { ratio, orientation };
}

export function VideoTile({
  participant,
  videoTrack,
  videoPublication = null,
  audioTrack,
  isSelf = false,
  isSpeaking = false,
  isPinned = false,
  isSpotlighted = false,
  mirrorVideo = true,
  aspectFit = 'cover',
  videoQualityPref = 'auto',
  bandwidthSaver = false,
  lowLightEnhance = false,
  speakerId = '',
  isModerator = false,
  compact = false,
  onDimensionsDetected = null,
  onAudioPlaybackBlocked = null,
  onLocalCameraRecoveryNeeded = null,
  onTogglePin,
  onToggleSpotlight,
  onMuteParticipant,
  onToggleCanSpeak,
  onToggleCanVideo,
  onToggleCoHost,
  onRemoveParticipant,
}) {
  const tileRef = useRef(null);
  const videoRef = useRef(null);
  const audioRef = useRef(null);
  const recoveryAttemptsRef = useRef(0);

  const [sourceDims, setSourceDims] = useState({
    width: 16,
    height: 9,
    ratio: 16 / 9,
    orientation: 'landscape',
  });
  const [boxSize, setBoxSize] = useState({ width: 0, height: 0 });
  const [videoHealth, setVideoHealth] = useState('idle'); // idle | healthy | paused_adaptive | stalled | failed

  const rawVideoMediaTrackId = videoTrack?.mediaStreamTrack?.id || '';
  const trackStreamAlive = Boolean(
    videoTrack && videoTrack.mediaStreamTrack?.readyState !== 'ended'
  );
  const remoteTrackMuted = isSelf ? false : Boolean(videoPublication?.isMuted);
  const showVideo = Boolean(trackStreamAlive && !remoteTrackMuted && !participant.isCameraOff);

  // Measure rendered container dimensions for responsive fitting
  useEffect(() => {
    const node = tileRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      setBoxSize((prev) =>
        Math.abs(prev.width - rect.width) < 12 && Math.abs(prev.height - rect.height) < 12
          ? prev
          : { width: Math.round(rect.width), height: Math.round(rect.height) }
      );
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Attach LiveKit video track reactively to DOM mount (`showVideo`), underlying track replacement, or mute recovery
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !videoTrack || !showVideo) {
      setVideoHealth(participant.isCameraOff || remoteTrackMuted ? 'off' : 'idle');
      return undefined;
    }

    recoveryAttemptsRef.current = 0;

    if (!isSelf && videoPublication) {
      if (videoPublication.isSubscribed === false && typeof videoPublication.setSubscribed === 'function') {
        videoPublication.setSubscribed(true);
      }
      if (videoPublication.isEnabled === false && typeof videoPublication.setEnabled === 'function') {
        videoPublication.setEnabled(true);
      }
    }

    el.muted = true;
    el.playsInline = true;
    videoTrack.attach(el);
    el.play().catch(() => {});

    const readDims = () => {
      const settings = videoTrack.mediaStreamTrack?.getSettings?.() || {};
      const w = el.videoWidth || settings.width || 0;
      const h = el.videoHeight || settings.height || 0;
      if (w > 0 && h > 0) {
        const meta = classifyOrientation(w, h);
        const next = { width: w, height: h, ...meta };
        setSourceDims(next);
        onDimensionsDetected?.(participant.participantIdentity, next);
      }
      if (el.videoWidth > 0 && el.readyState >= 2) {
        recoveryAttemptsRef.current = 0;
        setVideoHealth('healthy');
      }
    };

    const handleResumePlayback = () => {
      if (videoTrack && el) {
        if (!el.srcObject) videoTrack.attach(el);
        el.play().catch(() => {});
      }
      readDims();
    };

    const handleTrackEnded = () => {
      if (isSelf) {
        setVideoHealth('failed');
        onLocalCameraRecoveryNeeded?.();
      }
    };

    const handleVisibilityResume = () => {
      if (typeof document !== 'undefined' && !document.hidden && videoTrack && el) {
        recoverVideoElementAttachment(videoTrack, el);
        readDims();
      }
    };

    readDims();
    el.addEventListener('loadedmetadata', readDims);
    el.addEventListener('playing', readDims);
    el.addEventListener('resize', readDims);
    document?.addEventListener?.('visibilitychange', handleVisibilityResume);

    const msTrack = videoTrack.mediaStreamTrack;
    msTrack?.addEventListener?.('unmute', handleResumePlayback);
    msTrack?.addEventListener?.('ended', handleTrackEnded);
    videoTrack.on?.(TrackEvent.Restarted, handleResumePlayback);
    videoTrack.on?.(TrackEvent.UpstreamResumed, handleResumePlayback);

    return () => {
      el.removeEventListener('loadedmetadata', readDims);
      el.removeEventListener('playing', readDims);
      el.removeEventListener('resize', readDims);
      document?.removeEventListener?.('visibilitychange', handleVisibilityResume);
      msTrack?.removeEventListener?.('unmute', handleResumePlayback);
      msTrack?.removeEventListener?.('ended', handleTrackEnded);
      videoTrack.off?.(TrackEvent.Restarted, handleResumePlayback);
      videoTrack.off?.(TrackEvent.UpstreamResumed, handleResumePlayback);
      videoTrack.detach(el);
    };
  }, [
    videoTrack,
    rawVideoMediaTrackId,
    showVideo,
    isSelf,
    participant.participantIdentity,
    participant.isCameraOff,
    remoteTrackMuted,
    videoPublication,
    onDimensionsDetected,
    onLocalCameraRecoveryNeeded,
  ]);

  // Unified local + remote video delivery watchdog: prevents silent black/frozen frames without disrupting room
  useEffect(() => {
    if (!showVideo || !videoTrack) return undefined;

    const timer = setInterval(() => {
      const el = videoRef.current;
      if (!el || typeof document === 'undefined' || document.hidden) return;

      const msTrack = videoTrack.mediaStreamTrack;
      if (isSelf && msTrack?.readyState === 'ended') {
        setVideoHealth('failed');
        onLocalCameraRecoveryNeeded?.();
        return;
      }

      if (!isSelf && videoTrack.streamState === Track.StreamState.Paused) {
        setVideoHealth('paused_adaptive');
        if (videoPublication?.isEnabled === false) {
          videoPublication.setEnabled?.(true);
        }
        return;
      }

      const streamTracks =
        el.srcObject && typeof el.srcObject.getVideoTracks === 'function'
          ? el.srcObject.getVideoTracks()
          : [];
      const matchingLive = Boolean(
        msTrack && streamTracks.some((t) => t.id === msTrack.id && t.readyState === 'live')
      );
      const healthy = Boolean(
        el.srcObject && matchingLive && el.videoWidth > 0 && el.readyState >= 2 && !el.paused
      );
      if (healthy) {
        recoveryAttemptsRef.current = 0;
        setVideoHealth('healthy');
        return;
      }

      if (recoveryAttemptsRef.current >= 3) {
        setVideoHealth('failed');
        if (isSelf) onLocalCameraRecoveryNeeded?.();
        return;
      }

      recoveryAttemptsRef.current += 1;
      setVideoHealth('stalled');
      console.warn(
        isSelf
          ? '[Meridian Media] Local self-preview stall detected; reattaching track'
          : '[Meridian Media] Remote video stall detected; reattaching track',
        {
          participantIdentity: participant.participantIdentity,
          trackSid: videoPublication?.trackSid,
          streamState: videoTrack.streamState,
          paused: el.paused,
          readyState: el.readyState,
          videoWidth: el.videoWidth,
          hasSrcObject: Boolean(el.srcObject),
          matchingLive,
          attempt: recoveryAttemptsRef.current,
        }
      );

      if (!isSelf && videoPublication?.isEnabled === false) {
        videoPublication.setEnabled?.(true);
      }
      recoverVideoElementAttachment(videoTrack, el, { forceReattach: true });
    }, isSelf ? 2000 : 2500);

    return () => clearInterval(timer);
  }, [
    isSelf,
    showVideo,
    videoTrack,
    videoPublication,
    participant.participantIdentity,
    onLocalCameraRecoveryNeeded,
  ]);

  // Attach audio output for remote participants + handle browser autoplay blocks
  useEffect(() => {
    const el = audioRef.current;
    if (!el || !audioTrack || isSelf) return undefined;
    el.muted = false;
    el.volume = 1;
    audioTrack.attach(el);
    if (speakerId && typeof el.setSinkId === 'function') {
      el.setSinkId(speakerId).catch(() => {});
    }
    const playPromise = el.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch((err) => {
        if (err?.name === 'NotAllowedError') {
          onAudioPlaybackBlocked?.();
        }
      });
    }
    return () => {
      audioTrack.detach(el);
    };
  }, [audioTrack, audioTrack?.mediaStreamTrack?.id, isSelf, speakerId, onAudioPlaybackBlocked]);

  // Apply explicit remote quality overrides ONLY when fixed preset or bandwidth saver requested;
  // otherwise let LiveKit adaptiveStream choose layers naturally without fighting ResizeObserver.
  useEffect(() => {
    if (isSelf || !videoPublication || typeof videoPublication.setVideoQuality !== 'function') {
      return;
    }
    if (videoQualityPref === 'auto' && !bandwidthSaver) {
      return;
    }
    const presetCfg = VIDEO_QUALITY_PRESETS[videoQualityPref] || VIDEO_QUALITY_PRESETS.auto;
    const targetQuality = bandwidthSaver ? VideoQuality.LOW : presetCfg.remoteQuality;

    try {
      videoPublication.setVideoQuality(targetQuality);
    } catch {
      // ignore if subscription doesn't expose simulcast layers yet
    }
  }, [isSelf, videoPublication, videoQualityPref, bandwidthSaver]);

  const isHost = participant.role === 'host';
  const isCoHost = participant.role === 'cohost';

  // Avoid accidental face cropping: portrait/square feeds or mismatched aspect containers always use object-contain
  const boxRatio = boxSize.height > 0 ? boxSize.width / boxSize.height : 16 / 9;
  const aspectDiverges = Math.abs(boxRatio - sourceDims.ratio) > 0.65;
  const shouldContain =
    aspectFit === 'contain' ||
    sourceDims.orientation === 'portrait' ||
    sourceDims.orientation === 'square' ||
    aspectDiverges;

  return (
    <motion.div
      ref={tileRef}
      layout="position"
      transition={{ duration: 0.18 }}
      className={cn(
        'group relative h-full w-full overflow-hidden rounded-2xl border bg-[var(--bg-tile)] select-none transition-shadow flex items-center justify-center',
        isSpeaking
          ? 'border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary)]/45 shadow-md'
          : 'border-[var(--border-subtle)]'
      )}
    >
      {!isSelf && audioTrack && <audio ref={audioRef} autoPlay />}

      {showVideo ? (
        <div
          className={cn(
            'relative flex h-full w-full items-center justify-center',
            shouldContain ? 'bg-neutral-950/90' : ''
          )}
        >
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            data-meridian-stage="true"
            data-participant-identity={participant.participantIdentity}
            data-orientation={sourceDims.orientation}
            style={
              lowLightEnhance && isSelf
                ? { filter: 'brightness(1.16) contrast(1.06)' }
                : undefined
            }
            className={cn(
              'h-full w-full transition-transform',
              shouldContain ? 'object-contain' : 'object-cover',
              isSelf && mirrorVideo ? '-scale-x-100' : ''
            )}
          />
        </div>
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[var(--bg-tile)]">
          <UserAvatar
            name={participant.displayName}
            avatarUrl={participant.avatarUrl}
            avatarColor={participant.avatarColor}
            size={compact ? 'lg' : 'xl'}
            className={cn(
              'shadow-sm transition-transform',
              isSpeaking ? 'scale-105 ring-4 ring-[var(--accent-primary)]/30' : ''
            )}
          />
          {!compact && (
            <span className="text-xs text-[var(--text-muted)] flex items-center gap-1">
              <VideoOff className="h-3 w-3" />
              Camera off
            </span>
          )}
        </div>
      )}

      {/* Top Overlay: Raised Hand, Screen Sharing, Quality & Quick Actions */}
      <div className="absolute inset-x-2.5 top-2.5 flex items-start justify-between gap-2 pointer-events-none">
        <div className="flex items-center gap-1.5">
          {participant.isHandRaised && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm">
              <Hand className="h-3 w-3" />
              {!compact && 'Hand raised'}
            </span>
          )}
          {participant.isScreenSharing && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-primary)] px-2.5 py-1 text-[11px] font-medium text-white shadow-sm">
              <ScreenShare className="h-3 w-3" />
              {!compact && 'Presenting'}
            </span>
          )}
          {isSpotlighted && (
            <span className="inline-flex items-center gap-1 rounded-full bg-violet-600/95 px-2.5 py-1 text-[11px] font-medium text-white shadow-sm">
              <Star className="h-3 w-3 fill-current" />
              {!compact && 'Spotlight'}
            </span>
          )}
          {(participant.presenceState === 'reconnecting' ||
            participant.presenceState === 'disconnected') && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/90 px-2.5 py-1 text-[11px] font-medium text-white shadow-sm">
              {!compact ? 'Reconnecting...' : '...'}
            </span>
          )}
          {showVideo && (videoHealth === 'stalled' || videoHealth === 'paused_adaptive' || videoHealth === 'failed') && (
            <span className="inline-flex items-center gap-1 rounded-full bg-black/75 px-2.5 py-1 text-[11px] font-medium text-amber-300 shadow-sm">
              {videoHealth === 'failed'
                ? 'Camera unavailable'
                : videoHealth === 'paused_adaptive'
                  ? 'Low bandwidth pause'
                  : 'Recovering video...'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 pointer-events-auto">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-black/45 backdrop-blur-xs">
            <QualityIndicator quality={participant.connectionQuality} />
          </span>

          <button
            type="button"
            onClick={() => onTogglePin?.(participant.participantIdentity)}
            aria-label={isPinned ? 'Unpin participant for me' : 'Pin participant for me'}
            title={isPinned ? 'Unpin for me' : 'Pin for me'}
            className={cn(
              'flex h-7 w-7 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-xs transition-opacity cursor-pointer hover:bg-black/75',
              isPinned ? 'opacity-100 bg-[var(--accent-primary)]' : 'opacity-0 group-hover:opacity-100'
            )}
          >
            {isPinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
          </button>

          {isModerator && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="Participant options"
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-xs opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer hover:bg-black/75"
                >
                  <MoreVertical className="h-3.5 w-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => onTogglePin?.(participant.participantIdentity)}>
                  {isPinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
                  {isPinned ? 'Unpin for me' : 'Pin for me'}
                </DropdownMenuItem>
                {onToggleSpotlight && (
                  <DropdownMenuItem onClick={() => onToggleSpotlight(participant.participantIdentity)}>
                    <Star className={cn('h-4 w-4', isSpotlighted && 'fill-current text-violet-500')} />
                    {isSpotlighted ? 'Remove spotlight for all' : 'Spotlight for everyone'}
                  </DropdownMenuItem>
                )}
                {!isSelf && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => onMuteParticipant?.(participant.participantIdentity)}>
                      <MicOff className="h-4 w-4" />
                      Mute microphone
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() =>
                        onToggleCanSpeak?.(participant.participantIdentity, !participant.canSpeak)
                      }
                    >
                      <Mic className="h-4 w-4" />
                      {participant.canSpeak ? 'Restrict unmuting' : 'Allow to speak'}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() =>
                        onToggleCanVideo?.(participant.participantIdentity, !participant.canShareVideo)
                      }
                    >
                      <VideoOff className="h-4 w-4" />
                      {participant.canShareVideo ? 'Disable camera' : 'Allow camera'}
                    </DropdownMenuItem>
                    {participant.userId && (
                      <DropdownMenuItem
                        onClick={() =>
                          onToggleCoHost?.(
                            participant.participantIdentity,
                            isCoHost ? 'participant' : 'cohost'
                          )
                        }
                      >
                        <Shield className="h-4 w-4" />
                        {isCoHost ? 'Remove co-host' : 'Make co-host'}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-[var(--danger)]"
                      onClick={() => onRemoveParticipant?.(participant.participantIdentity, false)}
                    >
                      <UserX className="h-4 w-4" />
                      Remove from meeting
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {/* Bottom Name & Mic Pill */}
      <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none">
        <div className="inline-flex max-w-[85%] items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-xs">
          {participant.isMuted ? (
            <MicOff className="h-3.5 w-3.5 shrink-0 text-red-400" />
          ) : (
            <Mic
              className={cn(
                'h-3.5 w-3.5 shrink-0',
                isSpeaking ? 'text-emerald-400' : 'text-white/80'
              )}
            />
          )}
          <span className="truncate">
            {participant.displayName}
            {isSelf ? ' (You)' : ''}
          </span>
          {isHost && <Crown className="h-3 w-3 shrink-0 text-amber-400" title="Host" />}
          {isCoHost && <Shield className="h-3 w-3 shrink-0 text-sky-400" title="Co-host" />}
        </div>
      </div>
    </motion.div>
  );
}
