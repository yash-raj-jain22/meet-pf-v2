import React, { useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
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
  UserX,
  VideoOff,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { cn, getInitials } from '@/lib/utils';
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

export function VideoTile({
  participant,
  videoTrack,
  audioTrack,
  isSelf = false,
  isSpeaking = false,
  isPinned = false,
  mirrorVideo = true,
  aspectFit = 'cover',
  lowLightEnhance = false,
  speakerId = '',
  isModerator = false,
  compact = false,
  onTogglePin,
  onMuteParticipant,
  onToggleCanSpeak,
  onToggleCanVideo,
  onToggleCoHost,
  onRemoveParticipant,
}) {
  const videoRef = useRef(null);
  const audioRef = useRef(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !videoTrack) return;
    videoTrack.attach(el);
    return () => {
      videoTrack.detach(el);
    };
  }, [videoTrack]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !audioTrack || isSelf) return;
    audioTrack.attach(el);
    if (speakerId && typeof el.setSinkId === 'function') {
      el.setSinkId(speakerId).catch(() => {});
    }
    return () => {
      audioTrack.detach(el);
    };
  }, [audioTrack, isSelf, speakerId]);

  const showVideo = Boolean(videoTrack && !participant.isCameraOff);
  const isHost = participant.role === 'host';
  const isCoHost = participant.role === 'cohost';

  return (
    <motion.div
      layout="position"
      transition={{ duration: 0.2 }}
      className={cn(
        'group relative h-full w-full overflow-hidden rounded-2xl border bg-[var(--bg-tile)] select-none transition-shadow',
        isSpeaking
          ? 'border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary)]/45 shadow-md'
          : 'border-[var(--border-subtle)]'
      )}
    >
      {!isSelf && audioTrack && <audio ref={audioRef} autoPlay />}

      {showVideo ? (
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          data-meridian-stage="true"
          style={
            lowLightEnhance && isSelf
              ? { filter: 'brightness(1.16) contrast(1.06)' }
              : undefined
          }
          className={cn(
            'h-full w-full transition-transform',
            aspectFit === 'contain' ? 'object-contain bg-black' : 'object-cover',
            isSelf && mirrorVideo ? '-scale-x-100' : ''
          )}
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[var(--bg-tile)]">
          <div
            className={cn(
              'flex items-center justify-center rounded-full font-semibold text-white shadow-sm transition-transform',
              compact ? 'h-12 w-12 text-sm' : 'h-20 w-20 text-xl',
              isSpeaking ? 'scale-105 ring-4 ring-[var(--accent-primary)]/30' : ''
            )}
            style={{ backgroundColor: participant.avatarColor || '#2563EB' }}
          >
            {getInitials(participant.displayName)}
          </div>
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
        </div>

        <div className="flex items-center gap-1 pointer-events-auto">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-black/45 backdrop-blur-xs">
            <QualityIndicator quality={participant.connectionQuality} />
          </span>

          <button
            type="button"
            onClick={() => onTogglePin?.(participant.participantIdentity)}
            aria-label={isPinned ? 'Unpin participant' : 'Pin participant'}
            className={cn(
              'flex h-7 w-7 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-xs transition-opacity cursor-pointer hover:bg-black/75',
              isPinned ? 'opacity-100 bg-[var(--accent-primary)]' : 'opacity-0 group-hover:opacity-100'
            )}
          >
            {isPinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
          </button>

          {isModerator && !isSelf && (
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
