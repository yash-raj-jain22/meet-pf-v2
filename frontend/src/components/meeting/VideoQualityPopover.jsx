import React, { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Track } from 'livekit-client';
import { Activity, AlertTriangle, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { updateMediaPrefs } from '@/store/mediaPrefsSlice';
import {
  VIDEO_QUALITY_PRESETS,
  VIRTUAL_BACKGROUNDS,
  applyLocalVideoQuality,
  applyRemoteQualityPreferences,
  applyVideoBackgroundEffect,
  enumerateMediaDevices,
  getMediaCapabilities,
  readVideoDiagnostics,
} from '@/services/mediaEngine';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/surfaces';

export function VideoQualityPopover({ room }) {
  const dispatch = useDispatch();
  const prefs = useSelector((s) => s.mediaPrefs);
  const [cameras, setCameras] = useState([]);
  const [stats, setStats] = useState(null);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const caps = getMediaCapabilities();

  useEffect(() => {
    enumerateMediaDevices()
      .then((d) => setCameras(d.cameras))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!showDiagnostics || !room) return undefined;
    let active = true;
    const poll = () => {
      readVideoDiagnostics(room).then((s) => {
        if (active && s) setStats(s);
      });
    };
    poll();
    const id = setInterval(poll, 2000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [showDiagnostics, room]);

  const applyVideoUpdate = async (patch) => {
    const next = { ...prefs, ...patch };
    dispatch(updateMediaPrefs(patch));
    try {
      await applyLocalVideoQuality(room, next);
      applyRemoteQualityPreferences(room, next);
    } catch (err) {
      toast.error(err?.message || 'Unable to apply video quality setting');
    }
  };

  const handleBackgroundChange = async (effect, virtualId = prefs.virtualBackgroundId) => {
    dispatch(updateMediaPrefs({ backgroundEffect: effect, virtualBackgroundId: virtualId }));
    const track = room?.localParticipant?.getTrackPublication(Track.Source.Camera)?.videoTrack;
    if (track) {
      const res = await applyVideoBackgroundEffect(track, effect, virtualId);
      if (!res.supported && effect !== 'none') {
        toast.error(res.reason || 'Background effects unsupported in this browser');
      }
    }
  };

  return (
    <div className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Video & Quality</h3>
        <Badge variant="accent">
          {VIDEO_QUALITY_PRESETS[prefs.videoQuality]?.label || 'Auto'}
        </Badge>
      </div>

      {/* Real Quality Preset Selector */}
      <div className="space-y-1.5">
        <label className="text-xs font-medium text-[var(--text-secondary)]">
          Send & Receive Quality
        </label>
        <div className="grid grid-cols-1 gap-1.5">
          {Object.values(VIDEO_QUALITY_PRESETS).map((item) => {
            const active = prefs.videoQuality === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => applyVideoUpdate({ videoQuality: item.id })}
                className={`flex items-center justify-between rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                  active
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)] hover:bg-[var(--bg-surface-subtle)]'
                }`}
              >
                <div>
                  <div className="text-xs font-semibold">{item.label}</div>
                  <div className="text-[11px] text-[var(--text-muted)]">{item.description}</div>
                </div>
                {active && (
                  <span className="h-2 w-2 rounded-full bg-[var(--accent-primary)] shrink-0" />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Camera & Frame Rate */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className="space-y-1">
          <label className="text-xs font-medium text-[var(--text-secondary)]">Camera</label>
          <select
            value={prefs.preferredCamId}
            onChange={(e) => applyVideoUpdate({ preferredCamId: e.target.value })}
            className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs"
          >
            <option value="">Default camera</option>
            {cameras.map((c, i) => (
              <option key={c.deviceId || i} value={c.deviceId}>
                {c.label || `Camera ${i + 1}`}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label className="text-xs font-medium text-[var(--text-secondary)]">Frame rate</label>
          <select
            value={prefs.frameRate}
            onChange={(e) => applyVideoUpdate({ frameRate: Number(e.target.value) })}
            className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs"
          >
            <option value={15}>15 fps (Saver)</option>
            <option value={24}>24 fps (Film)</option>
            <option value={30}>30 fps (Smooth)</option>
          </select>
        </div>
      </div>

      {/* Optimization & Aspect */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className="space-y-1">
          <label className="text-xs font-medium text-[var(--text-secondary)]">
            Network optimization
          </label>
          <select
            value={prefs.optimizationMode}
            onChange={(e) => applyVideoUpdate({ optimizationMode: e.target.value })}
            className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs"
          >
            <option value="adaptive">Adaptive (Balanced)</option>
            <option value="prefer_quality">Prefer quality</option>
            <option value="prefer_stability">Prefer stability</option>
          </select>
        </div>

        <div className="space-y-1">
          <label className="text-xs font-medium text-[var(--text-secondary)]">Tile framing</label>
          <select
            value={prefs.aspectRatio}
            onChange={(e) => dispatch(updateMediaPrefs({ aspectRatio: e.target.value }))}
            className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs"
          >
            <option value="cover">Fill frame (16:9)</option>
            <option value="contain">Fit full sensor</option>
          </select>
        </div>
      </div>

      {/* Toggles */}
      <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-3 text-xs">
        <div className="flex items-center justify-between">
          <div>
            <div className="font-medium">Bandwidth saver mode</div>
            <div className="text-[var(--text-muted)]">Caps incoming & outgoing streams</div>
          </div>
          <Switch
            checked={prefs.bandwidthSaver}
            onCheckedChange={(v) => applyVideoUpdate({ bandwidthSaver: v })}
          />
        </div>

        <div className="flex items-center justify-between">
          <span>Mirror my video</span>
          <Switch
            checked={prefs.mirrorVideo}
            onCheckedChange={(v) => dispatch(updateMediaPrefs({ mirrorVideo: v }))}
          />
        </div>

        <div className="flex items-center justify-between">
          <span>Low-light enhancement</span>
          <Switch
            checked={prefs.lowLightEnhance}
            onCheckedChange={(v) => dispatch(updateMediaPrefs({ lowLightEnhance: v }))}
          />
        </div>
      </div>

      {/* Background Effects */}
      <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
            Background effects
          </span>
          {!caps.backgroundEffectsSupported && (
            <span className="text-[11px] text-[var(--text-muted)]">Unsupported browser</span>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => handleBackgroundChange('none')}
            className={`rounded-lg px-2.5 py-1 text-xs border cursor-pointer ${
              prefs.backgroundEffect === 'none'
                ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] font-medium'
                : 'border-[var(--border-subtle)]'
            }`}
          >
            None
          </button>
          <button
            type="button"
            disabled={!caps.backgroundEffectsSupported}
            onClick={() => handleBackgroundChange('blur')}
            className={`rounded-lg px-2.5 py-1 text-xs border cursor-pointer disabled:opacity-40 ${
              prefs.backgroundEffect === 'blur'
                ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] font-medium'
                : 'border-[var(--border-subtle)]'
            }`}
          >
            Blur
          </button>
          {VIRTUAL_BACKGROUNDS.map((bg) => (
            <button
              key={bg.id}
              type="button"
              disabled={!caps.backgroundEffectsSupported}
              onClick={() => handleBackgroundChange('virtual', bg.id)}
              className={`rounded-lg px-2.5 py-1 text-xs border cursor-pointer disabled:opacity-40 ${
                prefs.backgroundEffect === 'virtual' && prefs.virtualBackgroundId === bg.id
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] font-medium'
                  : 'border-[var(--border-subtle)]'
              }`}
            >
              {bg.label}
            </button>
          ))}
        </div>
      </div>

      {/* Live WebRTC Diagnostics */}
      <div className="border-t border-[var(--border-subtle)] pt-3">
        <button
          type="button"
          onClick={() => setShowDiagnostics((v) => !v)}
          className="flex w-full items-center justify-between text-xs font-medium text-[var(--accent-primary)] cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5">
            <Activity className="h-3.5 w-3.5" />
            Video quality diagnostics
          </span>
          <span>{showDiagnostics ? 'Hide' : 'Inspect'}</span>
        </button>

        {showDiagnostics && (
          stats ? (
            <div className="mt-2.5 rounded-xl bg-[var(--bg-surface-subtle)] p-3 text-[11px] space-y-1 font-mono">
              <div>
                Actual: {stats.width || 0}×{stats.height || 0} @ {stats.fps}fps ({stats.codec})
              </div>
              <div>
                Bitrate: {stats.bitrateKbps} kbps · RTT: {stats.rttMs ?? '—'} ms · Loss:{' '}
                {stats.packetLossPct}%
              </div>
              {stats.qualityLimitationReason && stats.qualityLimitationReason !== 'none' && (
                <div className="mt-1 flex items-center gap-1 text-[var(--warning)] font-sans">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  Limited by {stats.qualityLimitationReason} (network/CPU constraint)
                </div>
              )}
            </div>
          ) : (
            <div className="mt-2.5 rounded-xl bg-[var(--bg-surface-subtle)] p-3 text-[11px] text-[var(--text-muted)]">
              WebRTC sender diagnostics appear when connected to a LiveKit room with camera active.
            </div>
          )
        )}
      </div>
    </div>
  );
}
