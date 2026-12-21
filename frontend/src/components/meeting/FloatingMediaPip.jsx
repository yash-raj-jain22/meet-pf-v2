import React, { useEffect, useRef, useState } from 'react';
import { TrackEvent } from 'livekit-client';
import {
  Camera,
  CornerUpLeft,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorUp,
  Move,
  SlidersHorizontal,
  StopCircle,
  VideoOff,
} from 'lucide-react';
import { recoverVideoElementAttachment } from '@/services/mediaEngine';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { cn } from '@/lib/utils';

const SIZE_WIDTHS = {
  sm: 168,
  md: 232,
  lg: 312,
};

function readPipPrefs(meetingCode) {
  try {
    const raw = sessionStorage.getItem(`meridian_pip_${meetingCode}`);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore storage failures
  }
  return {
    corner: 'bottom-right',
    customPos: null,
    sizePreset: 'md',
    minimized: false,
    activeMode: 'self',
  };
}

export function FloatingMediaPip({
  meetingCode,
  containerRef,
  selfParticipant,
  selfVideoTrack,
  mirrorVideo = true,
  lowLightEnhance = false,
  isSelfPresenting = false,
  selfScreenTrack = null,
  floatingScreenShare = false,
  onExpandPresentation,
  onStopScreenShare,
  onLocalCameraRecoveryNeeded = null,
  visible = true,
}) {
  const [state, setState] = useState(() => readPipPrefs(meetingCode));
  const [videoDims, setVideoDims] = useState({ width: 16, height: 9 });
  const [previewHealth, setPreviewHealth] = useState('idle');
  const pipRef = useRef(null);
  const videoElRef = useRef(null);
  const dragOriginRef = useRef(null);
  const stallAttemptsRef = useRef(0);

  useEffect(() => {
    try {
      sessionStorage.setItem(`meridian_pip_${meetingCode}`, JSON.stringify(state));
    } catch {
      // ignore
    }
  }, [meetingCode, state]);

  // Switch cleanly to screen preview when user opts to float screen share
  useEffect(() => {
    if (floatingScreenShare && isSelfPresenting) {
      setState((prev) => ({ ...prev, activeMode: 'screen', minimized: false }));
    } else if (!isSelfPresenting) {
      setState((prev) => (prev.activeMode === 'screen' ? { ...prev, activeMode: 'self' } : prev));
    }
  }, [floatingScreenShare, isSelfPresenting]);

  const showScreenMode = isSelfPresenting && floatingScreenShare && state.activeMode === 'screen';
  const activeTrack = showScreenMode
    ? selfScreenTrack
    : !selfParticipant?.isCameraOff && selfVideoTrack?.mediaStreamTrack?.readyState !== 'ended'
      ? selfVideoTrack
      : null;

  useEffect(() => {
    const el = videoElRef.current;
    if (!el || !activeTrack || state.minimized) {
      setPreviewHealth('idle');
      return undefined;
    }

    stallAttemptsRef.current = 0;
    recoverVideoElementAttachment(activeTrack, el, { forceReattach: true });

    const updateDims = () => {
      const settings = activeTrack.mediaStreamTrack?.getSettings?.() || {};
      const w = el.videoWidth || settings.width || 16;
      const h = el.videoHeight || settings.height || 9;
      if (w > 0 && h > 0) setVideoDims({ width: w, height: h });
      if (el.videoWidth > 0 && el.readyState >= 2 && !el.paused) {
        stallAttemptsRef.current = 0;
        setPreviewHealth('healthy');
      }
    };

    const resumePreview = () => {
      if (activeTrack && el) {
        recoverVideoElementAttachment(activeTrack, el);
        updateDims();
      }
    };

    const handleEnded = () => {
      setPreviewHealth('failed');
      if (!showScreenMode) onLocalCameraRecoveryNeeded?.();
    };

    const handleVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) resumePreview();
    };

    updateDims();
    el.addEventListener('loadedmetadata', updateDims);
    el.addEventListener('playing', updateDims);
    el.addEventListener('resize', updateDims);
    document?.addEventListener?.('visibilitychange', handleVisibility);

    const msTrack = activeTrack.mediaStreamTrack;
    msTrack?.addEventListener?.('unmute', resumePreview);
    msTrack?.addEventListener?.('ended', handleEnded);
    activeTrack.on?.(TrackEvent.Restarted, resumePreview);

    const watchdogId = setInterval(() => {
      if (!el || typeof document === 'undefined' || document.hidden) return;
      const curMs = activeTrack.mediaStreamTrack;
      if (!curMs || curMs.readyState === 'ended') {
        handleEnded();
        return;
      }
      const res = recoverVideoElementAttachment(activeTrack, el);
      if (res.healthy) {
        stallAttemptsRef.current = 0;
        setPreviewHealth('healthy');
        return;
      }
      if (stallAttemptsRef.current >= 3) {
        setPreviewHealth('failed');
        if (!showScreenMode) onLocalCameraRecoveryNeeded?.();
        return;
      }
      stallAttemptsRef.current += 1;
      setPreviewHealth('stalled');
      recoverVideoElementAttachment(activeTrack, el, { forceReattach: true });
    }, 2000);

    return () => {
      clearInterval(watchdogId);
      el.removeEventListener('loadedmetadata', updateDims);
      el.removeEventListener('playing', updateDims);
      el.removeEventListener('resize', updateDims);
      document?.removeEventListener?.('visibilitychange', handleVisibility);
      msTrack?.removeEventListener?.('unmute', resumePreview);
      msTrack?.removeEventListener?.('ended', handleEnded);
      activeTrack.off?.(TrackEvent.Restarted, resumePreview);
      activeTrack.detach(el);
    };
  }, [
    activeTrack,
    activeTrack?.mediaStreamTrack?.id,
    state.minimized,
    showScreenMode,
    onLocalCameraRecoveryNeeded,
  ]);

  // Re-clamp custom coordinates if viewport resizes
  useEffect(() => {
    const clampPosition = () => {
      if (!state.customPos || !containerRef?.current || !pipRef.current) return;
      const bounds = containerRef.current.getBoundingClientRect();
      const box = pipRef.current.getBoundingClientRect();
      const maxX = Math.max(12, bounds.width - box.width - 12);
      const maxY = Math.max(12, bounds.height - box.height - 12);
      const clampedX = Math.min(Math.max(12, state.customPos.x), maxX);
      const clampedY = Math.min(Math.max(12, state.customPos.y), maxY);
      if (clampedX !== state.customPos.x || clampedY !== state.customPos.y) {
        setState((prev) => ({ ...prev, customPos: { x: clampedX, y: clampedY } }));
      }
    };
    window.addEventListener('resize', clampPosition);
    return () => window.removeEventListener('resize', clampPosition);
  }, [state.customPos, containerRef]);

  if (!visible || !selfParticipant) return null;

  const handlePointerDown = (e) => {
    if (e.target.closest('button')) return;
    if (!containerRef?.current || !pipRef.current) return;
    e.preventDefault();

    const containerRect = containerRef.current.getBoundingClientRect();
    const pipRect = pipRef.current.getBoundingClientRect();
    const startLeft = pipRect.left - containerRect.left;
    const startTop = pipRect.top - containerRect.top;

    dragOriginRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      startLeft,
      startTop,
      pipW: pipRect.width,
      pipH: pipRect.height,
      boundsW: containerRect.width,
      boundsH: containerRect.height,
    };

    const onMove = (moveEvent) => {
      const d = dragOriginRef.current;
      if (!d) return;
      const dx = moveEvent.clientX - d.pointerX;
      const dy = moveEvent.clientY - d.pointerY;
      const maxX = Math.max(12, d.boundsW - d.pipW - 12);
      const maxY = Math.max(12, d.boundsH - d.pipH - 12);
      const nextX = Math.min(Math.max(12, d.startLeft + dx), maxX);
      const nextY = Math.min(Math.max(12, d.startTop + dy), maxY);
      setState((prev) => ({ ...prev, customPos: { x: nextX, y: nextY } }));
    };

    const onUp = () => {
      dragOriginRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const cornerClass = {
    'top-left': 'top-3 left-3',
    'top-right': 'top-3 right-3',
    'bottom-left': 'bottom-3 left-3',
    'bottom-right': 'bottom-3 right-3',
  }[state.corner || 'bottom-right'];

  const cycleCorner = () => {
    const order = ['bottom-right', 'bottom-left', 'top-left', 'top-right'];
    const idx = order.indexOf(state.corner || 'bottom-right');
    setState((prev) => ({
      ...prev,
      corner: order[(idx + 1) % order.length],
      customPos: null,
    }));
  };

  const cycleSize = () => {
    const order = ['sm', 'md', 'lg'];
    const idx = order.indexOf(state.sizePreset || 'md');
    setState((prev) => ({ ...prev, sizePreset: order[(idx + 1) % order.length] }));
  };

  if (state.minimized) {
    return (
      <div
        ref={pipRef}
        style={
          state.customPos ? { left: state.customPos.x, top: state.customPos.y } : undefined
        }
        className={cn('absolute z-30', !state.customPos && cornerClass)}
      >
        <button
          type="button"
          onClick={() => setState((prev) => ({ ...prev, minimized: false }))}
          className="flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 px-3 py-1.5 text-xs font-medium shadow-[var(--shadow-md)] backdrop-blur-md hover:bg-[var(--bg-surface-subtle)] cursor-pointer"
        >
          {showScreenMode ? (
            <>
              <MonitorUp className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
              <span>Screen preview</span>
            </>
          ) : (
            <>
              <Camera className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
              <span>Show self view</span>
            </>
          )}
          <Maximize2 className="h-3 w-3 text-[var(--text-muted)]" />
        </button>
      </div>
    );
  }

  const targetWidth = SIZE_WIDTHS[state.sizePreset || 'md'];
  const naturalRatio = Math.max(0.45, Math.min(2.2, videoDims.width / Math.max(1, videoDims.height)));
  const computedAspect = activeTrack ? `${videoDims.width} / ${videoDims.height}` : '16 / 9';
  const clampedWidth = naturalRatio < 0.85 ? Math.round(targetWidth * 0.72) : targetWidth;

  return (
    <div
      ref={pipRef}
      onPointerDown={handlePointerDown}
      data-testid="floating-media-pip"
      style={{
        width: `min(${clampedWidth}px, calc(100vw - 32px))`,
        ...(state.customPos ? { left: state.customPos.x, top: state.customPos.y } : {}),
      }}
      className={cn(
        'group absolute z-30 overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-tile)] shadow-[var(--shadow-lg)] select-none touch-none',
        !state.customPos && cornerClass
      )}
    >
      {/* Top Drag & Control Strip */}
      <div className="flex items-center justify-between gap-1 bg-black/65 px-2.5 py-1.5 text-[11px] text-white backdrop-blur-sm cursor-grab active:cursor-grabbing">
        <div className="flex items-center gap-1.5 min-w-0">
          <Move className="h-3 w-3 text-white/70 shrink-0" />
          {isSelfPresenting && floatingScreenShare ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setState((prev) => ({ ...prev, activeMode: 'screen' }))}
                className={cn(
                  'rounded px-1.5 py-0.5 text-[10px] font-medium cursor-pointer',
                  state.activeMode === 'screen' ? 'bg-[var(--accent-primary)]' : 'hover:bg-white/15'
                )}
              >
                Screen
              </button>
              <button
                type="button"
                onClick={() => setState((prev) => ({ ...prev, activeMode: 'self' }))}
                className={cn(
                  'rounded px-1.5 py-0.5 text-[10px] font-medium cursor-pointer',
                  state.activeMode === 'self' ? 'bg-[var(--accent-primary)]' : 'hover:bg-white/15'
                )}
              >
                You
              </button>
            </div>
          ) : (
            <span className="truncate font-medium">
              {showScreenMode ? 'Sharing screen' : 'You'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={cycleSize}
            title="Resize preview"
            aria-label="Resize floating window"
            className="rounded p-1 hover:bg-white/20 cursor-pointer"
          >
            <SlidersHorizontal className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={cycleCorner}
            title="Move to next corner"
            aria-label="Cycle corner position"
            className="rounded p-1 hover:bg-white/20 cursor-pointer"
          >
            <CornerUpLeft className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => setState((prev) => ({ ...prev, minimized: true }))}
            title="Minimize"
            aria-label="Minimize floating window"
            className="rounded p-1 hover:bg-white/20 cursor-pointer"
          >
            <Minimize2 className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Video / Avatar Body preserving source aspect ratio */}
      <div
        className="relative w-full bg-black flex items-center justify-center overflow-hidden"
        style={{ aspectRatio: computedAspect, maxHeight: '280px' }}
      >
        {activeTrack ? (
          <>
            <video
              ref={videoElRef}
              autoPlay
              muted
              playsInline
              style={
                lowLightEnhance && !showScreenMode
                  ? { filter: 'brightness(1.16) contrast(1.06)' }
                  : undefined
              }
              className={cn(
                'h-full w-full object-contain',
                !showScreenMode && mirrorVideo ? '-scale-x-100' : ''
              )}
            />
            {(previewHealth === 'stalled' || previewHealth === 'failed') && (
              <span className="absolute top-2 left-2 rounded-full bg-black/75 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                {previewHealth === 'failed' ? 'Camera unavailable' : 'Recovering preview...'}
              </span>
            )}
          </>
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-[var(--bg-tile)] py-4">
            <UserAvatar
              name={selfParticipant.displayName}
              avatarUrl={selfParticipant.avatarUrl}
              avatarColor={selfParticipant.avatarColor}
              size="lg"
              className="shadow-sm"
            />
            <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
              <VideoOff className="h-3 w-3" />
              Camera off
            </span>
          </div>
        )}

        {/* Bottom Status & Action Overlay */}
        <div className="absolute inset-x-2 bottom-1.5 flex items-center justify-between gap-1.5 pointer-events-none">
          <span className="inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white">
            {selfParticipant.isMuted ? (
              <MicOff className="h-3 w-3 text-red-400" />
            ) : (
              <Mic className="h-3 w-3 text-emerald-400" />
            )}
            <span className="truncate max-w-[90px]">{selfParticipant.displayName}</span>
          </span>

          {showScreenMode && (
            <div className="flex items-center gap-1 pointer-events-auto">
              <button
                type="button"
                onClick={onExpandPresentation}
                title="Expand screen share"
                className="inline-flex items-center gap-1 rounded-full bg-black/75 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-black cursor-pointer"
              >
                <Maximize2 className="h-2.5 w-2.5" />
                Expand
              </button>
              <button
                type="button"
                onClick={onStopScreenShare}
                title="Stop screen share"
                className="inline-flex items-center gap-1 rounded-full bg-[var(--danger)] px-2 py-0.5 text-[10px] font-medium text-white hover:bg-[var(--danger-hover)] cursor-pointer"
              >
                <StopCircle className="h-2.5 w-2.5" />
                Stop
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
