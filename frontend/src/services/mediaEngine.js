import {
  AudioPresets,
  ConnectionQuality,
  Track,
  VideoPresets,
  VideoQuality,
  createLocalAudioTrack,
  createLocalVideoTrack,
  supportsAudioOutputSelection,
} from 'livekit-client';
import {
  BackgroundProcessor,
  supportsBackgroundProcessors,
} from '@livekit/track-processors';
import {
  buildSafeAudioCaptureOptions,
  buildVideoFallbackChain,
  classifyMediaError,
  getBrowserMediaCapabilities,
  inspectDevicesWithSelection,
  inspectTrackSettingsAndCapabilities,
} from '@/services/deviceDiagnosticsService';

export const VIDEO_QUALITY_PRESETS = {
  auto: {
    id: 'auto',
    label: 'Auto (Adaptive)',
    description: 'Adapts dynamically to network & tile size (up to 720p)',
    preset: VideoPresets.h720,
    maxBitrate: 1_700_000,
    maxFramerate: 30,
    remoteQuality: VideoQuality.HIGH,
  },
  low: {
    id: 'low',
    label: 'Low (180p)',
    description: 'Data saver · 320×180 · 15 fps',
    preset: VideoPresets.h180,
    maxBitrate: 160_000,
    maxFramerate: 15,
    remoteQuality: VideoQuality.LOW,
  },
  standard: {
    id: 'standard',
    label: 'Standard (360p)',
    description: 'Balanced clarity · 640×360 · 24 fps',
    preset: VideoPresets.h360,
    maxBitrate: 450_000,
    maxFramerate: 24,
    remoteQuality: VideoQuality.MEDIUM,
  },
  hd: {
    id: 'hd',
    label: 'HD (720p)',
    description: 'Crisp video · 1280×720 · 30 fps',
    preset: VideoPresets.h720,
    maxBitrate: 1_500_000,
    maxFramerate: 30,
    remoteQuality: VideoQuality.HIGH,
  },
  full_hd: {
    id: 'full_hd',
    label: 'Full HD (1080p)',
    description: 'Maximum detail · 1920×1080 · 30 fps',
    preset: VideoPresets.h1080,
    maxBitrate: 3_000_000,
    maxFramerate: 30,
    remoteQuality: VideoQuality.HIGH,
  },
};

// Built-in CORS-safe virtual background SVG data URLs
export const VIRTUAL_BACKGROUNDS = [
  {
    id: 'studio-blue',
    label: 'Studio Cobalt',
    url: `data:image/svg+xml;utf8,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1E3A8A"/><stop offset="55%" stop-color="#2563EB"/><stop offset="100%" stop-color="#4338CA"/></linearGradient></defs><rect width="1280" height="720" fill="url(#g)"/><circle cx="1020" cy="180" r="220" fill="rgba(255,255,255,0.08)"/><circle cx="240" cy="590" r="280" fill="rgba(255,255,255,0.06)"/></svg>'
    )}`,
  },
  {
    id: 'warm-loft',
    label: 'Warm Studio',
    url: `data:image/svg+xml;utf8,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#27272A"/><stop offset="100%" stop-color="#44403C"/></linearGradient></defs><rect width="1280" height="720" fill="url(#g)"/><rect x="80" y="90" width="380" height="540" rx="24" fill="rgba(255,247,237,0.07)"/><circle cx="960" cy="220" r="180" fill="rgba(251,191,36,0.12)"/></svg>'
    )}`,
  },
  {
    id: 'sage-calm',
    label: 'Calm Sage',
    url: `data:image/svg+xml;utf8,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0F2922"/><stop offset="100%" stop-color="#115E59"/></linearGradient></defs><rect width="1280" height="720" fill="url(#g)"/><circle cx="320" cy="200" r="240" fill="rgba(255,255,255,0.06)"/></svg>'
    )}`,
  },
  {
    id: 'midnight-slate',
    label: 'Midnight Slate',
    url: `data:image/svg+xml;utf8,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0F172A"/><stop offset="100%" stop-color="#1E293B"/></linearGradient></defs><rect width="1280" height="720" fill="url(#g)"/></svg>'
    )}`,
  },
];

export function getMediaCapabilities() {
  return {
    speakerSelectionSupported: supportsAudioOutputSelection(),
    backgroundEffectsSupported: supportsBackgroundProcessors(),
    speechRecognitionSupported: Boolean(
      window.SpeechRecognition || window.webkitSpeechRecognition
    ),
    screenShareSupported: Boolean(navigator.mediaDevices?.getDisplayMedia),
    pictureInPictureSupported: Boolean(document.pictureInPictureEnabled),
  };
}

export async function enumerateMediaDevices() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return {
    microphones: devices.filter((d) => d.kind === 'audioinput'),
    cameras: devices.filter((d) => d.kind === 'videoinput'),
    speakers: devices.filter((d) => d.kind === 'audiooutput'),
  };
}

export function createMicLevelMonitor(stream, onLevel) {
  if (!stream || stream.getAudioTracks().length === 0) return () => {};
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return () => {};

  const ctx = new AudioCtx();
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.7;
  source.connect(analyser);

  const data = new Uint8Array(analyser.frequencyBinCount);
  let rafId = null;
  let closed = false;

  const tick = () => {
    if (closed) return;
    analyser.getByteFrequencyData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i += 1) sum += data[i];
    const avg = sum / data.length;
    const normalized = Math.min(100, Math.round((avg / 90) * 100));
    onLevel(normalized);
    rafId = requestAnimationFrame(tick);
  };
  tick();

  return () => {
    closed = true;
    if (rafId) cancelAnimationFrame(rafId);
    try {
      source.disconnect();
      ctx.close();
    } catch {
      // ignore cleanup error
    }
  };
}

export async function playSpeakerTestTone(sinkId = '') {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) throw new Error('Web Audio API unsupported in this browser');

  const ctx = new AudioCtx();
  if (ctx.state === 'suspended') {
    await ctx.resume().catch(() => {});
  }
  if (sinkId && typeof ctx.setSinkId === 'function') {
    try {
      await ctx.setSinkId(sinkId);
    } catch {
      // Fall back to default audio output if the selected speaker was unplugged
    }
  }

  const now = ctx.currentTime;
  const notes = [523.25, 659.25, 783.99]; // C5 - E5 - G5 soft pleasant chime

  notes.forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now + idx * 0.14);
    gain.gain.setValueAtTime(0.001, now + idx * 0.14);
    gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.14 + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.36);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + idx * 0.14);
    osc.stop(now + idx * 0.14 + 0.38);
  });

  setTimeout(() => {
    ctx.close().catch(() => {});
  }, 1200);
}

export function recoverVideoElementAttachment(track, el, { forceReattach = false } = {}) {
  if (!track || !el) return { attached: false, healthy: false };
  const msTrack = track.mediaStreamTrack;
  if (!msTrack || msTrack.readyState !== 'live') {
    return { attached: false, healthy: false, ended: msTrack?.readyState === 'ended' };
  }

  const streamTracks =
    el.srcObject && typeof el.srcObject.getVideoTracks === 'function'
      ? el.srcObject.getVideoTracks()
      : [];
  const hasMatchingTrack = streamTracks.some(
    (t) => t.id === msTrack.id && t.readyState === 'live'
  );
  const needsReattach = forceReattach || !hasMatchingTrack || el.readyState === 0;

  if (needsReattach) {
    try {
      track.detach(el);
    } catch {
      // ignore detach errors on unattached elements
    }
    el.muted = true;
    el.playsInline = true;
    track.attach(el);
  }

  if (el.paused) {
    el.play?.().catch(() => {});
  }

  return {
    attached: true,
    reattached: needsReattach,
    healthy: Boolean(el.srcObject && el.videoWidth > 0 && el.readyState >= 2 && !el.paused),
  };
}

function resyncAttachedVideoElements(track) {
  if (!track) return;
  const elements = Array.isArray(track.attachedElements) ? [...track.attachedElements] : [];
  for (const el of elements) {
    recoverVideoElementAttachment(track, el, { forceReattach: true });
  }
}

export async function applyVideoBackgroundEffect(
  localVideoTrack,
  effect,
  virtualBgId,
  blurIntensity = 14
) {
  if (!localVideoTrack) return { supported: false };
  if (!supportsBackgroundProcessors()) {
    return { supported: false, reason: 'Background effects are not supported in this browser.' };
  }

  const clampedBlur = Math.max(4, Math.min(30, Number(blurIntensity) || 14));
  const bgItem = VIRTUAL_BACKGROUNDS.find((b) => b.id === virtualBgId) || VIRTUAL_BACKGROUNDS[0];
  const existingProc = localVideoTrack.getProcessor?.();

  if (effect === 'none') {
    if (existingProc) {
      await localVideoTrack.stopProcessor().catch(() => {});
      resyncAttachedVideoElements(localVideoTrack);
    }
    return { supported: true, active: 'none' };
  }

  const targetOptions =
    effect === 'blur'
      ? {
          blurRadius: clampedBlur,
          maskBlending: 'alpha',
          alphaRange: [0.18, 0.86],
          temporalSmoothing: true,
        }
      : {
          imagePath: bgItem.url,
          maskBlending: 'alpha',
          alphaRange: [0.18, 0.86],
          temporalSmoothing: true,
        };

  if (existingProc && typeof existingProc.switchTo === 'function') {
    try {
      await existingProc.switchTo(targetOptions);
      if (typeof existingProc.transformer?.update === 'function') {
        await existingProc.transformer.update(targetOptions);
      }
      resyncAttachedVideoElements(localVideoTrack);
      return { supported: true, active: effect, blurIntensity: clampedBlur };
    } catch {
      await localVideoTrack.stopProcessor().catch(() => {});
    }
  }

  for (const delegate of ['GPU', 'CPU']) {
    try {
      const freshProcessor = BackgroundProcessor({
        ...targetOptions,
        segmenterOptions: { delegate },
      });
      await localVideoTrack.setProcessor(freshProcessor);
      resyncAttachedVideoElements(localVideoTrack);
      return { supported: true, active: effect, blurIntensity: clampedBlur, delegate };
    } catch (err) {
      await localVideoTrack.stopProcessor().catch(() => {});
      if (delegate === 'CPU') {
        resyncAttachedVideoElements(localVideoTrack);
        return {
          supported: false,
          reason: err?.message || 'Background processor could not initialize cleanly.',
        };
      }
    }
  }

  return { supported: false, reason: 'Background processor could not initialize cleanly.' };
}

function resolveTargetQuality(prefs = {}) {
  const presetCfg = VIDEO_QUALITY_PRESETS[prefs.videoQuality] || VIDEO_QUALITY_PRESETS.auto;
  const effectiveFps = prefs.bandwidthSaver
    ? Math.min(15, prefs.frameRate || presetCfg.maxFramerate)
    : prefs.frameRate || presetCfg.maxFramerate;
  const targetWidth = prefs.bandwidthSaver
    ? Math.min(640, presetCfg.preset.width)
    : presetCfg.preset.width;
  const targetHeight = prefs.bandwidthSaver
    ? Math.min(360, presetCfg.preset.height)
    : presetCfg.preset.height;
  return { presetCfg, effectiveFps, targetWidth, targetHeight };
}

async function applySenderEncodingConstraints(track, prefs, presetCfg, effectiveFps) {
  const sender = track?.sender;
  if (!sender || typeof sender.getParameters !== 'function') return;
  try {
    const params = sender.getParameters();
    params.degradationPreference =
      prefs.optimizationMode === 'prefer_quality'
        ? 'maintain-resolution'
        : prefs.optimizationMode === 'prefer_stability'
          ? 'maintain-framerate'
          : 'balanced';

    if (Array.isArray(params.encodings) && params.encodings.length > 0) {
      const capBitrate = prefs.bandwidthSaver
        ? Math.min(300_000, presetCfg.maxBitrate)
        : presetCfg.maxBitrate;
      const top = params.encodings[params.encodings.length - 1];
      top.maxBitrate = capBitrate;
      top.maxFramerate = effectiveFps;
    }
    await sender.setParameters(params);
  } catch {
    // Some browsers restrict changing parameters on simulcast layers dynamically
  }
}

export async function resolveAvailableDeviceId(preferredId, kind = 'audioinput') {
  if (!preferredId) return { deviceId: '', missingPreferred: false };
  const devInfo = await inspectDevicesWithSelection({
    preferredMicId: kind === 'audioinput' ? preferredId : '',
    preferredCamId: kind === 'videoinput' ? preferredId : '',
  });
  const list = kind === 'audioinput' ? devInfo.microphones : devInfo.cameras;
  const exists = list.some((d) => d.deviceId === preferredId);
  return {
    deviceId: exists ? preferredId : '',
    missingPreferred: Boolean(preferredId && !exists),
  };
}

export async function createPreJoinAudioTrackSafe(prefs = {}) {
  const { deviceId, missingPreferred } = await resolveAvailableDeviceId(
    prefs.preferredMicId,
    'audioinput'
  );
  const attempts = [
    buildSafeAudioCaptureOptions(prefs, { deviceId: deviceId || undefined }),
    ...(deviceId ? [buildSafeAudioCaptureOptions(prefs, { deviceId: undefined })] : []),
    {},
  ];

  let lastErr = null;
  for (let i = 0; i < attempts.length; i += 1) {
    try {
      const track = await createLocalAudioTrack(attempts[i]);
      return {
        track,
        fallbackUsed: i > 0 || missingPreferred,
        missingPreferred,
      };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

export async function createPreJoinVideoTrackSafe(prefs = {}) {
  const { deviceId, missingPreferred } = await resolveAvailableDeviceId(
    prefs.preferredCamId,
    'videoinput'
  );
  const { effectiveFps, targetWidth, targetHeight } = resolveTargetQuality(prefs);
  const chain = buildVideoFallbackChain(
    { width: targetWidth, height: targetHeight, frameRate: effectiveFps },
    effectiveFps,
    { deviceId: deviceId || undefined }
  );

  let lastErr = null;
  for (let i = 0; i < chain.length; i += 1) {
    try {
      const track = await createLocalVideoTrack(chain[i]);
      const actual = inspectTrackSettingsAndCapabilities(track.mediaStreamTrack);
      return {
        track,
        actual,
        fallbackUsed: i > 0 || missingPreferred,
        missingPreferred,
      };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

export async function applyLocalVideoQuality(room, prefs, { deviceIdOverride } = {}) {
  if (!room?.localParticipant) return null;
  const pub = room.localParticipant.getTrackPublication(Track.Source.Camera);
  const track = pub?.videoTrack;
  if (!track) return null;

  const { deviceId, missingPreferred } = await resolveAvailableDeviceId(
    deviceIdOverride !== undefined ? deviceIdOverride : prefs.preferredCamId,
    'videoinput'
  );
  const { presetCfg, effectiveFps, targetWidth, targetHeight } = resolveTargetQuality(prefs);
  const chain = buildVideoFallbackChain(
    { width: targetWidth, height: targetHeight, frameRate: effectiveFps },
    effectiveFps,
    { deviceId: deviceId || undefined }
  );

  let lastErr = null;
  let restarted = false;
  let usedIndex = 0;
  for (let i = 0; i < chain.length; i += 1) {
    try {
      await track.restartTrack(chain[i]);
      restarted = true;
      usedIndex = i;
      break;
    } catch (err) {
      lastErr = err;
    }
  }

  if (!restarted) {
    throw lastErr || new Error('Camera could not be reconfigured');
  }

  await applySenderEncodingConstraints(track, prefs, presetCfg, effectiveFps);
  const actual = inspectTrackSettingsAndCapabilities(track.mediaStreamTrack);

  return {
    targetWidth,
    targetHeight,
    effectiveFps,
    actual,
    fallbackUsed: usedIndex > 0 || missingPreferred,
    missingPreferred,
  };
}

export async function enableLocalCameraSafe(room, prefs = {}, { deviceIdOverride } = {}) {
  if (!room?.localParticipant) {
    throw new Error('Meeting media room not connected');
  }
  const { deviceId, missingPreferred } = await resolveAvailableDeviceId(
    deviceIdOverride !== undefined ? deviceIdOverride : prefs.preferredCamId,
    'videoinput'
  );
  const { presetCfg, effectiveFps, targetWidth, targetHeight } = resolveTargetQuality(prefs);
  const existingPub = room.localParticipant.getTrackPublication(Track.Source.Camera);

  if (
    existingPub?.videoTrack &&
    existingPub.videoTrack.mediaStreamTrack?.readyState === 'live'
  ) {
    if (existingPub.isMuted) {
      await room.localParticipant.setCameraEnabled(true);
    }
    const res = await applyLocalVideoQuality(room, prefs, { deviceIdOverride: deviceId });
    return {
      publication: room.localParticipant.getTrackPublication(Track.Source.Camera),
      ...res,
      missingPreferred: missingPreferred || res?.missingPreferred,
    };
  }

  const chain = buildVideoFallbackChain(
    { width: targetWidth, height: targetHeight, frameRate: effectiveFps },
    effectiveFps,
    { deviceId: deviceId || undefined }
  );

  let lastErr = null;
  let enabled = false;
  let usedIndex = 0;
  for (let i = 0; i < chain.length; i += 1) {
    try {
      const pub = await room.localParticipant.setCameraEnabled(true, chain[i]);
      const checkPub = pub || room.localParticipant.getTrackPublication(Track.Source.Camera);
      if (!checkPub || !checkPub.track || checkPub.isMuted) {
        throw new Error('Camera track failed to publish');
      }
      enabled = true;
      usedIndex = i;
      break;
    } catch (err) {
      lastErr = err;
    }
  }

  if (!enabled) {
    throw lastErr || room.localParticipant.lastCameraError || new Error('Unable to enable camera');
  }

  const finalPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
  if (finalPub?.videoTrack) {
    await applySenderEncodingConstraints(finalPub.videoTrack, prefs, presetCfg, effectiveFps);
  }
  const actual = inspectTrackSettingsAndCapabilities(finalPub?.videoTrack?.mediaStreamTrack);
  return {
    publication: finalPub,
    actual,
    fallbackUsed: usedIndex > 0 || missingPreferred,
    missingPreferred,
  };
}

export function applyRemoteQualityPreferences(room, prefs = {}, focusContext = {}) {
  if (!room) return;
  const presetCfg = VIDEO_QUALITY_PRESETS[prefs.videoQuality] || VIDEO_QUALITY_PRESETS.auto;
  const explicitOverride = Boolean(prefs.bandwidthSaver || (prefs.videoQuality && prefs.videoQuality !== 'auto'));
  const localQuality = room.localParticipant?.connectionQuality;
  const weakNetwork =
    localQuality === ConnectionQuality.Poor || localQuality === ConnectionQuality.Lost;

  const { pinnedIdentity = '', spotlightIdentity = '', activeSpeakerIdentity = '' } = focusContext;
  const prioritySet = new Set([pinnedIdentity, spotlightIdentity, activeSpeakerIdentity].filter(Boolean));

  for (const participant of room.remoteParticipants.values()) {
    const camPub = participant.getTrackPublication(Track.Source.Camera);
    if (!camPub || typeof camPub.setVideoQuality !== 'function') continue;

    let targetQuality = null;
    if (prefs.bandwidthSaver) {
      targetQuality = prioritySet.has(participant.identity) ? VideoQuality.MEDIUM : VideoQuality.LOW;
    } else if (weakNetwork) {
      targetQuality = prioritySet.has(participant.identity) ? VideoQuality.MEDIUM : VideoQuality.LOW;
    } else if (explicitOverride) {
      targetQuality = presetCfg.remoteQuality;
    } else if (prioritySet.size > 0) {
      targetQuality = prioritySet.has(participant.identity) ? VideoQuality.HIGH : VideoQuality.MEDIUM;
    }

    if (targetQuality !== null) {
      try {
        camPub.setVideoQuality(targetQuality);
      } catch {
        // ignore if simulcast layers aren't exposed yet
      }
    }
  }
}

export async function adaptMediaToNetworkQuality(room, quality, prefs = {}, focusContext = {}) {
  if (!room?.localParticipant) return;
  applyRemoteQualityPreferences(room, prefs, focusContext);

  const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
  const camTrack = camPub?.videoTrack;
  const sender = camTrack?.sender;
  if (!sender || typeof sender.getParameters !== 'function') return;

  try {
    const params = sender.getParameters();
    const isWeak = quality === ConnectionQuality.Poor || quality === ConnectionQuality.Lost;
    const presetCfg = VIDEO_QUALITY_PRESETS[prefs.videoQuality] || VIDEO_QUALITY_PRESETS.auto;
    const baseBitrate = prefs.bandwidthSaver
      ? Math.min(300_000, presetCfg.maxBitrate)
      : presetCfg.maxBitrate;
    const baseFps = prefs.bandwidthSaver
      ? Math.min(15, prefs.frameRate || presetCfg.maxFramerate)
      : prefs.frameRate || presetCfg.maxFramerate;

    if (Array.isArray(params.encodings) && params.encodings.length > 0) {
      const top = params.encodings[params.encodings.length - 1];
      // Protect microphone audio first when network degrades
      top.maxBitrate = isWeak ? Math.min(240_000, baseBitrate) : baseBitrate;
      top.maxFramerate = isWeak ? Math.min(15, baseFps) : baseFps;
      params.degradationPreference = isWeak ? 'maintain-framerate' : 'balanced';
      await sender.setParameters(params);
    }
  } catch {
    // non-fatal if browser locks sender encoding parameters
  }
}

/**
 * Lightweight real-time Web Audio voice-band noise reducer for "strong" mode:
 * high-pass strips HVAC/fan/traffic rumble (<95Hz), gentle low-pass tames harsh key clicks,
 * and an adaptive RMS expander softens idle room noise without chopping speech syllables.
 */
class VoiceNoiseProcessor {
  constructor() {
    this.name = 'meridian-voice-noise-filter';
    this.processedTrack = undefined;
    this._source = null;
    this._dest = null;
    this._timer = null;
    this._ownedCtx = null;
  }

  async init({ track, audioContext }) {
    this._cleanupNodes();
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = audioContext || (AudioCtx ? new AudioCtx() : null);
    if (!ctx) {
      this.processedTrack = track;
      return;
    }
    if (!audioContext) this._ownedCtx = ctx;
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }

    const src = ctx.createMediaStreamSource(new MediaStream([track]));
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 95;
    hp.Q.value = 0.7;

    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 2200;
    presence.Q.value = 0.8;
    presence.gain.value = 1.5;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 7800;
    lp.Q.value = 0.6;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -24;
    comp.knee.value = 18;
    comp.ratio.value = 3;
    comp.attack.value = 0.005;
    comp.release.value = 0.15;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    const samples = new Float32Array(analyser.fftSize);

    const gateGain = ctx.createGain();
    gateGain.gain.value = 1.0;

    const dest = ctx.createMediaStreamDestination();

    src.connect(hp);
    hp.connect(presence);
    presence.connect(lp);
    lp.connect(analyser);
    analyser.connect(gateGain);
    gateGain.connect(comp);
    comp.connect(dest);

    let noiseFloor = 0.006;
    let smoothedGain = 1.0;
    this._timer = setInterval(() => {
      if (!ctx || ctx.state === 'closed') return;
      if (typeof analyser.getFloatTimeDomainData === 'function') {
        analyser.getFloatTimeDomainData(samples);
        let sumSq = 0;
        for (let i = 0; i < samples.length; i += 1) {
          sumSq += samples[i] * samples[i];
        }
        const rms = Math.sqrt(sumSq / samples.length);
        if (rms < noiseFloor * 1.6) {
          noiseFloor = noiseFloor * 0.94 + rms * 0.06;
        }
        const speechThreshold = Math.max(0.012, noiseFloor * 2.1);
        const targetGain = rms >= speechThreshold ? 1.0 : 0.22;
        const coeff = targetGain > smoothedGain ? 0.55 : 0.12; // fast open, smooth release
        smoothedGain = smoothedGain + (targetGain - smoothedGain) * coeff;
        gateGain.gain.setTargetAtTime(smoothedGain, ctx.currentTime, 0.02);
      }
    }, 25);

    this._source = src;
    this._dest = dest;
    this.processedTrack = dest.stream.getAudioTracks()[0] || track;
  }

  async restart(opts) {
    await this.init(opts);
  }

  _cleanupNodes() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
    try {
      this._source?.disconnect();
    } catch {
      // ignore
    }
    this._source = null;
    this._dest = null;
    if (this._ownedCtx) {
      this._ownedCtx.close().catch(() => {});
      this._ownedCtx = null;
    }
  }

  async destroy() {
    this._cleanupNodes();
    this.processedTrack = undefined;
  }
}

export async function applyAudioNoiseProcessor(audioTrack, prefs = {}) {
  if (!audioTrack || typeof audioTrack.setProcessor !== 'function') return;
  const level = prefs.noiseSuppressionLevel || (prefs.noiseSuppression === false ? 'off' : 'standard');
  const shouldFilter = !prefs.originalSound && level === 'strong';

  try {
    const existing = audioTrack.getProcessor?.();
    if (shouldFilter) {
      if (!existing || existing.name !== 'meridian-voice-noise-filter') {
        await audioTrack.setProcessor(new VoiceNoiseProcessor());
      }
    } else if (existing) {
      await audioTrack.stopProcessor().catch(() => {});
    }
  } catch {
    await audioTrack.stopProcessor?.().catch(() => {});
  }
}

export async function applyLocalAudioSettings(room, prefs, { deviceIdOverride } = {}) {
  if (!room?.localParticipant) return null;
  const { deviceId, missingPreferred } = await resolveAvailableDeviceId(
    deviceIdOverride !== undefined ? deviceIdOverride : prefs.preferredMicId,
    'audioinput'
  );

  const pub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
  const track = pub?.audioTrack;
  if (track) {
    const attempts = [
      buildSafeAudioCaptureOptions(prefs, { deviceId: deviceId || undefined }),
      ...(deviceId ? [buildSafeAudioCaptureOptions(prefs, { deviceId: undefined })] : []),
    ];
    let lastErr = null;
    let ok = false;
    for (const opts of attempts) {
      try {
        await track.restartTrack(opts);
        ok = true;
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (!ok) {
      throw lastErr || new Error('Unable to apply microphone settings');
    }
    await applyAudioNoiseProcessor(track, prefs);
  }

  if (prefs.preferredSpeakerId && getBrowserMediaCapabilities().sinkIdSupported && supportsAudioOutputSelection()) {
    try {
      await room.switchActiveDevice('audiooutput', prefs.preferredSpeakerId);
    } catch {
      // ignore if output device was removed
    }
  }

  return { missingPreferred };
}

export async function enableLocalMicrophoneSafe(room, prefs = {}, { deviceIdOverride } = {}) {
  if (!room?.localParticipant) {
    throw new Error('Meeting media room not connected');
  }
  const { deviceId, missingPreferred } = await resolveAvailableDeviceId(
    deviceIdOverride !== undefined ? deviceIdOverride : prefs.preferredMicId,
    'audioinput'
  );

  const existingPub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
  if (
    existingPub?.audioTrack &&
    existingPub.audioTrack.mediaStreamTrack?.readyState === 'live'
  ) {
    if (existingPub.isMuted) {
      await room.localParticipant.setMicrophoneEnabled(true);
    }
    await applyLocalAudioSettings(room, prefs, { deviceIdOverride: deviceId });
  } else {
    const publishOpts = {
      audioPreset: prefs.originalSound ? AudioPresets.music : AudioPresets.speech,
      dtx: !prefs.originalSound,
      red: true,
    };
    const attempts = [
      buildSafeAudioCaptureOptions(prefs, { deviceId: deviceId || undefined }),
      buildSafeAudioCaptureOptions(prefs, { deviceId: deviceId || undefined, omitChannelCount: true }),
      ...(deviceId
        ? [buildSafeAudioCaptureOptions(prefs, { deviceId: undefined, omitChannelCount: true })]
        : []),
      {},
    ];
    let lastErr = null;
    let published = false;
    for (const opts of attempts) {
      try {
        const pub = await room.localParticipant.setMicrophoneEnabled(true, opts, publishOpts);
        const checkPub = pub || room.localParticipant.getTrackPublication(Track.Source.Microphone);
        if (!checkPub || !checkPub.track || checkPub.isMuted) {
          throw new Error('Microphone track could not be published');
        }
        published = true;
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (!published) {
      throw lastErr || room.localParticipant.lastMicrophoneError || new Error('Unable to enable microphone');
    }
  }

  if (prefs.preferredSpeakerId && getBrowserMediaCapabilities().sinkIdSupported && supportsAudioOutputSelection()) {
    await room.switchActiveDevice('audiooutput', prefs.preferredSpeakerId).catch(() => {});
  }

  const finalPub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
  if (!finalPub || !finalPub.track || finalPub.track.mediaStreamTrack?.readyState !== 'live') {
    throw Object.assign(new Error('Microphone captured locally, but publishing to the room failed.'), {
      classified: classifyMediaError(new Error('publish failed'), 'audio'),
    });
  }
  await applyAudioNoiseProcessor(finalPub.audioTrack, prefs);
  return { publication: finalPub, missingPreferred };
}

export async function readVideoDiagnostics(room) {
  if (!room?.localParticipant) return null;
  const pub = room.localParticipant.getTrackPublication(Track.Source.Camera);
  const track = pub?.videoTrack;
  const settings = track?.mediaStreamTrack?.getSettings?.() || {};

  let senderStats = {
    codec: 'N/A',
    fps: settings.frameRate ? Math.round(settings.frameRate) : 0,
    bitrateKbps: 0,
    width: settings.width || 0,
    height: settings.height || 0,
    qualityLimitationReason: 'none',
    rttMs: null,
    packetLossPct: 0,
  };

  try {
    if (track?.sender && typeof track.getSenderStats === 'function') {
      const stats = await track.getSenderStats();
      if (stats) {
        senderStats.fps = Math.round(stats.framesPerSecond || senderStats.fps);
        senderStats.width = stats.frameWidth || senderStats.width;
        senderStats.height = stats.frameHeight || senderStats.height;
        senderStats.qualityLimitationReason = stats.qualityLimitationReason || 'none';
        senderStats.codec = stats.mimeType?.split('/')?.[1] || senderStats.codec;
      }
    }
    const engineStats = await room.engine?.pcManager?.publisher?.getStats();
    if (engineStats) {
      engineStats.forEach((report) => {
        if (report.type === 'candidate-pair' && report.state === 'succeeded' && report.currentRoundTripTime) {
          senderStats.rttMs = Math.round(report.currentRoundTripTime * 1000);
        }
        if (report.type === 'remote-inbound-rtp' && report.kind === 'video') {
          const lost = report.packetsLost || 0;
          const received = report.packetsReceived || 1;
          senderStats.packetLossPct = Number(((lost / (lost + received)) * 100).toFixed(1));
        }
      });
    }
    if (track?.currentBitrate) {
      senderStats.bitrateKbps = Math.round(track.currentBitrate / 1000);
    }
  } catch {
    // non-fatal stats read fallback
  }

  return senderStats;
}

export function readTabMediaIntent(meetingCode, fallbackPrefs = {}) {
  const normalizedCode = String(meetingCode || '').toLowerCase();
  if (normalizedCode) {
    try {
      const raw = sessionStorage.getItem(`meridian_tab_media_${normalizedCode}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          micMuted: typeof parsed.micMuted === 'boolean' ? parsed.micMuted : Boolean(fallbackPrefs.micMuted),
          camOff: typeof parsed.camOff === 'boolean' ? parsed.camOff : Boolean(fallbackPrefs.camOff),
        };
      }
    } catch {
      // ignore storage errors
    }
  }
  return {
    micMuted: Boolean(fallbackPrefs.micMuted),
    camOff: Boolean(fallbackPrefs.camOff),
  };
}

export function writeTabMediaIntent(meetingCode, patch = {}) {
  const normalizedCode = String(meetingCode || '').toLowerCase();
  if (!normalizedCode) return;
  try {
    const prev = readTabMediaIntent(normalizedCode, {});
    const next = {
      ...prev,
      ...(patch.micMuted !== undefined ? { micMuted: Boolean(patch.micMuted) } : {}),
      ...(patch.camOff !== undefined ? { camOff: Boolean(patch.camOff) } : {}),
    };
    sessionStorage.setItem(`meridian_tab_media_${normalizedCode}`, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

/**
 * Computes authoritative local media status strictly from LiveKit local publications.
 */
export function readLocalMediaTruth(room) {
  const lp = room?.localParticipant;
  if (!lp) {
    return {
      connected: false,
      hasMicTrack: false,
      hasCamTrack: false,
      hasScreenTrack: false,
      micMuted: true,
      camOff: true,
      screenSharing: false,
      micPub: null,
      camPub: null,
      screenPub: null,
    };
  }

  const micPub = lp.getTrackPublication(Track.Source.Microphone) || null;
  const camPub = lp.getTrackPublication(Track.Source.Camera) || null;
  const screenPub = lp.getTrackPublication(Track.Source.ScreenShare) || null;

  const micLive = Boolean(
    micPub?.track &&
      !micPub.isMuted &&
      micPub.track.mediaStreamTrack?.readyState === 'live'
  );
  const camLive = Boolean(
    camPub?.track &&
      !camPub.isMuted &&
      camPub.track.mediaStreamTrack?.readyState === 'live'
  );
  const screenLive = Boolean(
    screenPub?.track &&
      !screenPub.isMuted &&
      screenPub.track.mediaStreamTrack?.readyState === 'live'
  );

  return {
    connected: true,
    hasMicTrack: Boolean(micPub?.track && micPub.track.mediaStreamTrack?.readyState === 'live'),
    hasCamTrack: Boolean(camPub?.track && camPub.track.mediaStreamTrack?.readyState === 'live'),
    hasScreenTrack: screenLive,
    micMuted: !micLive,
    camOff: !camLive,
    screenSharing: screenLive,
    micPub,
    camPub,
    screenPub,
  };
}
