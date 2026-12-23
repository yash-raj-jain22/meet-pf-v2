import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Columns,
  Eye,
  LayoutGrid,
  Maximize2,
  Minimize2,
  MonitorUp,
  PenTool,
  Pin,
  Star,
  StopCircle,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { VideoTile } from './VideoTile';
import { ScreenAnnotationOverlay } from './ScreenAnnotationOverlay';

const SCREEN_LAYOUT_OPTIONS = [
  { id: 'screen_beside_pinned', label: 'Screen + Pinned' },
  { id: 'pinned_beside_screen', label: 'Pinned + Screen' },
  { id: 'screen_with_overlay', label: 'Overlay' },
  { id: 'screen_only', label: 'Screen only' },
];

function ScreenShareStage({
  meetingCode,
  presenterName,
  screenTrack,
  screenAudioTrack = null,
  hasScreenAudio = false,
  speakerId = '',
  isSelfPresenting,
  isModerator,
  hasPinnedFocus = false,
  screenShareLayout = 'screen_beside_pinned',
  onChangeScreenShareLayout = null,
  overlayTile = null,
  onAudioPlaybackBlocked,
  onFloatPreview,
  onStopPresenting,
}) {
  const videoRef = useRef(null);
  const audioRef = useRef(null);
  const [annotating, setAnnotating] = useState(false);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !screenTrack) return undefined;
    screenTrack.attach(el);
    el.play?.().catch(() => {});
    return () => {
      screenTrack.detach(el);
    };
  }, [screenTrack, screenTrack?.mediaStreamTrack?.id]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !screenAudioTrack || isSelfPresenting) return undefined;
    screenAudioTrack.attach(el);
    if (speakerId && typeof el.setSinkId === 'function') {
      el.setSinkId(speakerId).catch(() => {});
    }
    el.play?.().catch((err) => {
      if (err?.name === 'NotAllowedError') onAudioPlaybackBlocked?.();
    });
    return () => {
      screenAudioTrack.detach(el);
    };
  }, [screenAudioTrack, screenAudioTrack?.mediaStreamTrack?.id, isSelfPresenting, speakerId, onAudioPlaybackBlocked]);

  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-black shadow-[var(--shadow-md)]">
      {!isSelfPresenting && screenAudioTrack && (
        <audio ref={audioRef} autoPlay playsInline className="hidden" />
      )}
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

      {overlayTile && (
        <div className="absolute bottom-3 right-3 z-20 w-52 sm:w-64 md:w-72 aspect-video rounded-xl overflow-hidden shadow-2xl ring-2 ring-white/25 bg-black/80">
          {overlayTile}
        </div>
      )}

      {/* Presenter Banner */}
      <div className="absolute left-3 top-3 right-3 z-20 flex flex-wrap items-center gap-2 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2 rounded-full bg-black/75 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-md pointer-events-auto">
          <MonitorUp className="h-3.5 w-3.5 text-sky-400" />
          <span>{isSelfPresenting ? 'You are presenting' : `${presenterName} is presenting`}</span>
          {hasScreenAudio && (
            <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
              Audio shared
            </span>
          )}
          <button
            type="button"
            onClick={() => setAnnotating((v) => !v)}
            className={cn(
              'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer',
              annotating ? 'bg-[var(--accent-primary)] text-white' : 'bg-white/15 hover:bg-white/25'
            )}
          >
            <PenTool className="h-3 w-3" />
            {annotating ? 'Annotating' : 'Annotate'}
          </button>
          {isSelfPresenting && onFloatPreview && (
            <button
              type="button"
              onClick={onFloatPreview}
              className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-medium hover:bg-white/25 cursor-pointer"
            >
              <Minimize2 className="h-3 w-3" />
              Float preview
            </button>
          )}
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

        {onChangeScreenShareLayout && (
          <div className="flex items-center gap-1 rounded-full bg-black/70 p-1 text-[11px] text-white backdrop-blur-md pointer-events-auto">
            {SCREEN_LAYOUT_OPTIONS.filter(
              (opt) => opt.id === 'screen_only' || opt.id === 'screen_beside_pinned' || hasPinnedFocus
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeScreenShareLayout(opt.id)}
                className={cn(
                  'rounded-full px-2 py-0.5 transition-colors cursor-pointer',
                  screenShareLayout === opt.id
                    ? 'bg-[var(--accent-primary)] text-white font-medium'
                    : 'text-white/75 hover:bg-white/15 hover:text-white'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Computes optimal responsive grid columns and rows given container dimensions and tile count.
 */
function computeGridShape(count, containerWidth, containerHeight) {
  if (count <= 1) return { cols: 1, rows: 1 };

  const w = Math.max(320, containerWidth || 1024);
  const h = Math.max(240, containerHeight || 640);
  const isNarrowOrPortrait = w < 640 || w / h < 0.95;

  if (count === 2) {
    return isNarrowOrPortrait ? { cols: 1, rows: 2 } : { cols: 2, rows: 1 };
  }
  if (count <= 4) {
    return w < 520 ? { cols: 1, rows: count } : { cols: 2, rows: 2 };
  }
  if (count <= 6) {
    return isNarrowOrPortrait ? { cols: 2, rows: 3 } : { cols: 3, rows: 2 };
  }
  if (count <= 9) {
    return isNarrowOrPortrait ? { cols: 2, rows: Math.ceil(count / 2) } : { cols: 3, rows: 3 };
  }
  const cols = isNarrowOrPortrait ? 2 : w > 1280 ? 4 : 3;
  return { cols, rows: Math.ceil(count / cols) };
}

function getFilmstripTileStyle(dims, isVerticalStrip) {
  if (!dims || !dims.orientation) {
    return isVerticalStrip
      ? { aspectRatio: '16 / 9', width: '100%' }
      : { aspectRatio: '16 / 9', height: '100%' };
  }
  if (dims.orientation === 'portrait') {
    return isVerticalStrip
      ? { aspectRatio: `${dims.width} / ${dims.height}`, maxHeight: '220px', width: 'auto', marginInline: 'auto' }
      : { aspectRatio: `${dims.width} / ${dims.height}`, height: '144px', width: 'auto' };
  }
  if (dims.orientation === 'square') {
    return isVerticalStrip
      ? { aspectRatio: '1 / 1', maxHeight: '190px', width: '100%' }
      : { aspectRatio: '1 / 1', height: '132px', width: 'auto' };
  }
  return isVerticalStrip
    ? { aspectRatio: `${dims.width} / ${dims.height}`, width: '100%' }
    : { aspectRatio: `${dims.width} / ${dims.height}`, height: '116px', width: 'auto' };
}

export function VideoStage({
  meetingCode,
  participants,
  selfIdentity,
  trackMap,
  screenShareInfo,
  layout,
  pinnedIdentity,
  spotlightIdentity = '',
  activeSpeakerIdentity,
  prefs,
  isModerator,
  hideSelfFromGrid = false,
  floatingScreenShare = false,
  screenShareLayout = 'screen_beside_pinned',
  onChangeScreenShareLayout,
  onToggleFloatingScreenShare,
  onTogglePin,
  onToggleSpotlight,
  onStopPresenting,
  onAudioPlaybackBlocked,
  onLocalCameraRecoveryNeeded,
  participantActions,
}) {
  const stageRef = useRef(null);
  const [stageSize, setStageSize] = useState({ width: 1024, height: 640 });
  const [tileDimsMap, setTileDimsMap] = useState({});

  useEffect(() => {
    const node = stageRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      setStageSize((prev) =>
        Math.abs(prev.width - rect.width) < 16 && Math.abs(prev.height - rect.height) < 16
          ? prev
          : { width: Math.round(rect.width), height: Math.round(rect.height) }
      );
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const handleDimensionsDetected = useCallback((identity, dims) => {
    setTileDimsMap((prev) => {
      const existing = prev[identity];
      if (
        existing &&
        existing.orientation === dims.orientation &&
        Math.abs(existing.ratio - dims.ratio) < 0.05
      ) {
        return prev;
      }
      return { ...prev, [identity]: dims };
    });
  }, []);

  const isSelfPresenting = Boolean(
    screenShareInfo?.presenterIdentity && screenShareInfo.presenterIdentity === selfIdentity
  );
  const showFullScreenShare =
    Boolean(screenShareInfo?.track || screenShareInfo?.presenterIdentity) &&
    !(isSelfPresenting && floatingScreenShare);

  const visibleParticipants = useMemo(() => {
    if (hideSelfFromGrid && participants.length >= 2) {
      return participants.filter((p) => p.participantIdentity !== selfIdentity);
    }
    return participants;
  }, [hideSelfFromGrid, participants, selfIdentity]);

  const effectiveFocusIdentity = pinnedIdentity || spotlightIdentity || '';

  const effectiveLayout = showFullScreenShare
    ? 'presentation'
    : layout === 'auto'
      ? spotlightIdentity
        ? 'spotlight'
        : pinnedIdentity
          ? 'focus'
          : visibleParticipants.length > 6
            ? 'speaker'
            : 'gallery'
      : layout;

  const isLargeDesktop = stageSize.width >= 1024;

  const renderTile = (p, compact = false) => {
    const tracks = trackMap.get(p.participantIdentity) || {};
    return (
      <VideoTile
        key={p.participantIdentity}
        participant={p}
        videoTrack={tracks.videoTrack}
        videoPublication={tracks.videoPublication}
        audioTrack={tracks.audioTrack}
        isSelf={p.participantIdentity === selfIdentity}
        isSpeaking={p.participantIdentity === activeSpeakerIdentity && !p.isMuted}
        isPinned={p.participantIdentity === pinnedIdentity}
        isSpotlighted={Boolean(spotlightIdentity && p.participantIdentity === spotlightIdentity)}
        mirrorVideo={prefs.mirrorVideo}
        aspectFit={prefs.aspectRatio}
        videoQualityPref={prefs.videoQuality}
        bandwidthSaver={prefs.bandwidthSaver}
        lowLightEnhance={prefs.lowLightEnhance}
        speakerId={prefs.preferredSpeakerId}
        isModerator={isModerator}
        compact={compact}
        onDimensionsDetected={handleDimensionsDetected}
        onAudioPlaybackBlocked={onAudioPlaybackBlocked}
        onLocalCameraRecoveryNeeded={onLocalCameraRecoveryNeeded}
        onTogglePin={onTogglePin}
        onToggleSpotlight={onToggleSpotlight}
        {...participantActions}
      />
    );
  };

  if (effectiveLayout === 'presentation' && showFullScreenShare) {
    const pinnedParticipant = effectiveFocusIdentity
      ? participants.find((p) => p.participantIdentity === effectiveFocusIdentity) || null
      : null;
    const stripParticipants = pinnedParticipant
      ? visibleParticipants.filter(
          (p) => p.participantIdentity !== pinnedParticipant.participantIdentity
        )
      : visibleParticipants;

    const effectiveShareMode = pinnedParticipant
      ? screenShareLayout
      : screenShareLayout === 'screen_only'
        ? 'screen_only'
        : 'screen_beside_pinned';

    const screenNode = (
      <ScreenShareStage
        meetingCode={meetingCode}
        presenterName={screenShareInfo?.presenterName || 'Presenter'}
        screenTrack={screenShareInfo?.track}
        screenAudioTrack={screenShareInfo?.audioTrack}
        hasScreenAudio={Boolean(screenShareInfo?.hasAudio)}
        speakerId={prefs.preferredSpeakerId}
        isSelfPresenting={isSelfPresenting}
        isModerator={isModerator}
        hasPinnedFocus={Boolean(pinnedParticipant)}
        screenShareLayout={effectiveShareMode}
        onChangeScreenShareLayout={onChangeScreenShareLayout}
        overlayTile={
          effectiveShareMode === 'screen_with_overlay' && pinnedParticipant
            ? renderTile(pinnedParticipant, false)
            : null
        }
        onAudioPlaybackBlocked={onAudioPlaybackBlocked}
        onFloatPreview={() => onToggleFloatingScreenShare?.(true)}
        onStopPresenting={onStopPresenting}
      />
    );

    if (effectiveShareMode === 'screen_only') {
      return (
        <div ref={stageRef} className="h-full w-full">
          {screenNode}
        </div>
      );
    }

    if (effectiveShareMode === 'pinned_beside_screen' && pinnedParticipant) {
      return (
        <div ref={stageRef} className="flex h-full w-full flex-col gap-3">
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3">
            <div className="flex-[1.2] min-h-0 min-w-0">
              {renderTile(pinnedParticipant, false)}
            </div>
            <div className="flex-1 min-h-0 min-w-0">
              {screenNode}
            </div>
          </div>
          {stripParticipants.length > 0 && (
            <div className="flex gap-2.5 overflow-x-auto shrink-0 pb-1 items-center h-28 sm:h-32">
              {stripParticipants.map((p) => {
                const dims = tileDimsMap[p.participantIdentity];
                return (
                  <div
                    key={p.participantIdentity}
                    style={getFilmstripTileStyle(dims, false)}
                    className="shrink-0 min-w-[110px]"
                  >
                    {renderTile(p, true)}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    if (effectiveShareMode === 'screen_with_overlay' && pinnedParticipant) {
      return (
        <div ref={stageRef} className="flex h-full w-full flex-col lg:flex-row gap-3">
          <div className="flex-1 min-h-0">{screenNode}</div>
          {stripParticipants.length > 0 && (
            <div className="flex lg:flex-col gap-2.5 overflow-x-auto lg:overflow-y-auto lg:w-56 shrink-0 pb-1 items-center lg:items-stretch">
              {stripParticipants.map((p) => {
                const dims = tileDimsMap[p.participantIdentity];
                return (
                  <div
                    key={p.participantIdentity}
                    style={getFilmstripTileStyle(dims, isLargeDesktop)}
                    className="shrink-0 min-w-[110px]"
                  >
                    {renderTile(p, true)}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    return (
      <div ref={stageRef} className="flex h-full w-full flex-col lg:flex-row gap-3">
        <div className="flex-1 min-h-0">{screenNode}</div>
        <div
          className={cn(
            'flex lg:flex-col gap-2.5 overflow-x-auto lg:overflow-y-auto shrink-0 pb-1 items-center lg:items-stretch',
            pinnedParticipant ? 'lg:w-80 xl:w-96' : 'lg:w-64'
          )}
        >
          {pinnedParticipant && (
            <div className="w-60 sm:w-72 lg:w-full aspect-video min-h-[160px] lg:min-h-[210px] shrink-0">
              {renderTile(pinnedParticipant, false)}
            </div>
          )}
          {stripParticipants.map((p) => {
            const dims = tileDimsMap[p.participantIdentity];
            return (
              <div
                key={p.participantIdentity}
                style={getFilmstripTileStyle(dims, isLargeDesktop)}
                className="shrink-0 min-w-[110px]"
              >
                {renderTile(p, true)}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // Shared primary + strip resolver for Speaker, Focus, Sidebar, Spotlight, and non-sharing Presentation
  const isLockedStageLayout =
    effectiveLayout === 'focus' || effectiveLayout === 'spotlight';

  if (
    visibleParticipants.length >= 1 &&
    (effectiveLayout === 'speaker' ||
      effectiveLayout === 'focus' ||
      effectiveLayout === 'sidebar' ||
      effectiveLayout === 'spotlight' ||
      effectiveLayout === 'presentation')
  ) {
    const hostParticipant = visibleParticipants.find((p) => p.role === 'host');
    const primaryParticipant =
      effectiveLayout === 'spotlight'
        ? visibleParticipants.find((p) => p.participantIdentity === spotlightIdentity) ||
          visibleParticipants.find((p) => p.participantIdentity === pinnedIdentity) ||
          hostParticipant ||
          visibleParticipants[0]
        : isLockedStageLayout
          ? visibleParticipants.find((p) => p.participantIdentity === pinnedIdentity) ||
            visibleParticipants.find((p) => p.participantIdentity === spotlightIdentity) ||
            visibleParticipants.find((p) => p.participantIdentity !== selfIdentity) ||
            visibleParticipants[0]
          : visibleParticipants.find((p) => p.participantIdentity === pinnedIdentity) ||
            visibleParticipants.find((p) => p.participantIdentity === spotlightIdentity) ||
            visibleParticipants.find((p) => p.participantIdentity === activeSpeakerIdentity) ||
            visibleParticipants.find((p) => p.participantIdentity !== selfIdentity) ||
            visibleParticipants[0];

    const others = visibleParticipants.filter(
      (p) => p.participantIdentity !== primaryParticipant.participantIdentity
    );

    const isSidebarMode = effectiveLayout === 'sidebar';

    return (
      <div ref={stageRef} className="flex h-full w-full flex-col gap-2.5">
        {(effectiveLayout === 'focus' ||
          effectiveLayout === 'spotlight' ||
          effectiveLayout === 'presentation') && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 px-3 py-1.5 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
              {effectiveLayout === 'spotlight' ? (
                <>
                  <Star className="h-3.5 w-3.5 text-violet-500 fill-violet-500" />
                  Spotlight view: {primaryParticipant.displayName}
                </>
              ) : effectiveLayout === 'presentation' ? (
                <>
                  <MonitorUp className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                  Presentation view (no active screen share — showing {primaryParticipant.displayName})
                </>
              ) : (
                <>
                  <Pin className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                  Focus view locked on {primaryParticipant.displayName}
                </>
              )}
            </span>
            {others.length > 0 && effectiveLayout === 'focus' && onTogglePin && (
              <div className="flex items-center gap-1 overflow-x-auto max-w-full">
                {visibleParticipants.slice(0, 5).map((p) => (
                  <button
                    key={p.participantIdentity}
                    type="button"
                    onClick={() => onTogglePin(p.participantIdentity)}
                    className={cn(
                      'rounded-full px-2 py-0.5 text-[11px] transition-colors cursor-pointer whitespace-nowrap',
                      p.participantIdentity === primaryParticipant.participantIdentity
                        ? 'bg-[var(--accent-primary)] text-white'
                        : 'bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    )}
                  >
                    {p.displayName}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="flex flex-1 min-h-0 flex-col lg:flex-row gap-3">
          <div className="flex-1 min-h-0 flex items-center justify-center">
            {renderTile(primaryParticipant, false)}
          </div>
          {others.length > 0 && (
            <div
              className={cn(
                'flex lg:flex-col gap-2.5 overflow-x-auto lg:overflow-y-auto shrink-0 pb-1 items-center lg:items-stretch',
                isSidebarMode ? 'lg:w-72' : 'lg:w-60'
              )}
            >
              {others.map((p) => {
                const dims = tileDimsMap[p.participantIdentity];
                return (
                  <div
                    key={p.participantIdentity}
                    style={getFilmstripTileStyle(dims, isLargeDesktop)}
                    className="shrink-0 min-w-[110px]"
                  >
                    {renderTile(p, true)}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (effectiveLayout === 'compact') {
    const focusTile =
      visibleParticipants.find((p) => p.participantIdentity === pinnedIdentity) ||
      visibleParticipants.find((p) => p.participantIdentity === spotlightIdentity) ||
      visibleParticipants.find((p) => p.participantIdentity === activeSpeakerIdentity) ||
      visibleParticipants[0];
    const compactOthers = visibleParticipants.filter(
      (p) => p.participantIdentity !== focusTile?.participantIdentity
    );

    return (
      <div ref={stageRef} className="flex h-full w-full flex-col items-center justify-center gap-3 p-2">
        {focusTile && (
          <div className="w-full max-w-2xl flex-1 max-h-[68vh] min-h-0">
            {renderTile(focusTile, false)}
          </div>
        )}
        {compactOthers.length > 0 && (
          <div className="flex w-full max-w-3xl gap-2 overflow-x-auto pb-1 justify-start sm:justify-center shrink-0">
            {compactOthers.map((p) => (
              <div key={p.participantIdentity} className="w-36 aspect-video shrink-0">
                {renderTile(p, true)}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // Adaptive Responsive Gallery Grid
  const { cols, rows } = computeGridShape(
    visibleParticipants.length,
    stageSize.width,
    stageSize.height
  );

  return (
    <div ref={stageRef} className="relative h-full w-full flex flex-col">
      {isSelfPresenting && floatingScreenShare && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--accent-soft)] px-3 py-1.5 text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium text-[var(--accent-primary)]">
            <MonitorUp className="h-3.5 w-3.5" />
            Screen share minimized to floating preview
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="secondary"
              className="h-7 text-xs"
              onClick={() => onToggleFloatingScreenShare?.(false)}
            >
              <Maximize2 className="h-3 w-3" />
              Expand presentation
            </Button>
            <Button
              size="sm"
              variant="destructive"
              className="h-7 text-xs"
              onClick={onStopPresenting}
            >
              Stop sharing
            </Button>
          </div>
        </div>
      )}

      <div
        style={{
          gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
        }}
        className={cn(
          'grid flex-1 min-h-0 w-full gap-3',
          visibleParticipants.length === 1 && 'max-w-5xl mx-auto'
        )}
      >
        {visibleParticipants.map((p) => (
          <div key={p.participantIdentity} className="min-h-0 min-w-0">
            {renderTile(p, visibleParticipants.length > 4)}
          </div>
        ))}
      </div>
    </div>
  );
}
