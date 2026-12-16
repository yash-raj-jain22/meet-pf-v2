import React, { useEffect, useRef, useState } from 'react';
import { MonitorUp, PenTool, StopCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { VideoTile } from './VideoTile';
import { ScreenAnnotationOverlay } from './ScreenAnnotationOverlay';

function ScreenShareStage({
  meetingCode,
  presenterName,
  screenTrack,
  isSelfPresenting,
  isModerator,
  onStopPresenting,
}) {
  const videoRef = useRef(null);
  const [annotating, setAnnotating] = useState(false);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !screenTrack) return;
    screenTrack.attach(el);
    return () => {
      screenTrack.detach(el);
    };
  }, [screenTrack]);

  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-black shadow-[var(--shadow-md)]">
      {screenTrack ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          data-meridian-stage="true"
          className="h-full w-full object-contain"
        />
      ) : (
        <div className="flex flex-col items-center gap-2 text-white/75">
          <MonitorUp className="h-8 w-8 animate-pulse text-[var(--accent-primary)]" />
          <p className="text-sm">{presenterName} is sharing their screen</p>
        </div>
      )}

      <ScreenAnnotationOverlay
        meetingCode={meetingCode}
        enabled={annotating}
        onClose={() => setAnnotating(false)}
      />

      {/* Presenter Banner */}
      <div className="absolute left-3 top-3 z-20 flex flex-wrap items-center gap-2 rounded-full bg-black/70 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-md">
        <MonitorUp className="h-3.5 w-3.5 text-sky-400" />
        <span>{isSelfPresenting ? 'You are presenting' : `${presenterName} is presenting`}</span>
        <button
          type="button"
          onClick={() => setAnnotating((v) => !v)}
          className={cn(
            'ml-1 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer',
            annotating ? 'bg-[var(--accent-primary)] text-white' : 'bg-white/15 hover:bg-white/25'
          )}
        >
          <PenTool className="h-3 w-3" />
          {annotating ? 'Annotating' : 'Annotate'}
        </button>
        {(isSelfPresenting || isModerator) && (
          <Button
            size="sm"
            variant="destructive"
            className="h-6 px-2.5 text-[11px] rounded-full"
            onClick={onStopPresenting}
          >
            <StopCircle className="h-3 w-3" />
            Stop sharing
          </Button>
        )}
      </div>
    </div>
  );
}

function getGridClasses(count) {
  if (count <= 1) return 'grid-cols-1 max-w-5xl mx-auto';
  if (count === 2) return 'grid-cols-1 md:grid-cols-2';
  if (count <= 4) return 'grid-cols-1 sm:grid-cols-2';
  if (count <= 6) return 'grid-cols-2 md:grid-cols-3';
  if (count <= 9) return 'grid-cols-2 md:grid-cols-3';
  return 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4';
}

export function VideoStage({
  meetingCode,
  participants,
  selfIdentity,
  trackMap,
  screenShareInfo,
  layout,
  pinnedIdentity,
  activeSpeakerIdentity,
  prefs,
  isModerator,
  onTogglePin,
  onStopPresenting,
  participantActions,
}) {
  const hasScreenShare = Boolean(screenShareInfo?.track || screenShareInfo?.presenterIdentity);

  const effectiveLayout =
    hasScreenShare
      ? 'presentation'
      : layout === 'auto'
        ? pinnedIdentity
          ? 'speaker'
          : participants.length > 6
            ? 'speaker'
            : 'gallery'
        : layout;

  const renderTile = (p, compact = false) => {
    const tracks = trackMap.get(p.participantIdentity) || {};
    return (
      <VideoTile
        key={p.participantIdentity}
        participant={p}
        videoTrack={tracks.videoTrack}
        audioTrack={tracks.audioTrack}
        isSelf={p.participantIdentity === selfIdentity}
        isSpeaking={p.participantIdentity === activeSpeakerIdentity && !p.isMuted}
        isPinned={p.participantIdentity === pinnedIdentity}
        mirrorVideo={prefs.mirrorVideo}
        aspectFit={prefs.aspectRatio}
        lowLightEnhance={prefs.lowLightEnhance}
        speakerId={prefs.preferredSpeakerId}
        isModerator={isModerator}
        compact={compact}
        onTogglePin={onTogglePin}
        {...participantActions}
      />
    );
  };

  if (effectiveLayout === 'presentation') {
    return (
      <div className="flex h-full w-full flex-col lg:flex-row gap-3">
        <div className="flex-1 min-h-0">
          <ScreenShareStage
            meetingCode={meetingCode}
            presenterName={screenShareInfo?.presenterName || 'Presenter'}
            screenTrack={screenShareInfo?.track}
            isSelfPresenting={screenShareInfo?.presenterIdentity === selfIdentity}
            isModerator={isModerator}
            onStopPresenting={onStopPresenting}
          />
        </div>
        <div className="flex lg:flex-col gap-2.5 overflow-x-auto lg:overflow-y-auto lg:w-64 shrink-0 pb-1">
          {participants.map((p) => (
            <div key={p.participantIdentity} className="aspect-video w-44 lg:w-full shrink-0">
              {renderTile(p, true)}
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (effectiveLayout === 'speaker' && participants.length > 1) {
    const spotlightParticipant =
      participants.find((p) => p.participantIdentity === pinnedIdentity) ||
      participants.find((p) => p.participantIdentity === activeSpeakerIdentity) ||
      participants.find((p) => p.participantIdentity !== selfIdentity) ||
      participants[0];

    const others = participants.filter(
      (p) => p.participantIdentity !== spotlightParticipant.participantIdentity
    );

    return (
      <div className="flex h-full w-full flex-col lg:flex-row gap-3">
        <div className="flex-1 min-h-0">{renderTile(spotlightParticipant, false)}</div>
        <div className="flex lg:flex-col gap-2.5 overflow-x-auto lg:overflow-y-auto lg:w-60 shrink-0 pb-1">
          {others.map((p) => (
            <div key={p.participantIdentity} className="aspect-video w-40 lg:w-full shrink-0">
              {renderTile(p, true)}
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Gallery Grid
  return (
    <div
      className={cn(
        'grid h-full w-full gap-3 auto-rows-fr items-stretch',
        getGridClasses(participants.length)
      )}
    >
      {participants.map((p) => (
        <div key={p.participantIdentity} className="min-h-[160px] h-full w-full">
          {renderTile(p, participants.length > 6)}
        </div>
      ))}
    </div>
  );
}
