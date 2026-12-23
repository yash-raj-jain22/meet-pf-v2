import { MediaDeviceFailure, Track } from 'livekit-client';

export function getBrowserMediaCapabilities() {
  const hasNav = typeof navigator !== 'undefined';
  const hasWindow = typeof window !== 'undefined';
  const secureContext = hasWindow ? Boolean(window.isSecureContext) : true;
  const mediaDevicesSupported = Boolean(hasNav && navigator.mediaDevices?.getUserMedia);
  const enumerateSupported = Boolean(hasNav && navigator.mediaDevices?.enumerateDevices);
  const supportedConstraints =
    (hasNav && navigator.mediaDevices?.getSupportedConstraints?.()) || {};

  const sinkIdSupported =
    typeof HTMLMediaElement !== 'undefined' &&
    typeof HTMLMediaElement.prototype?.setSinkId === 'function';

  const getDisplayMediaSupported = Boolean(
    hasNav && navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function'
  );

  const trackProcessorSupported =
    typeof MediaStreamTrackProcessor !== 'undefined' && typeof OffscreenCanvas !== 'undefined';

  return {
    secureContext,
    mediaDevicesSupported,
    enumerateSupported,
    sinkIdSupported,
    getDisplayMediaSupported,
    trackProcessorSupported,
    supportedConstraints: {
      echoCancellation: supportedConstraints.echoCancellation !== false,
      noiseSuppression: supportedConstraints.noiseSuppression !== false,
      autoGainControl: supportedConstraints.autoGainControl !== false,
      width: supportedConstraints.width !== false,
      height: supportedConstraints.height !== false,
      frameRate: supportedConstraints.frameRate !== false,
      facingMode: supportedConstraints.facingMode !== false,
    },
  };
}

export function classifyMediaError(err, kind = 'audio') {
  const caps = getBrowserMediaCapabilities();
  const label = kind === 'video' ? 'camera' : kind === 'playback' ? 'speaker output' : 'microphone';
  const Label = label.charAt(0).toUpperCase() + label.slice(1);

  if (!caps.secureContext) {
    return {
      code: 'INSECURE_CONTEXT',
      kind,
      recoverable: false,
      message: 'HTTPS is required for camera and microphone access.',
      suggestion: 'Open the application over HTTPS (or localhost during local testing).',
    };
  }

  if (!caps.mediaDevicesSupported && kind !== 'playback') {
    return {
      code: 'UNSUPPORTED_BROWSER',
      kind,
      recoverable: false,
      message: `This browser cannot access your ${label}.`,
      suggestion: 'Use a modern Chrome, Edge, Firefox, or Safari release with media permissions enabled.',
    };
  }

  const lkFailure = err ? MediaDeviceFailure.getFailure(err) : null;
  const name = err?.name || '';
  const msg = String(err?.message || '');

  if (
    lkFailure === MediaDeviceFailure.PermissionDenied ||
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    /permission denied|not allowed|blocked by browser/i.test(msg)
  ) {
    if (kind === 'playback') {
      return {
        code: 'AUTOPLAY_BLOCKED',
        kind,
        recoverable: true,
        message: 'Your browser blocked audio playback. Click Enable Audio.',
        suggestion: 'Click "Enable Audio" to allow speaker playback for remote participants.',
      };
    }
    return {
      code: 'PERMISSION_DENIED',
      kind,
      recoverable: true,
      message: `${Label} permission is blocked. Enable it in your browser settings.`,
      suggestion: `Allow ${label} access in your browser site permissions (lock icon) and check OS privacy settings.`,
    };
  }

  if (
    lkFailure === MediaDeviceFailure.NotFound ||
    name === 'NotFoundError' ||
    name === 'DevicesNotFoundError' ||
    /not found|no .* detected|no device/i.test(msg)
  ) {
    return {
      code: 'DEVICE_NOT_FOUND',
      kind,
      recoverable: true,
      message: `No ${label} was detected.`,
      suggestion: `Connect or enable a ${label} in your OS sound/camera settings and refresh devices.`,
    };
  }

  if (
    lkFailure === MediaDeviceFailure.DeviceInUse ||
    name === 'NotReadableError' ||
    name === 'TrackStartError' ||
    /in use|busy|could not start|hardware error/i.test(msg)
  ) {
    return {
      code: 'DEVICE_IN_USE',
      kind,
      recoverable: true,
      message: `Your ${label} is being used by another application.`,
      suggestion: `Close other apps using the ${label}, check OS driver access, or select another device.`,
    };
  }

  if (
    name === 'OverconstrainedError' ||
    name === 'ConstraintNotSatisfiedError' ||
    /overconstrained|constraint|exact device/i.test(msg)
  ) {
    return {
      code: 'OVERCONSTRAINED',
      kind,
      recoverable: true,
      message: `The selected ${label} or quality setting is unavailable.`,
      suggestion: `Switching to an available ${label} and supported settings.`,
    };
  }

  if (name === 'AbortError') {
    return {
      code: 'ABORTED',
      kind,
      recoverable: true,
      message: `Your ${label} could not be initialized.`,
      suggestion: 'Wait a second and try enabling the device again.',
    };
  }

  if (/publish|livekit|not connected|engine|signaling/i.test(msg)) {
    return {
      code: 'PUBLISH_FAILED',
      kind,
      recoverable: true,
      message: `Your ${label} is working locally, but publishing failed.`,
      suggestion: 'Check your network connection or click Reconnect if the meeting connection dropped.',
    };
  }

  return {
    code: 'MEDIA_FAILURE',
    kind,
    recoverable: true,
    message: msg || `Your ${label} could not be initialized.`,
    suggestion: `Verify device connections, browser permissions, and OS ${label} settings.`,
  };
}

export async function queryMediaPermissionState(permissionName) {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return 'unsupported';
  }
  try {
    const status = await navigator.permissions.query({ name: permissionName });
    return status?.state || 'prompt';
  } catch {
    return 'unsupported';
  }
}

export async function queryAllMediaPermissions() {
  const [microphone, camera] = await Promise.all([
    queryMediaPermissionState('microphone'),
    queryMediaPermissionState('camera'),
  ]);
  return { microphone, camera };
}

export async function inspectDevicesWithSelection({
  preferredMicId = '',
  preferredCamId = '',
  preferredSpeakerId = '',
} = {}) {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return {
      microphones: [],
      cameras: [],
      speakers: [],
      hasLabels: false,
      missingPreferredMic: false,
      missingPreferredCam: false,
      missingPreferredSpeaker: false,
      caps: getBrowserMediaCapabilities(),
    };
  }

  const all = await navigator.mediaDevices.enumerateDevices();
  const microphones = all.filter((d) => d.kind === 'audioinput');
  const cameras = all.filter((d) => d.kind === 'videoinput');
  const speakers = all.filter((d) => d.kind === 'audiooutput');
  const hasLabels = all.some((d) => Boolean(d.label));

  const missingPreferredMic = Boolean(
    preferredMicId && !microphones.some((d) => d.deviceId === preferredMicId)
  );
  const missingPreferredCam = Boolean(
    preferredCamId && !cameras.some((d) => d.deviceId === preferredCamId)
  );
  const missingPreferredSpeaker = Boolean(
    preferredSpeakerId && !speakers.some((d) => d.deviceId === preferredSpeakerId)
  );

  return {
    microphones,
    cameras,
    speakers,
    hasLabels,
    missingPreferredMic,
    missingPreferredCam,
    missingPreferredSpeaker,
    caps: getBrowserMediaCapabilities(),
  };
}

export function subscribeDeviceChanges(onChanged) {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.addEventListener) {
    return () => {};
  }
  let timer = null;
  const handler = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      onChanged?.();
    }, 180);
  };
  navigator.mediaDevices.addEventListener('devicechange', handler);
  return () => {
    clearTimeout(timer);
    navigator.mediaDevices?.removeEventListener?.('devicechange', handler);
  };
}

export function inspectTrackSettingsAndCapabilities(mediaStreamTrack) {
  if (!mediaStreamTrack) {
    return {
      live: false,
      readyState: 'none',
      deviceId: '',
      label: '',
      width: null,
      height: null,
      frameRate: null,
      facingMode: '',
      maxWidth: null,
      maxHeight: null,
      maxFrameRate: null,
    };
  }
  const settings = mediaStreamTrack.getSettings?.() || {};
  let cap = {};
  try {
    cap = typeof mediaStreamTrack.getCapabilities === 'function'
      ? mediaStreamTrack.getCapabilities() || {}
      : {};
  } catch {
    cap = {};
  }
  return {
    live: mediaStreamTrack.readyState === 'live',
    readyState: mediaStreamTrack.readyState || 'unknown',
    mutedByOs: Boolean(mediaStreamTrack.muted),
    deviceId: settings.deviceId || '',
    label: mediaStreamTrack.label || '',
    width: settings.width || null,
    height: settings.height || null,
    frameRate: settings.frameRate ? Math.round(settings.frameRate) : null,
    facingMode: settings.facingMode || '',
    echoCancellation: settings.echoCancellation,
    noiseSuppression: settings.noiseSuppression,
    autoGainControl: settings.autoGainControl,
    maxWidth: cap.width?.max || null,
    maxHeight: cap.height?.max || null,
    maxFrameRate: cap.frameRate?.max ? Math.round(cap.frameRate.max) : null,
  };
}

export function buildSafeAudioCaptureOptions(
  prefs = {},
  { deviceId, useExactDevice = false, omitChannelCount = false } = {}
) {
  const { supportedConstraints } = getBrowserMediaCapabilities();
  const resolvedId = deviceId !== undefined ? deviceId : prefs.preferredMicId || undefined;
  const opts = {};

  if (resolvedId) {
    opts.deviceId = useExactDevice ? { exact: resolvedId } : resolvedId;
  }
  if (!omitChannelCount && !prefs.originalSound && supportedConstraints.channelCount !== false) {
    opts.channelCount = 1;
  }
  if (supportedConstraints.echoCancellation) {
    opts.echoCancellation = prefs.originalSound ? false : Boolean(prefs.echoCancellation);
  }
  const resolvedNoiseLevel =
    prefs.noiseSuppressionLevel || (prefs.noiseSuppression === false ? 'off' : 'standard');
  if (supportedConstraints.noiseSuppression) {
    opts.noiseSuppression = prefs.originalSound ? false : resolvedNoiseLevel !== 'off';
  }
  if (supportedConstraints.autoGainControl) {
    opts.autoGainControl = prefs.originalSound ? false : Boolean(prefs.autoGainControl);
  }
  return opts;
}

export function buildVideoFallbackChain(presetResolution, targetFps = 30, { deviceId } = {}) {
  const targetW = presetResolution?.width || 1280;
  const targetH = presetResolution?.height || 720;
  const fps = targetFps || presetResolution?.frameRate || 30;
  const devPart = deviceId ? { deviceId } : {};

  const steps = [
    { ...devPart, resolution: { width: targetW, height: targetH, frameRate: fps } },
  ];
  if (targetW > 1280 || targetH > 720) {
    steps.push({ ...devPart, resolution: { width: 1280, height: 720, frameRate: Math.min(fps, 30) } });
  }
  if (targetW > 640 || targetH > 360) {
    steps.push({ ...devPart, resolution: { width: 640, height: 360, frameRate: Math.min(fps, 24) } });
  }
  steps.push({ ...devPart });
  if (deviceId) {
    steps.push({ resolution: { width: 1280, height: 720, frameRate: Math.min(fps, 30) } });
    steps.push({});
  }
  return steps;
}

export async function extractLiveKitStats(room) {
  if (!room?.localParticipant) {
    return { rttMs: null, packetLossPct: null, bitrateKbps: null };
  }

  let rttMs = null;
  let jitterMs = null;
  let availableOutgoingKbps = null;
  let availableIncomingKbps = null;
  let packetsSent = 0;
  let packetsLost = 0;
  let audioPacketsSent = 0;
  let audioPacketsLost = 0;
  let videoFps = null;

  const tracks = [
    room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track,
    room.localParticipant.getTrackPublication(Track.Source.Camera)?.track,
  ].filter(Boolean);

  for (const track of tracks) {
    try {
      if (typeof track.getRTCStatsReport === 'function') {
        const report = await track.getRTCStatsReport();
        if (report) {
          report.forEach((stat) => {
            if (stat.type === 'candidate-pair' && stat.state === 'succeeded') {
              if (typeof stat.currentRoundTripTime === 'number') {
                rttMs = Math.round(stat.currentRoundTripTime * 1000);
              }
              if (typeof stat.availableOutgoingBitrate === 'number') {
                availableOutgoingKbps = Math.round(stat.availableOutgoingBitrate / 1000);
              }
              if (typeof stat.availableIncomingBitrate === 'number') {
                availableIncomingKbps = Math.round(stat.availableIncomingBitrate / 1000);
              }
            }
            if (stat.type === 'remote-inbound-rtp') {
              if (typeof stat.roundTripTime === 'number' && rttMs === null) {
                rttMs = Math.round(stat.roundTripTime * 1000);
              }
              if (typeof stat.jitter === 'number' && stat.kind === 'audio') {
                jitterMs = Math.round(stat.jitter * 1000);
              }
              if (typeof stat.packetsLost === 'number') {
                packetsLost += Math.max(0, stat.packetsLost);
                if (stat.kind === 'audio') audioPacketsLost += Math.max(0, stat.packetsLost);
              }
            }
            if (stat.type === 'outbound-rtp') {
              if (typeof stat.packetsSent === 'number') {
                packetsSent += stat.packetsSent;
                if (stat.kind === 'audio') audioPacketsSent += stat.packetsSent;
              }
              if (stat.kind === 'video' && typeof stat.framesPerSecond === 'number') {
                videoFps = Math.round(stat.framesPerSecond);
              }
            }
          });
        }
      }
    } catch {
      // Ignore stats error when track is closing or transitional
    }
  }

  const totalPackets = packetsSent + packetsLost;
  const packetLossPct = totalPackets > 0 ? Number(((packetsLost / totalPackets) * 100).toFixed(2)) : null;
  const totalAudioPackets = audioPacketsSent + audioPacketsLost;
  const audioPacketLossPct =
    totalAudioPackets > 0 ? Number(((audioPacketsLost / totalAudioPackets) * 100).toFixed(2)) : null;

  return {
    rttMs,
    jitterMs,
    packetLossPct,
    audioPacketLossPct,
    availableOutgoingKbps,
    availableIncomingKbps,
    reportedFps: videoFps,
  };
}

export async function collectUnifiedMediaDiagnostics({
  room = null,
  prefs = {},
  localAudioTrack = null,
  localVideoTrack = null,
  socketConnected = true,
  remoteAudioBlocked = false,
  audioError = null,
  videoError = null,
  liveInputLevel = null,
} = {}) {
  const [permissions, devInfo, rtcStats] = await Promise.all([
    queryAllMediaPermissions(),
    inspectDevicesWithSelection({
      preferredMicId: prefs.preferredMicId,
      preferredCamId: prefs.preferredCamId,
      preferredSpeakerId: prefs.preferredSpeakerId,
    }),
    extractLiveKitStats(room),
  ]);

  const micPub = room?.localParticipant?.getTrackPublication(Track.Source.Microphone) || null;
  const camPub = room?.localParticipant?.getTrackPublication(Track.Source.Camera) || null;

  const activeAudioTrack = micPub?.track || localAudioTrack || null;
  const activeVideoTrack = camPub?.track || localVideoTrack || null;

  const audioTrackInfo = inspectTrackSettingsAndCapabilities(activeAudioTrack?.mediaStreamTrack);
  const videoTrackInfo = inspectTrackSettingsAndCapabilities(activeVideoTrack?.mediaStreamTrack);

  const selectedMicObj = devInfo.microphones.find(
    (d) => d.deviceId && d.deviceId === (audioTrackInfo.deviceId || prefs.preferredMicId)
  );
  const selectedCamObj = devInfo.cameras.find(
    (d) => d.deviceId && d.deviceId === (videoTrackInfo.deviceId || prefs.preferredCamId)
  );
  const selectedSpeakerObj = devInfo.speakers.find(
    (d) => d.deviceId && d.deviceId === prefs.preferredSpeakerId
  );

  const issues = [];
  if (!devInfo.caps.secureContext) {
    issues.push(classifyMediaError(new Error('insecure'), 'audio'));
  }
  if (permissions.microphone === 'denied') {
    issues.push(classifyMediaError({ name: 'NotAllowedError' }, 'audio'));
  } else if (devInfo.microphones.length === 0) {
    issues.push(classifyMediaError({ name: 'NotFoundError' }, 'audio'));
  } else if (devInfo.missingPreferredMic) {
    issues.push({
      code: 'SAVED_MIC_MISSING',
      kind: 'audio',
      recoverable: true,
      message: 'Your saved microphone is unplugged or unavailable.',
      suggestion: 'Select an available microphone or use System default.',
    });
  }
  if (audioError) {
    issues.push(typeof audioError === 'string' ? classifyMediaError(new Error(audioError), 'audio') : audioError);
  }
  if (remoteAudioBlocked) {
    issues.push(classifyMediaError({ name: 'NotAllowedError' }, 'playback'));
  }

  if (permissions.camera === 'denied') {
    issues.push(classifyMediaError({ name: 'NotAllowedError' }, 'video'));
  } else if (devInfo.cameras.length === 0) {
    issues.push(classifyMediaError({ name: 'NotFoundError' }, 'video'));
  } else if (devInfo.missingPreferredCam) {
    issues.push({
      code: 'SAVED_CAM_MISSING',
      kind: 'video',
      recoverable: true,
      message: 'Your saved camera is unplugged or unavailable.',
      suggestion: 'Select an available camera or use System default.',
    });
  }
  if (videoError) {
    issues.push(typeof videoError === 'string' ? classifyMediaError(new Error(videoError), 'video') : videoError);
  }

  const audio = {
    permission: permissions.microphone,
    deviceCount: devInfo.microphones.length,
    selectedDeviceLabel:
      selectedMicObj?.label ||
      audioTrackInfo.label ||
      (prefs.preferredMicId ? 'Selected device unavailable' : devInfo.microphones[0]?.label || (devInfo.microphones.length ? 'System default microphone' : 'None detected')),
    deviceAvailable: devInfo.microphones.length > 0 && !devInfo.missingPreferredMic,
    trackCreated: Boolean(activeAudioTrack && audioTrackInfo.live),
    trackLive: audioTrackInfo.live,
    published: Boolean(micPub && micPub.track && !micPub.isMuted),
    muted: Boolean(prefs.micMuted || micPub?.isMuted),
    mutedByOs: audioTrackInfo.mutedByOs,
    inputLevel: typeof liveInputLevel === 'number' ? liveInputLevel : null,
    remoteAudioBlocked: Boolean(remoteAudioBlocked || (room && room.canPlaybackAudio === false)),
    speakerSelectionSupported: devInfo.caps.sinkIdSupported,
    selectedSpeakerLabel: devInfo.caps.sinkIdSupported
      ? selectedSpeakerObj?.label || 'System default speaker'
      : 'Controlled by browser/OS',
  };

  const video = {
    permission: permissions.camera,
    deviceCount: devInfo.cameras.length,
    selectedDeviceLabel:
      selectedCamObj?.label ||
      videoTrackInfo.label ||
      (prefs.preferredCamId ? 'Selected camera unavailable' : devInfo.cameras[0]?.label || (devInfo.cameras.length ? 'System default camera' : 'None detected')),
    deviceAvailable: devInfo.cameras.length > 0 && !devInfo.missingPreferredCam,
    trackCreated: Boolean(activeVideoTrack && videoTrackInfo.live),
    trackLive: videoTrackInfo.live,
    published: Boolean(camPub && camPub.track && !camPub.isMuted),
    muted: Boolean(prefs.camOff || camPub?.isMuted),
    width: videoTrackInfo.width,
    height: videoTrackInfo.height,
    frameRate: rtcStats.reportedFps || videoTrackInfo.frameRate,
    facingMode: videoTrackInfo.facingMode,
    maxWidth: videoTrackInfo.maxWidth,
    maxHeight: videoTrackInfo.maxHeight,
    renderingStatus: prefs.camOff
      ? 'disabled'
      : activeVideoTrack && videoTrackInfo.live
        ? 'rendering'
        : videoError
          ? 'failed'
          : 'inactive',
  };

  const connection = {
    connectionState: room?.state || (typeof navigator !== 'undefined' && navigator.onLine ? 'standalone' : 'offline'),
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    socketConnected: Boolean(socketConnected),
    networkQuality: room?.localParticipant?.connectionQuality || 'unknown',
    isReconnecting: room?.state === 'reconnecting' || room?.state === 'signalReconnecting',
    rttMs: rtcStats.rttMs,
    packetLossPct: rtcStats.packetLossPct,
    availableOutgoingKbps: rtcStats.availableOutgoingKbps,
    availableIncomingKbps: rtcStats.availableIncomingKbps,
    audioPubState: micPub ? (micPub.isMuted ? 'muted' : 'published') : 'unpublished',
    videoPubState: camPub ? (camPub.isMuted ? 'muted' : 'published') : 'unpublished',
  };

  return { audio, video, connection, devices: devInfo, issues, caps: devInfo.caps };
}
