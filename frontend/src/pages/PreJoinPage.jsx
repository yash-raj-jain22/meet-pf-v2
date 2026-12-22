import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  Check,
  Copy,
  FlipHorizontal,
  Lock,
  Mic,
  MicOff,
  RefreshCw,
  Shield,
  Sparkles,
  Users,
  Video,
  VideoOff,
  Volume2,
  Wifi,
} from 'lucide-react';
import { toast } from 'sonner';
import { meetingsApi } from '@/api/endpoints';
import { getApiErrorMessage, setStoredMeetingToken } from '@/api/client';
import { updateMediaPrefs } from '@/store/mediaPrefsSlice';
import { AppHeader } from '@/components/layout/AppHeader';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge, Card } from '@/components/ui/surfaces';
import {
  VIRTUAL_BACKGROUNDS,
  applyVideoBackgroundEffect,
  createMicLevelMonitor,
  createPreJoinAudioTrackSafe,
  createPreJoinVideoTrackSafe,
  enumerateMediaDevices,
  getMediaCapabilities,
  playSpeakerTestTone,
  recoverVideoElementAttachment,
  writeTabMediaIntent,
} from '@/services/mediaEngine';
import {
  classifyMediaError,
  subscribeDeviceChanges,
} from '@/services/deviceDiagnosticsService';
import { formatMeetingLink, getInitials } from '@/lib/utils';

export function PreJoinPage() {
  const { code } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const dispatch = useDispatch();

  const { user, initialized: authInitialized } = useSelector((s) => s.auth);
  const prefs = useSelector((s) => s.mediaPrefs);

  const [lookup, setLookup] = useState(null);
  const [lookupError, setLookupError] = useState('');
  const [loadingLookup, setLoadingLookup] = useState(true);
  const [joinAuthError, setJoinAuthError] = useState('');

  const [displayName, setDisplayName] = useState(user?.name || '');
  const [passcode, setPasscode] = useState('');
  const [joining, setJoining] = useState(false);
  const [copied, setCopied] = useState(false);

  const [devices, setDevices] = useState({ microphones: [], cameras: [], speakers: [] });
  const [permissionError, setPermissionError] = useState('');
  const [micLevel, setMicLevel] = useState(0);
  const [testingMic, setTestingMic] = useState(false);

  const videoRef = useRef(null);
  const localVideoTrackRef = useRef(null);
  const localAudioTrackRef = useRef(null);
  const stopMonitorRef = useRef(null);
  const videoRunIdRef = useRef(0);
  const audioRunIdRef = useRef(0);
  const unmountedRef = useRef(false);
  const capabilities = getMediaCapabilities();

  useEffect(() => {
    if (user?.name && !displayName) {
      setDisplayName(user.name);
    }
  }, [user, displayName]);

  useEffect(() => {
    if (!authInitialized) return undefined;
    let cancelled = false;
    setLoadingLookup(true);
    setLookupError('');

    meetingsApi
      .lookup(code)
      .then((data) => {
        if (!cancelled) setLookup(data);
      })
      .catch((err) => {
        if (!cancelled) setLookupError(getApiErrorMessage(err, 'Meeting not found'));
      })
      .finally(() => {
        if (!cancelled) setLoadingLookup(false);
      });

    return () => {
      cancelled = true;
    };
  }, [code, authInitialized, user]);

  const cleanupVideoTrack = useCallback(() => {
    videoRunIdRef.current += 1;
    if (localVideoTrackRef.current) {
      try {
        localVideoTrackRef.current.stopProcessor?.().catch(() => {});
        if (videoRef.current) localVideoTrackRef.current.detach(videoRef.current);
        localVideoTrackRef.current.stop();
      } catch {
        // ignore stop errors
      }
      localVideoTrackRef.current = null;
    }
  }, []);

  const cleanupAudioTrack = useCallback(() => {
    audioRunIdRef.current += 1;
    if (stopMonitorRef.current) {
      stopMonitorRef.current();
      stopMonitorRef.current = null;
    }
    if (localAudioTrackRef.current) {
      try {
        localAudioTrackRef.current.stop();
      } catch {
        // ignore stop errors
      }
      localAudioTrackRef.current = null;
    }
    setMicLevel(0);
  }, []);

  const cleanupTracks = useCallback(() => {
    cleanupVideoTrack();
    cleanupAudioTrack();
  }, [cleanupVideoTrack, cleanupAudioTrack]);

  const initVideoPreview = useCallback(async () => {
    cleanupVideoTrack();
    if (prefs.camOff || unmountedRef.current) return;

    const runId = videoRunIdRef.current;
    try {
      const { track, fallbackUsed, missingPreferred } = await createPreJoinVideoTrackSafe(prefs);
      if (unmountedRef.current || runId !== videoRunIdRef.current || storeCamOffRef.current) {
        track.stop();
        return;
      }
      localVideoTrackRef.current = track;
      if (videoRef.current) {
        recoverVideoElementAttachment(track, videoRef.current, { forceReattach: true });
      }
      const msTrack = track.mediaStreamTrack;
      msTrack?.addEventListener?.('ended', () => {
        if (unmountedRef.current || runId !== videoRunIdRef.current || storeCamOffRef.current) return;
        setPermissionError('Camera preview was interrupted. Retrying camera connection...');
        setTimeout(() => {
          if (!unmountedRef.current && !storeCamOffRef.current && localVideoTrackRef.current === track) {
            initVideoPreview();
          }
        }, 400);
      });
      msTrack?.addEventListener?.('unmute', () => {
        if (videoRef.current && localVideoTrackRef.current === track) {
          recoverVideoElementAttachment(track, videoRef.current);
        }
      });
      if (prefs.backgroundEffect !== 'none') {
        await applyVideoBackgroundEffect(
          track,
          prefs.backgroundEffect,
          prefs.virtualBackgroundId,
          prefs.blurIntensity ?? 14
        ).catch(() => {});
        if (!unmountedRef.current && runId === videoRunIdRef.current && videoRef.current) {
          recoverVideoElementAttachment(track, videoRef.current, { forceReattach: true });
        }
      }
      setPermissionError((prev) => (prev.toLowerCase().includes('camera') ? '' : prev));
      if (missingPreferred) {
        toast.info('Saved camera unavailable — switched preview to an available camera.');
      } else if (fallbackUsed) {
        toast.info('Using supported camera resolution fallback for preview.');
      }
      enumerateMediaDevices().then(setDevices).catch(() => {});
    } catch (camErr) {
      if (unmountedRef.current || runId !== videoRunIdRef.current) return;
      const classified = classifyMediaError(camErr, 'video');
      setPermissionError(`${classified.message} ${classified.suggestion}`);
      // Reflect real hardware unavailability accurately instead of showing a fake working camera
      dispatch(updateMediaPrefs({ camOff: true }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    cleanupVideoTrack,
    prefs.camOff,
    prefs.preferredCamId,
    prefs.videoQuality,
    prefs.frameRate,
    prefs.bandwidthSaver,
    dispatch,
  ]);

  const initAudioPreview = useCallback(async () => {
    cleanupAudioTrack();
    if (prefs.micMuted || unmountedRef.current) return;

    const runId = audioRunIdRef.current;
    try {
      const { track, missingPreferred } = await createPreJoinAudioTrackSafe(prefs);
      if (unmountedRef.current || runId !== audioRunIdRef.current || storeMicMutedRef.current) {
        track.stop();
        return;
      }
      localAudioTrackRef.current = track;
      const audioStream = new MediaStream([track.mediaStreamTrack]);
      stopMonitorRef.current = createMicLevelMonitor(audioStream, setMicLevel);
      setPermissionError((prev) => (prev.toLowerCase().includes('microphone') ? '' : prev));
      if (missingPreferred) {
        toast.info('Saved microphone unavailable — switched preview to default input.');
      }
      enumerateMediaDevices().then(setDevices).catch(() => {});
    } catch (micErr) {
      if (unmountedRef.current || runId !== audioRunIdRef.current) return;
      const classified = classifyMediaError(micErr, 'audio');
      setPermissionError(`${classified.message} ${classified.suggestion}`);
      dispatch(updateMediaPrefs({ micMuted: true }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    cleanupAudioTrack,
    prefs.micMuted,
    prefs.preferredMicId,
    prefs.noiseSuppression,
    prefs.echoCancellation,
    prefs.autoGainControl,
    prefs.originalSound,
    dispatch,
  ]);

  const storeCamOffRef = useRef(prefs.camOff);
  const storeMicMutedRef = useRef(prefs.micMuted);
  useEffect(() => {
    storeCamOffRef.current = prefs.camOff;
  }, [prefs.camOff]);
  useEffect(() => {
    storeMicMutedRef.current = prefs.micMuted;
  }, [prefs.micMuted]);

  const initDevicesAndPreview = useCallback(async () => {
    setPermissionError('');
    await Promise.all([initVideoPreview(), initAudioPreview()]);
    const list = await enumerateMediaDevices().catch(() => ({
      microphones: [],
      cameras: [],
      speakers: [],
    }));
    if (!unmountedRef.current) setDevices(list);
  }, [initVideoPreview, initAudioPreview]);

  useEffect(() => {
    initVideoPreview();
  }, [initVideoPreview]);

  useEffect(() => {
    initAudioPreview();
  }, [initAudioPreview]);

  useEffect(() => {
    unmountedRef.current = false;
    enumerateMediaDevices().then(setDevices).catch(() => {});
    const unsubscribe = subscribeDeviceChanges(() => {
      enumerateMediaDevices().then(setDevices).catch(() => {});
    });

    const handleVisibility = () => {
      if (
        typeof document !== 'undefined' &&
        !document.hidden &&
        localVideoTrackRef.current &&
        videoRef.current &&
        !storeCamOffRef.current
      ) {
        recoverVideoElementAttachment(localVideoTrackRef.current, videoRef.current);
      }
    };
    const watchdog = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const track = localVideoTrackRef.current;
      const el = videoRef.current;
      if (!track || !el || storeCamOffRef.current) return;
      if (track.mediaStreamTrack?.readyState === 'ended') {
        initVideoPreview();
        return;
      }
      recoverVideoElementAttachment(track, el);
    }, 2000);

    document?.addEventListener?.('visibilitychange', handleVisibility);
    return () => {
      unmountedRef.current = true;
      clearInterval(watchdog);
      document?.removeEventListener?.('visibilitychange', handleVisibility);
      unsubscribe();
      cleanupTracks();
    };
  }, [cleanupTracks, initVideoPreview]);

  const handleToggleBg = async (
    effect,
    virtualId = prefs.virtualBackgroundId,
    intensity = prefs.blurIntensity ?? 14
  ) => {
    dispatch(
      updateMediaPrefs({
        backgroundEffect: effect,
        virtualBackgroundId: virtualId,
        blurIntensity: intensity,
      })
    );
    if (localVideoTrackRef.current) {
      const res = await applyVideoBackgroundEffect(
        localVideoTrackRef.current,
        effect,
        virtualId,
        intensity
      );
      if (!res.supported && effect !== 'none') {
        toast.error(res.reason || 'Background effects unsupported in this browser');
      }
    }
  };

  const handleBlurIntensityChange = async (value) => {
    const intensity = Math.max(4, Math.min(30, Number(value) || 14));
    dispatch(updateMediaPrefs({ blurIntensity: intensity }));
    if (localVideoTrackRef.current && prefs.backgroundEffect === 'blur') {
      await applyVideoBackgroundEffect(
        localVideoTrackRef.current,
        'blur',
        prefs.virtualBackgroundId,
        intensity
      );
    }
  };

  const handleMicLoopbackTest = async () => {
    if (!localAudioTrackRef.current) {
      toast.info('Unmute your microphone to test audio input');
      return;
    }
    try {
      setTestingMic(true);
      const stream = new MediaStream([localAudioTrackRef.current.mediaStreamTrack]);
      const recorder = new MediaRecorder(stream);
      const chunks = [];
      recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
      recorder.start();
      toast.info('Recording 3-second mic sample...');
      setTimeout(() => recorder.stop(), 3000);
      recorder.onstop = async () => {
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        const objectUrl = URL.createObjectURL(blob);
        const audio = new Audio(objectUrl);
        audio.onended = () => URL.revokeObjectURL(objectUrl);
        audio.onerror = () => URL.revokeObjectURL(objectUrl);
        if (prefs.preferredSpeakerId && typeof audio.setSinkId === 'function') {
          await audio.setSinkId(prefs.preferredSpeakerId).catch(() => {});
        }
        await audio.play().catch((err) => {
          const classified = classifyMediaError(err, 'playback');
          toast.error(classified.message);
        });
        setTestingMic(false);
      };
    } catch (err) {
      setTestingMic(false);
      toast.error(err?.message || 'Microphone test failed');
    }
  };

  const handleSpeakerTest = async () => {
    try {
      await playSpeakerTestTone(prefs.preferredSpeakerId);
    } catch (err) {
      toast.error(err?.message || 'Unable to play test tone');
    }
  };

  const handleCopyInvite = async () => {
    await navigator.clipboard.writeText(formatMeetingLink(code));
    setCopied(true);
    toast.success('Meeting link copied');
    setTimeout(() => setCopied(false), 2000);
  };

  const handleJoin = async (e) => {
    e.preventDefault();
    if (!authInitialized) return;
    setJoinAuthError('');
    if (!user && !displayName.trim()) {
      toast.error('Please enter your display name to join');
      return;
    }
    setJoining(true);
    try {
      let guestKey = localStorage.getItem('meridian_guest_key') || '';
      if (!user && !guestKey) {
        guestKey =
          (typeof crypto !== 'undefined' && crypto.randomUUID
            ? crypto.randomUUID().replace(/-/g, '').slice(0, 20)
            : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);
        localStorage.setItem('meridian_guest_key', guestKey);
      }
      const inviteToken = searchParams.get('invite') || '';
      const res = await meetingsApi.join(code, {
        displayName: displayName.trim() || user?.name,
        passcode: passcode || undefined,
        guestKey: guestKey || undefined,
        invitationToken: inviteToken || undefined,
      });

      if (res.guestKey) {
        localStorage.setItem('meridian_guest_key', res.guestKey);
      }
      setStoredMeetingToken(res.meeting.meetingCode, res.meetingSessionToken);
      const selectedMediaIntent = {
        micMuted: Boolean(prefs.micMuted),
        camOff: Boolean(prefs.camOff),
      };
      writeTabMediaIntent(res.meeting.meetingCode, selectedMediaIntent);
      videoRunIdRef.current += 1;
      audioRunIdRef.current += 1;
      cleanupTracks();

      navigate(`/meet/${res.meeting.meetingCode}`, {
        state: {
          joinResult: res,
          initialMediaIntent: selectedMediaIntent,
        },
      });
    } catch (err) {
      const status = err?.response?.status;
      const msg = getApiErrorMessage(err, 'Could not join meeting');
      if (status === 401) {
        setJoinAuthError(msg);
      }
      toast.error(msg);
    } finally {
      setJoining(false);
    }
  };

  const meeting = lookup?.meeting;
  const isHostOrModerator = Boolean(meeting?.isHost || meeting?.isModerator);
  const authBlocked = authInitialized && meeting?.accessPolicy === 'authenticated_only' && !user;

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)]">
      <AppHeader />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 lg:py-12">
        {loadingLookup ? (
          <div className="py-24 text-center text-sm text-[var(--text-secondary)]">
            Checking meeting details...
          </div>
        ) : lookupError ? (
          <Card className="mx-auto max-w-md p-8 text-center space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--danger-soft)] text-[var(--danger)]">
              <AlertCircle className="h-6 w-6" />
            </div>
            <h1 className="text-xl font-semibold">Unable to access meeting</h1>
            <p className="text-sm text-[var(--text-secondary)]">{lookupError}</p>
            <Button onClick={() => navigate('/')}>Return home</Button>
          </Card>
        ) : (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start"
          >
            {/* Left: Large Google Meet Camera Preview */}
            <div className="lg:col-span-7 space-y-4">
              {searchParams.get('new') === '1' && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--accent-primary)]/30 bg-[var(--accent-soft)] px-4 py-3">
                  <div className="text-sm">
                    <span className="font-semibold text-[var(--accent-primary)]">
                      Your meeting is ready.
                    </span>{' '}
                    <span className="text-[var(--text-secondary)]">
                      Share the invite link so others can join.
                    </span>
                  </div>
                  <Button size="sm" variant="secondary" onClick={handleCopyInvite}>
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Copied' : 'Copy link'}
                  </Button>
                </div>
              )}

              <div className="relative aspect-video w-full overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-stage)] shadow-[var(--shadow-md)]">
                {!prefs.camOff ? (
                  <video
                    ref={videoRef}
                    autoPlay
                    muted
                    playsInline
                    className={`h-full w-full object-cover ${prefs.mirrorVideo ? '-scale-x-100' : ''}`}
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[var(--bg-tile)]">
                    <div
                      className="flex h-24 w-24 items-center justify-center rounded-full text-2xl font-semibold text-white shadow-md"
                      style={{ backgroundColor: user?.avatarColor || '#2563EB' }}
                    >
                      {getInitials(displayName || user?.name || 'Guest')}
                    </div>
                    <p className="text-sm text-[var(--text-secondary)]">Camera is off</p>
                  </div>
                )}

                {/* Top Status Pills */}
                <div className="absolute left-4 top-4 flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-black/55 px-3 py-1 text-xs font-medium text-white backdrop-blur-sm">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        prefs.micMuted ? 'bg-red-400' : 'bg-emerald-400'
                      }`}
                    />
                    {displayName || 'Guest'}
                  </span>
                </div>

                {/* Live Mic Meter Bar */}
                {!prefs.micMuted && (
                  <div className="absolute bottom-4 left-4 flex items-center gap-1.5 rounded-full bg-black/55 px-3 py-1.5 backdrop-blur-sm">
                    <Mic className="h-3.5 w-3.5 text-emerald-400" />
                    <div className="h-1.5 w-16 overflow-hidden rounded-full bg-white/25">
                      <div
                        className="h-full bg-emerald-400 transition-all duration-75"
                        style={{ width: `${micLevel}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* Bottom Center Mic / Cam / Mirror / Effects Controls */}
                <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-3">
                  <button
                    type="button"
                    aria-label={prefs.micMuted ? 'Unmute microphone' : 'Mute microphone'}
                    onClick={() => dispatch(updateMediaPrefs({ micMuted: !prefs.micMuted }))}
                    className={`flex h-12 w-12 items-center justify-center rounded-full border transition-all cursor-pointer shadow-md ${
                      prefs.micMuted
                        ? 'border-transparent bg-[var(--danger)] text-white hover:bg-[var(--danger-hover)]'
                        : 'border-white/25 bg-black/55 text-white hover:bg-black/75 backdrop-blur-sm'
                    }`}
                  >
                    {prefs.micMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                  </button>

                  <button
                    type="button"
                    aria-label={prefs.camOff ? 'Turn camera on' : 'Turn camera off'}
                    onClick={() => {
                      const next = !prefs.camOff;
                      storeCamOffRef.current = next;
                      dispatch(updateMediaPrefs({ camOff: next }));
                    }}
                    className={`flex h-12 w-12 items-center justify-center rounded-full border transition-all cursor-pointer shadow-md ${
                      prefs.camOff
                        ? 'border-transparent bg-[var(--danger)] text-white hover:bg-[var(--danger-hover)]'
                        : 'border-white/25 bg-black/55 text-white hover:bg-black/75 backdrop-blur-sm'
                    }`}
                  >
                    {prefs.camOff ? <VideoOff className="h-5 w-5" /> : <Video className="h-5 w-5" />}
                  </button>

                  <button
                    type="button"
                    aria-label="Mirror preview"
                    title="Mirror video"
                    onClick={() => dispatch(updateMediaPrefs({ mirrorVideo: !prefs.mirrorVideo }))}
                    className={`flex h-10 w-10 items-center justify-center rounded-full border transition-all cursor-pointer ${
                      prefs.mirrorVideo
                        ? 'border-white/40 bg-[var(--accent-primary)] text-white'
                        : 'border-white/25 bg-black/55 text-white hover:bg-black/75'
                    }`}
                  >
                    <FlipHorizontal className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {permissionError && (
                <div className="flex items-start justify-between gap-3 rounded-xl border border-[var(--warning)]/40 bg-[var(--warning-soft)] p-3.5 text-sm">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="h-4 w-4 shrink-0 text-[var(--warning)] mt-0.5" />
                    <span className="text-[var(--text-primary)]">{permissionError}</span>
                  </div>
                  <Button size="sm" variant="secondary" onClick={initDevicesAndPreview}>
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry
                  </Button>
                </div>
              )}

              {/* Device & Effect Selectors */}
              <Card className="p-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-[var(--text-secondary)]">
                      Microphone
                    </label>
                    <select
                      value={prefs.preferredMicId}
                      onChange={(e) =>
                        dispatch(updateMediaPrefs({ preferredMicId: e.target.value }))
                      }
                      className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs"
                    >
                      <option value="">Default microphone</option>
                      {devices.microphones.map((d, i) => (
                        <option key={d.deviceId || i} value={d.deviceId}>
                          {d.label || `Microphone ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-medium text-[var(--text-secondary)]">
                      Camera
                    </label>
                    <select
                      value={prefs.preferredCamId}
                      onChange={(e) =>
                        dispatch(updateMediaPrefs({ preferredCamId: e.target.value }))
                      }
                      className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs"
                    >
                      <option value="">Default camera</option>
                      {devices.cameras.map((d, i) => (
                        <option key={d.deviceId || i} value={d.deviceId}>
                          {d.label || `Camera ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-medium text-[var(--text-secondary)]">
                      Speakers
                    </label>
                    {capabilities.speakerSelectionSupported ? (
                      <select
                        value={prefs.preferredSpeakerId}
                        onChange={(e) =>
                          dispatch(updateMediaPrefs({ preferredSpeakerId: e.target.value }))
                        }
                        className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs"
                      >
                        <option value="">System default output</option>
                        {devices.speakers.map((d, i) => (
                          <option key={d.deviceId || i} value={d.deviceId}>
                            {d.label || `Speaker ${i + 1}`}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div className="flex h-9 items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-2.5 text-xs text-[var(--text-muted)]">
                        Managed by OS / browser
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={handleMicLoopbackTest}
                      loading={testingMic}
                    >
                      <Mic className="h-3.5 w-3.5" />
                      {testingMic ? 'Listening (3s)...' : 'Test mic'}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={handleSpeakerTest}>
                      <Volume2 className="h-3.5 w-3.5" />
                      Test speakers
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-[var(--text-muted)] mr-1" />
                    <Button
                      size="sm"
                      variant={prefs.backgroundEffect === 'none' ? 'default' : 'ghost'}
                      onClick={() => handleToggleBg('none')}
                    >
                      No effect
                    </Button>
                    <Button
                      size="sm"
                      variant={prefs.backgroundEffect === 'blur' ? 'default' : 'ghost'}
                      onClick={() => handleToggleBg('blur')}
                      disabled={!capabilities.backgroundEffectsSupported}
                    >
                      Blur
                    </Button>
                    {VIRTUAL_BACKGROUNDS.slice(0, 2).map((bg) => (
                      <Button
                        key={bg.id}
                        size="sm"
                        variant={
                          prefs.backgroundEffect === 'virtual' &&
                          prefs.virtualBackgroundId === bg.id
                            ? 'default'
                            : 'ghost'
                        }
                        onClick={() => handleToggleBg('virtual', bg.id)}
                        disabled={!capabilities.backgroundEffectsSupported}
                      >
                        {bg.label}
                      </Button>
                    ))}
                  </div>

                  {prefs.backgroundEffect === 'blur' && capabilities.backgroundEffectsSupported && (
                    <div className="mt-2.5 flex items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2">
                      <span className="text-xs font-medium text-[var(--text-secondary)] shrink-0">
                        Blur intensity
                      </span>
                      <input
                        type="range"
                        min={4}
                        max={30}
                        step={1}
                        aria-label="Pre-join background blur intensity"
                        value={prefs.blurIntensity ?? 14}
                        onChange={(e) => handleBlurIntensityChange(e.target.value)}
                        className="flex-1 accent-[var(--accent-primary)] cursor-pointer"
                      />
                      <span className="text-xs font-mono text-[var(--text-primary)] w-9 text-right">
                        {prefs.blurIntensity ?? 14}px
                      </span>
                    </div>
                  )}
                </div>
              </Card>
            </div>

            {/* Right: Meeting Summary & Join CTA */}
            <div className="lg:col-span-5">
              <Card className="p-6 sm:p-7 space-y-5 shadow-[var(--shadow-sm)]">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={lookup?.livekitConfigured ? 'success' : 'warning'}>
                      <Wifi className="h-3 w-3" />
                      {lookup?.livekitConfigured ? 'Media server ready' : 'LiveKit unconfigured'}
                    </Badge>
                    {isHostOrModerator && (
                      <Badge variant="accent">Host</Badge>
                    )}
                    {meeting?.isLocked && (
                      <Badge variant="danger">
                        <Lock className="h-3 w-3" />
                        Locked
                      </Badge>
                    )}
                    {meeting?.waitingRoomEnabled && !isHostOrModerator && (
                      <Badge variant="accent">
                        <Shield className="h-3 w-3" />
                        Waiting room
                      </Badge>
                    )}
                  </div>

                  <h1 className="text-2xl font-semibold tracking-tight">{meeting?.title}</h1>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-secondary)]">
                    <span className="font-mono">{meeting?.meetingCode}</span>
                    {meeting?.host?.name && <span>Host: {meeting.host.name}</span>}
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3.5 w-3.5" />
                      {lookup?.admittedCount || 0} in call
                    </span>
                  </div>
                </div>

                {authBlocked ? (
                  <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-4">
                    <p className="text-sm text-[var(--text-secondary)]">
                      This meeting requires a Meridian account to join.
                    </p>
                    <Button
                      className="w-full"
                      onClick={() =>
                        navigate(`/login?redirect=${encodeURIComponent(`/join/${code}`)}`)
                      }
                    >
                      Sign in to continue
                    </Button>
                  </div>
                ) : (
                  <form onSubmit={handleJoin} className="space-y-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-[var(--text-secondary)]">
                        Your name in this meeting
                      </label>
                      <Input
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Enter your display name"
                        required={!user}
                      />
                    </div>

                    {meeting?.hasPasscode && !isHostOrModerator && (
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium text-[var(--text-secondary)]">
                          Meeting passcode
                        </label>
                        <Input
                          type="password"
                          value={passcode}
                          onChange={(e) => setPasscode(e.target.value)}
                          placeholder="Enter passcode"
                          required
                        />
                      </div>
                    )}

                    <div className="rounded-xl bg-[var(--bg-surface-subtle)] p-3 text-xs text-[var(--text-secondary)] space-y-1">
                      <div>
                        Joining with microphone{' '}
                        <strong>{prefs.micMuted ? 'muted' : 'on'}</strong> and camera{' '}
                        <strong>{prefs.camOff ? 'off' : 'on'}</strong>.
                      </div>
                      {meeting?.waitingRoomEnabled && !isHostOrModerator && (
                        <div>The host will admit you from the waiting room.</div>
                      )}
                      {isHostOrModerator && (
                        <div>You are joining as the meeting host with full controls.</div>
                      )}
                    </div>

                    {joinAuthError && (
                      <div className="rounded-xl border border-[var(--danger)]/35 bg-[var(--danger-soft)] p-3 text-xs space-y-2">
                        <div className="text-[var(--danger)] font-medium">{joinAuthError}</div>
                        <Button
                          type="button"
                          size="sm"
                          onClick={() =>
                            navigate(`/login?redirect=${encodeURIComponent(`/join/${code}`)}`)
                          }
                        >
                          Sign in to continue
                        </Button>
                      </div>
                    )}

                    <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                      <Button
                        type="submit"
                        variant="pill"
                        size="lg"
                        loading={joining}
                        disabled={Boolean(meeting?.isLocked && !isHostOrModerator)}
                        className="flex-1 h-12 text-[15px]"
                      >
                        {meeting?.waitingRoomEnabled && !isHostOrModerator
                          ? 'Ask to join'
                          : 'Join now'}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="lg"
                        className="h-12"
                        onClick={handleCopyInvite}
                      >
                        <Copy className="h-4 w-4" />
                      </Button>
                    </div>

                    {!user && (
                      <p className="text-center text-xs text-[var(--text-muted)]">
                        Have an account?{' '}
                        <Link
                          to={`/login?redirect=${encodeURIComponent(`/join/${code}`)}`}
                          className="text-[var(--accent-primary)] hover:underline"
                        >
                          Sign in
                        </Link>
                      </p>
                    )}
                  </form>
                )}
              </Card>
            </div>
          </motion.div>
        )}
      </main>

      <LegalFooter />
    </div>
  );
}
