import {
  Track,
  VideoPresets,
  VideoQuality,
  supportsAudioOutputSelection,
} from 'livekit-client';
import {
  BackgroundProcessor,
  supportsBackgroundProcessors,
} from '@livekit/track-processors';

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
  if (sinkId && typeof ctx.setSinkId === 'function') {
    await ctx.setSinkId(sinkId);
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

let sharedBgProcessor = null;

export async function applyVideoBackgroundEffect(localVideoTrack, effect, virtualBgId) {
  if (!localVideoTrack) return { supported: false };
  if (!supportsBackgroundProcessors()) {
    return { supported: false, reason: 'Background effects are not supported in this browser.' };
  }

  const bgItem = VIRTUAL_BACKGROUNDS.find((b) => b.id === virtualBgId) || VIRTUAL_BACKGROUNDS[0];

  if (effect === 'none') {
    if (localVideoTrack.getProcessor()) {
      await localVideoTrack.stopProcessor();
    }
    sharedBgProcessor = null;
    return { supported: true, active: 'none' };
  }

  const targetOptions =
    effect === 'blur'
      ? { mode: 'background-blur', blurRadius: 12 }
      : { mode: 'virtual-background', imagePath: bgItem.url };

  if (!localVideoTrack.getProcessor() || !sharedBgProcessor) {
    sharedBgProcessor = BackgroundProcessor({
      ...targetOptions,
      maskBlending: 'alpha',
    });
    await localVideoTrack.setProcessor(sharedBgProcessor);
  } else {
    await sharedBgProcessor.switchTo(targetOptions);
  }

  return { supported: true, active: effect };
}

export async function applyLocalVideoQuality(room, prefs) {
  if (!room?.localParticipant) return null;
  if (prefs.preferredCamId) {
    try {
      await room.switchActiveDevice('videoinput', prefs.preferredCamId);
    } catch {
      // Fallback to track.restartTrack below
    }
  }
  const pub = room.localParticipant.getTrackPublication(Track.Source.Camera);
  const track = pub?.videoTrack;
  if (!track) return null;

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

  await track.restartTrack({
    deviceId: prefs.preferredCamId || undefined,
    resolution: {
      width: targetWidth,
      height: targetHeight,
      frameRate: effectiveFps,
    },
  });

  // Apply real RTCRtpSender encoding & degradationPreference constraints
  const sender = track.sender;
  if (sender && typeof sender.getParameters === 'function') {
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
      // Update highest encoding layer or single encoding
      const top = params.encodings[params.encodings.length - 1];
      top.maxBitrate = capBitrate;
      top.maxFramerate = effectiveFps;
    }
    try {
      await sender.setParameters(params);
    } catch {
      // Some browsers restrict changing parameters on simulcast layers dynamically
    }
  }

  return { targetWidth, targetHeight, effectiveFps };
}

export function applyRemoteQualityPreferences(room, prefs) {
  if (!room) return;
  const presetCfg = VIDEO_QUALITY_PRESETS[prefs.videoQuality] || VIDEO_QUALITY_PRESETS.auto;
  const targetQuality = prefs.bandwidthSaver ? VideoQuality.LOW : presetCfg.remoteQuality;

  for (const participant of room.remoteParticipants.values()) {
    const camPub = participant.getTrackPublication(Track.Source.Camera);
    if (camPub) {
      camPub.setVideoQuality(targetQuality);
    }
  }
}

export async function applyLocalAudioSettings(room, prefs) {
  if (!room?.localParticipant) return;
  if (prefs.preferredMicId) {
    try {
      await room.switchActiveDevice('audioinput', prefs.preferredMicId);
    } catch {
      // Fallback to restartTrack
    }
  }
  const pub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
  const track = pub?.audioTrack;
  if (track) {
    await track.restartTrack({
      deviceId: prefs.preferredMicId || undefined,
      noiseSuppression: prefs.originalSound ? false : prefs.noiseSuppression,
      echoCancellation: prefs.originalSound ? false : prefs.echoCancellation,
      autoGainControl: prefs.originalSound ? false : prefs.autoGainControl,
    });
  }
  if (prefs.preferredSpeakerId && supportsAudioOutputSelection()) {
    try {
      await room.switchActiveDevice('audiooutput', prefs.preferredSpeakerId);
    } catch {
      // ignore if output switching rejected
    }
  }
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
