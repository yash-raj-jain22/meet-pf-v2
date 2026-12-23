import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { AudioPresets, ConnectionQuality, DisconnectReason, Room, RoomEvent, Track, VideoPresets } from 'livekit-client';
import {
  AlertTriangle,
  Disc,
  Loader2,
  Megaphone,
  ShieldAlert,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { breakoutsApi, meetingsApi, participantsApi, recordingsApi } from '@/api/endpoints';
import {
  API_BASE_URL,
  clearStoredMeetingToken,
  getApiErrorMessage,
  getStoredMeetingToken,
  setStoredMeetingToken,
} from '@/api/client';
import {
  addWaitingParticipant,
  applyChatReceiptUpdate,
  applyWhiteboardOp,
  hydrateMeetingState,
  pushCaptionSegment,
  pushReaction,
  removeParticipantById,
  removeChatMessage,
  removeQuestionById,
  removeReaction,
  resetMeetingState,
  setActiveBreakoutRoom,
  setActivePanel,
  setActiveSpeakerIdentity,
  setBreakoutBroadcast,
  setBreakoutRooms,
  setHostReconnecting,
  setMeetingMetadata,
  setParticipantsList,
  setPinnedIdentity,
  setSocketConnected,
  setWaitingRoom,
  updateRecordingStatus,
  upsertParticipant,
  upsertPoll,
  upsertQuestion,
  upsertServerMessage,
} from '@/store/meetingSlice';
import { updateMediaPrefs } from '@/store/mediaPrefsSlice';
import { store } from '@/store/store';
import {
  connectMeetingSocket,
  disconnectMeetingSocket,
  emitWithAck,
  getMeetingSocket,
  getTabSessionId,
} from '@/services/socket';
import {
  adaptMediaToNetworkQuality,
  applyVideoBackgroundEffect,
  applyRemoteQualityPreferences,
  enableLocalCameraSafe,
  enableLocalMicrophoneSafe,
  readLocalMediaTruth,
  readTabMediaIntent,
  writeTabMediaIntent,
} from '@/services/mediaEngine';
import {
  classifyMediaError,
  buildSafeAudioCaptureOptions,
  subscribeDeviceChanges,
} from '@/services/deviceDiagnosticsService';
import { ClientMeetingRecorder } from '@/services/clientRecorder';
import { MeridianLogo } from '@/components/brand/MeridianLogo';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { MeetingHeader } from '@/components/meeting/MeetingHeader';
import { MeetingRecoveryBanner } from '@/components/meeting/MeetingRecoveryBanner';
import { RecordingDestinationModal } from '@/components/meeting/RecordingDestinationModal';
import { VideoStage } from '@/components/meeting/VideoStage';
import { FloatingMediaPip } from '@/components/meeting/FloatingMediaPip';
import { LiveCaptionsBar } from '@/components/meeting/LiveCaptionsBar';
import { ChatToastOverlay } from '@/components/meeting/ChatToastOverlay';
import { ReactionsOverlay } from '@/components/meeting/ReactionsOverlay';
import { MeetingToolbar } from '@/components/meeting/MeetingToolbar';
import { ParticipantsPanel } from '@/components/meeting/panels/ParticipantsPanel';
import { ChatPanel } from '@/components/meeting/panels/ChatPanel';
import { ActivitiesPanel } from '@/components/meeting/panels/ActivitiesPanel';
import { MeetingInfoPanel } from '@/components/meeting/panels/MeetingInfoPanel';

function mapLkQuality(q) {
  if (q === ConnectionQuality.Excellent) return 'excellent';
  if (q === ConnectionQuality.Good) return 'good';
  if (q === ConnectionQuality.Poor) return 'poor';
  if (q === ConnectionQuality.Lost) return 'lost';
  return 'unknown';
}

export function MeetingRoomPage() {
  const { code } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const queryClient = useQueryClient();

  const { user, initialized: authInitialized } = useSelector((s) => s.auth);
  const prefs = useSelector((s) => s.mediaPrefs);
  const meetingState = useSelector((s) => s.meeting);

  const [activeMeetingToken, setActiveMeetingToken] = useState(
    () => location.state?.joinResult?.meetingSessionToken || getStoredMeetingToken(code)
  );
  const [waitingStatus, setWaitingStatus] = useState(
    location.state?.joinResult?.status === 'waiting' ? 'waiting' : 'loading'
  );
  const [waitingReason, setWaitingReason] = useState(
    location.state?.joinResult?.reason || ''
  );
  const [livekitConfigured, setLivekitConfigured] = useState(
    location.state?.joinResult?.livekitConfigured ?? true
  );
  const [trackVersion, setTrackVersion] = useState(0);
  const [isPresenting, setIsPresenting] = useState(false);
  const [floatingScreenShare, setFloatingScreenShare] = useState(false);
  const [floatSelfView, setFloatSelfView] = useState(true);
  const [leaveDialogOpen, setLeaveDialogOpen] = useState(false);
  const [recordingConsentAck, setRecordingConsentAck] = useState(false);
  const [recordingModalOpen, setRecordingModalOpen] = useState(false);
  const [shareApprovalQueue, setShareApprovalQueue] = useState([]);
  const [supportObserverRequests, setSupportObserverRequests] = useState([]);
  const [activeObservers, setActiveObservers] = useState([]);
  const [chatToasts, setChatToasts] = useState([]);
  const seenChatToastIdsRef = useRef(new Set());
  const [endedNotice, setEndedNotice] = useState('');
  const [audioPlaybackBlocked, setAudioPlaybackBlocked] = useState(false);
  const [duplicateTabConflict, setDuplicateTabConflict] = useState(false);
  const [mediaErrors, setMediaErrors] = useState({ audio: null, video: null });

  const roomRef = useRef(null);
  const clientRecorderRef = useRef(null);
  const stageContainerRef = useRef(null);
  const pipStageRef = useRef(null);
  const localCamRecoveringRef = useRef({ active: false, lastAttemptAt: 0 });
  const pttActiveRef = useRef(false);
  const explicitLeaveRef = useRef(false);
  const docPipWindowRef = useRef(null);
  const livekitUrlTokenRef = useRef(null);
  const lastSyncedTruthRef = useRef('');
  const mediaApplyingRef = useRef(Boolean(livekitConfigured));
  const initialMediaIntentRef = useRef(
    location.state?.initialMediaIntent || readTabMediaIntent(code, prefs)
  );

  useEffect(() => {
    if (!isPresenting) setFloatingScreenShare(false);
  }, [isPresenting]);

  const meetingToken = activeMeetingToken;

  useEffect(() => {
    setActiveMeetingToken(
      location.state?.joinResult?.meetingSessionToken || getStoredMeetingToken(code)
    );
  }, [code, location.state?.joinResult?.meetingSessionToken]);

  // If user opened /meet/:code directly (or in a new tab without sessionStorage token),
  // restore host/authenticated participant session seamlessly or route to pre-join
  useEffect(() => {
    if (meetingToken || !authInitialized) return;
    if (!user) {
      navigate(`/join/${code}`, { replace: true });
      return;
    }

    let cancelled = false;
    meetingsApi
      .join(code, { displayName: user.name })
      .then((res) => {
        if (cancelled) return;
        setStoredMeetingToken(res.meeting.meetingCode, res.meetingSessionToken);
        setLivekitConfigured(res.livekitConfigured ?? true);
        if (res.status === 'waiting') {
          setWaitingStatus('waiting');
          setWaitingReason(res.reason || '');
        }
        setActiveMeetingToken(res.meetingSessionToken);
      })
      .catch(() => {
        if (!cancelled) navigate(`/join/${code}`, { replace: true });
      });

    return () => {
      cancelled = true;
    };
  }, [meetingToken, authInitialized, user, code, navigate]);

  const stopRoomTracksAndDisconnect = useCallback(async (targetRoom) => {
    if (!targetRoom) return;
    try {
      targetRoom.localParticipant?.trackPublications?.forEach((pub) => {
        try {
          pub.track?.stopProcessor?.().catch(() => {});
          pub.track?.stop?.();
        } catch {
          // ignore
        }
      });
    } catch {
      // ignore
    }
    targetRoom.removeAllListeners();
    await targetRoom.disconnect().catch(() => {});
  }, []);

  const syncLocalMediaTruthToServer = useCallback(
    async (roomInstance, { forceEmit = false } = {}) => {
      if (!roomInstance || roomRef.current !== roomInstance) return null;
      const truth = readLocalMediaTruth(roomInstance);
      const currentSelf = store.getState().meeting.self;
      writeTabMediaIntent(code, { micMuted: truth.micMuted, camOff: truth.camOff });

      const sig = `${truth.micMuted ? 1 : 0}:${truth.camOff ? 1 : 0}:${truth.screenSharing ? 1 : 0}`;
      const prefsBefore = store.getState().mediaPrefs;
      if (prefsBefore.micMuted !== truth.micMuted || prefsBefore.camOff !== truth.camOff) {
        dispatch(updateMediaPrefs({ micMuted: truth.micMuted, camOff: truth.camOff }));
      }

      if (
        currentSelf &&
        (currentSelf.isMuted !== truth.micMuted ||
          currentSelf.isCameraOff !== truth.camOff ||
          currentSelf.isScreenSharing !== truth.screenSharing)
      ) {
        dispatch(
          upsertParticipant({
            ...currentSelf,
            isMuted: truth.micMuted,
            isCameraOff: truth.camOff,
            isScreenSharing: truth.screenSharing,
          })
        );
      }

      if (forceEmit || lastSyncedTruthRef.current !== sig) {
        lastSyncedTruthRef.current = sig;
        emitWithAck('participant:media_state', {
          meetingCode: code,
          isMuted: truth.micMuted,
          isCameraOff: truth.camOff,
        }).catch(() => {});
      }
      return truth;
    },
    [code, dispatch]
  );

  const handleRecoverLocalCamera = useCallback(async () => {
    const activeRoom = roomRef.current;
    if (!activeRoom?.localParticipant) return;
    if (initialMediaIntentRef.current?.camOff) return;
    const now = Date.now();
    if (
      localCamRecoveringRef.current.active ||
      now - localCamRecoveringRef.current.lastAttemptAt < 5000
    ) {
      return;
    }
    localCamRecoveringRef.current = { active: true, lastAttemptAt: now };
    try {
      await enableLocalCameraSafe(activeRoom, store.getState().mediaPrefs);
      setMediaErrors((prev) => ({ ...prev, video: null }));
    } catch (err) {
      const classified = err?.classified || classifyMediaError(err, 'video');
      setMediaErrors((prev) => ({ ...prev, video: classified }));
      toast.warning(`${classified.message} ${classified.suggestion}`);
    } finally {
      await syncLocalMediaTruthToServer(activeRoom, { forceEmit: true });
      setTrackVersion((v) => v + 1);
      localCamRecoveringRef.current.active = false;
    }
  }, [syncLocalMediaTruthToServer]);

  // Connect / Switch LiveKit Room
  const connectLiveKit = useCallback(
    async ({ url, token }) => {
      if (roomRef.current) {
        const old = roomRef.current;
        roomRef.current = null;
        await stopRoomTracksAndDisconnect(old);
      }

      if (!url || !token) {
        mediaApplyingRef.current = false;
        setLivekitConfigured(false);
        return;
      }
      setLivekitConfigured(true);
      livekitUrlTokenRef.current = { url, token };
      setDuplicateTabConflict(false);

      const currentPrefs = store.getState().mediaPrefs;
      const room = new Room({
        adaptiveStream: true,
        dynacast: true,
        stopLocalTrackOnUnpublish: true,
        audioCaptureDefaults: buildSafeAudioCaptureOptions(currentPrefs),
        publishDefaults: {
          audioPreset: currentPrefs.originalSound ? AudioPresets.music : AudioPresets.speech,
          dtx: !currentPrefs.originalSound,
          red: true,
        },
      });

      const bump = () => setTrackVersion((v) => v + 1);

      const attachScreenShareEndedHandler = (pub) => {
        const msTrack = pub?.track?.mediaStreamTrack;
        if (!msTrack) return;
        const onEnded = () => {
          setIsPresenting(false);
          if (roomRef.current === room) {
            room.localParticipant.setScreenShareEnabled(false).catch(() => {});
            emitWithAck('screenshare:state', {
              meetingCode: code,
              sharing: false,
              connectionId: getTabSessionId(),
            }).catch(() => {});
            bump();
          }
        };
        msTrack.addEventListener('ended', onEnded, { once: true });
      };

      room
        .on(RoomEvent.TrackPublished, (pub, participant) => {
          console.debug('[Meridian Media] TrackPublished', {
            room: room.name,
            identity: participant?.identity,
            source: pub?.source,
            trackSid: pub?.trackSid,
          });
          bump();
        })
        .on(RoomEvent.TrackUnpublished, (pub, participant) => {
          console.debug('[Meridian Media] TrackUnpublished', {
            room: room.name,
            identity: participant?.identity,
            source: pub?.source,
            trackSid: pub?.trackSid,
          });
          bump();
        })
        .on(RoomEvent.TrackSubscribed, (track, pub, participant) => {
          console.debug('[Meridian Media] TrackSubscribed', {
            room: room.name,
            identity: participant?.identity,
            source: pub?.source,
            trackSid: pub?.trackSid,
          });
          applyRemoteQualityPreferences(room, store.getState().mediaPrefs);
          bump();
        })
        .on(RoomEvent.TrackUnsubscribed, (track, pub, participant) => {
          console.debug('[Meridian Media] TrackUnsubscribed', {
            room: room.name,
            identity: participant?.identity,
            source: pub?.source,
            trackSid: pub?.trackSid,
          });
          bump();
        })
        .on(RoomEvent.TrackSubscriptionStatusChanged, (pub, status, participant) => {
          console.debug('[Meridian Media] TrackSubscriptionStatusChanged', {
            identity: participant?.identity,
            trackSid: pub?.trackSid,
            source: pub?.source,
            status,
          });
          bump();
        })
        .on(RoomEvent.TrackStreamStateChanged, (pub, streamState, participant) => {
          console.debug('[Meridian Media] TrackStreamStateChanged', {
            identity: participant?.identity,
            trackSid: pub?.trackSid,
            source: pub?.source,
            streamState,
          });
          bump();
        })
        .on(RoomEvent.TrackSubscriptionFailed, (trackSid, participant, reason) => {
          console.warn('[Meridian Media] TrackSubscriptionFailed', {
            identity: participant?.identity,
            trackSid,
            reason,
          });
          bump();
        })
        .on(RoomEvent.LocalTrackPublished, (pub) => {
          const latestPrefs = store.getState().mediaPrefs;
          if (pub.source === Track.Source.ScreenShare) {
            setIsPresenting(true);
            attachScreenShareEndedHandler(pub);
          }
          if (pub.track?.mediaStreamTrack) {
            const msTrack = pub.track.mediaStreamTrack;
            const onLocalTrackStopped = () => {
              syncLocalMediaTruthToServer(room, { forceEmit: true });
              bump();
            };
            msTrack.addEventListener?.('ended', onLocalTrackStopped, { once: true });
          }
          if (
            pub.source === Track.Source.Camera &&
            pub.videoTrack &&
            latestPrefs.backgroundEffect !== 'none'
          ) {
            applyVideoBackgroundEffect(
              pub.videoTrack,
              latestPrefs.backgroundEffect,
              latestPrefs.virtualBackgroundId,
              latestPrefs.blurIntensity ?? 14
            )
              .then((res) => {
                if (res?.supported === false && res?.reason) {
                  toast.warning(res.reason);
                }
                bump();
              })
              .catch(() => bump());
          }
          if (pub.source === Track.Source.Camera) {
            setMediaErrors((prev) => (prev.video ? { ...prev, video: null } : prev));
          }
          if (pub.source === Track.Source.Microphone) {
            setMediaErrors((prev) => (prev.audio ? { ...prev, audio: null } : prev));
          }
          syncLocalMediaTruthToServer(room);
          bump();
        })
        .on(RoomEvent.LocalTrackUnpublished, (pub) => {
          if (pub.source === Track.Source.ScreenShare) {
            setIsPresenting(false);
            emitWithAck('screenshare:state', {
              meetingCode: code,
              sharing: false,
              connectionId: getTabSessionId(),
            }).catch(() => {});
          }
          syncLocalMediaTruthToServer(room);
          bump();
        })
        .on(RoomEvent.TrackMuted, (pub, participant) => {
          if (participant?.isLocal) syncLocalMediaTruthToServer(room);
          bump();
        })
        .on(RoomEvent.TrackUnmuted, (pub, participant) => {
          if (participant?.isLocal) syncLocalMediaTruthToServer(room);
          bump();
        })
        .on(RoomEvent.AudioPlaybackStatusChanged, (playing) => {
          setAudioPlaybackBlocked(!playing);
          bump();
        })
        .on(RoomEvent.MediaDevicesError, (err, kind) => {
          const mediaKind = kind === 'videoinput' ? 'video' : 'audio';
          const classified = classifyMediaError(err, mediaKind);
          setMediaErrors((prev) => ({ ...prev, [mediaKind]: classified }));
          toast.error(`${classified.message} ${classified.suggestion}`);
        })
        .on(RoomEvent.ParticipantConnected, bump)
        .on(RoomEvent.ParticipantDisconnected, bump)
        .on(RoomEvent.ConnectionStateChanged, bump)
        .on(RoomEvent.Disconnected, (reason) => {
          bump();
          if (reason === DisconnectReason.PARTICIPANT_REMOVED) {
            toast.error('Disconnected from media room by moderator');
          } else if (reason === DisconnectReason.DUPLICATE_IDENTITY) {
            setDuplicateTabConflict(true);
            toast.warning('Your media session moved to another tab or window');
          }
        })
        .on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
          dispatch(setActiveSpeakerIdentity(speakers[0]?.identity || null));
        })
        .on(RoomEvent.ConnectionQualityChanged, (quality, participant) => {
          if (participant?.isLocal) {
            const st = store.getState().meeting;
            adaptMediaToNetworkQuality(room, quality, store.getState().mediaPrefs, {
              pinnedIdentity: st.pinnedIdentity || '',
              spotlightIdentity: st.meeting?.spotlightIdentity || '',
              activeSpeakerIdentity: st.activeSpeakerIdentity || '',
            }).catch(() => {});
            if (quality === ConnectionQuality.Poor) {
              toast.warning('Weak network detected — prioritizing voice clarity and adapting video.', {
                id: 'weak-net-warning',
              });
            }
            emitWithAck('participant:media_state', {
              meetingCode: code,
              connectionQuality: mapLkQuality(quality),
            }).catch(() => {});
          }
        })
        .on(RoomEvent.Reconnecting, () => toast.info('Reconnecting audio & video...'))
        .on(RoomEvent.Reconnected, async () => {
          toast.success('Media connection restored');
          // Never auto-enable muted devices on reconnect; reconcile actual published tracks
          await syncLocalMediaTruthToServer(room, { forceEmit: true });
          bump();
        });

      mediaApplyingRef.current = true;
      await room.connect(url, token);
      roomRef.current = room;
      setAudioPlaybackBlocked(!room.canPlaybackAudio);

      // Apply the user's explicit pre-join / tab-session media selections ONCE after connect
      const livePrefs = store.getState().mediaPrefs;
      const latestMeeting = store.getState().meeting;
      const isMod = latestMeeting.isModerator;
      const canSpeak = isMod || latestMeeting.self?.canSpeak !== false;
      const canShareVideo = isMod || latestMeeting.self?.canShareVideo !== false;

      const intent = initialMediaIntentRef.current || readTabMediaIntent(code, livePrefs);
      const wantMicOn = !intent.micMuted && canSpeak;
      const wantCamOn = !intent.camOff && canShareVideo;

      if (!wantMicOn) {
        await room.localParticipant.setMicrophoneEnabled(false).catch(() => {});
      } else {
        try {
          await enableLocalMicrophoneSafe(room, livePrefs);
          setMediaErrors((prev) => ({ ...prev, audio: null }));
        } catch (err) {
          const classified = err?.classified || classifyMediaError(err, 'audio');
          setMediaErrors((prev) => ({ ...prev, audio: classified }));
          toast.warning(`${classified.message} ${classified.suggestion}`);
        }
      }

      if (!wantCamOn) {
        await room.localParticipant.setCameraEnabled(false).catch(() => {});
      } else {
        try {
          const camRes = await enableLocalCameraSafe(room, livePrefs);
          setMediaErrors((prev) => ({ ...prev, video: null }));
          if (camRes?.missingPreferred) {
            toast.info('Saved camera unavailable — switched to an available camera.');
          }
        } catch (err) {
          const classified = err?.classified || classifyMediaError(err, 'video');
          setMediaErrors((prev) => ({ ...prev, video: classified }));
          toast.warning(`${classified.message} ${classified.suggestion}`);
        }
      }

      // If this participant reloaded while stale screen-share flag existed on server, clear it safely
      if (
        latestMeeting.meeting?.screenSharePolicy?.activeSharerIdentity ===
          room.localParticipant.identity &&
        !room.localParticipant.getTrackPublication(Track.Source.ScreenShare)?.track
      ) {
        emitWithAck('screenshare:state', { meetingCode: code, sharing: false }).catch(() => {});
      }

      mediaApplyingRef.current = false;
      await syncLocalMediaTruthToServer(room, { forceEmit: true });
      bump();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [code, dispatch, stopRoomTracksAndDisconnect, syncLocalMediaTruthToServer]
  );

  const handleSwitchLiveKitRoom = useCallback(
    async (breakoutRoom) => {
      try {
        const res = await breakoutsApi.getToken(code, breakoutRoom?._id || null);
        dispatch(setActiveBreakoutRoom(res.breakoutRoom || null));
        if (res.livekitToken && res.livekitUrl) {
          await connectLiveKit({ url: res.livekitUrl, token: res.livekitToken });
        }
        toast.success(
          breakoutRoom
            ? `Joined ${breakoutRoom.name}`
            : 'Returned to main meeting room'
        );
      } catch (err) {
        toast.error(getApiErrorMessage(err, 'Could not switch rooms'));
      }
    },
    [code, connectLiveKit, dispatch]
  );

  // Initialize Socket.IO & Room Lifecycle
  useEffect(() => {
    if (!meetingToken) {
      return undefined;
    }

    const socket = connectMeetingSocket({ meetingToken });

    const joinAndSync = async () => {
      dispatch(setSocketConnected(true));
      try {
        const ack = await emitWithAck('meeting:join_room', {
          meetingCode: code,
          meetingToken,
          connectionId: getTabSessionId(),
        });
        if (ack?.data?.status === 'waiting') {
          setWaitingStatus('waiting');
          return;
        }
        if (ack?.data?.state) {
          const hydratedState = { ...ack.data.state };
          const bootIntent =
            initialMediaIntentRef.current || readTabMediaIntent(code, store.getState().mediaPrefs);
          if (hydratedState.self && !hydratedState.self.isObserver) {
            hydratedState.self = {
              ...hydratedState.self,
              isMuted: Boolean(bootIntent.micMuted),
              isCameraOff: Boolean(bootIntent.camOff),
            };
          }
          dispatch(hydrateMeetingState(hydratedState));
          setWaitingStatus('admitted');

          // Connect LiveKit if we don't have an active room yet, else reconcile local tracks with server
          if (!roomRef.current) {
            const initial = location.state?.joinResult;
            if (initial?.livekitToken && initial?.livekitUrl) {
              await connectLiveKit({ url: initial.livekitUrl, token: initial.livekitToken });
            } else {
              const tk = await meetingsApi.refreshToken(code, meetingToken);
              setLivekitConfigured(tk.livekitConfigured);
              if (tk.livekitToken && tk.livekitUrl) {
                await connectLiveKit({ url: tk.livekitUrl, token: tk.livekitToken });
              }
            }
          } else {
            await syncLocalMediaTruthToServer(roomRef.current, { forceEmit: true });
          }
        }
      } catch (err) {
        const msg = err?.message || 'Unable to connect to meeting';
        toast.error(msg);
        if (/unauthor|not found|ended|blocked|removed|invalid/i.test(msg)) {
          navigate(`/join/${code}`, { replace: true });
        }
      }
    };

    socket.on('connect', joinAndSync);
    socket.on('disconnect', () => dispatch(setSocketConnected(false)));
    socket.on('connect_error', (err) => {
      dispatch(setSocketConnected(false));
      if (err?.message === 'AUTH_INVALID' || err?.message === 'UNAUTHORIZED') {
        clearStoredMeetingToken(code);
        toast.error('Meeting session expired. Please rejoin.');
        navigate(`/join/${code}`, { replace: true });
      }
    });

    socket.on('participant:admitted', async () => {
      toast.success('Host admitted you to the meeting');
      await joinAndSync();
    });

    socket.on('waiting:host_arrived', async () => {
      await joinAndSync();
    });

    socket.on('participant:rejected', () => {
      toast.error('The host declined your request to join');
      clearStoredMeetingToken(code);
      navigate('/', { replace: true });
    });

    socket.on('participant:removed', ({ blockRejoin }) => {
      toast.error(
        blockRejoin
          ? 'You were removed and blocked from rejoining this meeting'
          : 'You were removed from the meeting by the host'
      );
      clearStoredMeetingToken(code);
      navigate('/', { replace: true });
    });

    socket.on('meeting:ended', ({ endedBy }) => {
      setEndedNotice(`Meeting ended by ${endedBy || 'host'}.`);
      clearStoredMeetingToken(code);
    });

    socket.on('meeting:suspended', ({ reason }) => {
      setEndedNotice(`Meeting suspended by platform administration${reason ? `: ${reason}` : '.'}`);
      clearStoredMeetingToken(code);
    });

    socket.on('meeting:resumed', () => {
      toast.success('Meeting resumed by administrator');
    });

    socket.on('host:unmute_requested', ({ by }) => {
      toast.info(`${by || 'Host / Administrator'} requested you to unmute your microphone`);
    });

    socket.on('host:video_disabled_you', ({ by }) => {
      roomRef.current?.localParticipant?.setCameraEnabled(false).catch(() => {});
      dispatch(updateMediaPrefs({ camOff: true }));
      writeTabMediaIntent(code, { camOff: true });
      toast.warning(`Your camera was disabled by ${by || 'moderation'}`);
    });

    socket.on('host:stop_screenshare', ({ by }) => {
      roomRef.current?.localParticipant?.setScreenShareEnabled(false).catch(() => {});
      toast.warning(`Screen sharing stopped by ${by || 'moderation'}`);
    });

    socket.on('chat:message_deleted', ({ messageId }) => {
      if (messageId) dispatch(removeChatMessage(messageId));
    });

    socket.on('participant:joined', ({ participant }) => {
      dispatch(upsertParticipant(participant));
    });

    socket.on('participant:updated', ({ participant }) => {
      const latestSelf = store.getState().meeting.self;
      if (latestSelf?.participantIdentity === participant.participantIdentity) {
        const isMod = participant.role === 'host' || participant.role === 'cohost';
        if (!isMod && !participant.canSpeak) {
          roomRef.current?.localParticipant?.setMicrophoneEnabled(false).catch(() => {});
          dispatch(updateMediaPrefs({ micMuted: true }));
          writeTabMediaIntent(code, { micMuted: true });
        }
        if (!isMod && !participant.canShareVideo) {
          roomRef.current?.localParticipant?.setCameraEnabled(false).catch(() => {});
          dispatch(updateMediaPrefs({ camOff: true }));
          writeTabMediaIntent(code, { camOff: true });
        }

        // Preserve local LiveKit track truth for self when LiveKit room is active
        if (roomRef.current?.localParticipant && livekitUrlTokenRef.current?.token) {
          const truth = readLocalMediaTruth(roomRef.current);
          dispatch(
            upsertParticipant({
              ...participant,
              isMuted: truth.micMuted,
              isCameraOff: truth.camOff,
              isScreenSharing: truth.screenSharing,
            })
          );
          return;
        }
      }
      dispatch(upsertParticipant(participant));
    });

    socket.on('participant:left', (payload) => {
      dispatch(removeParticipantById(payload));
    });

    socket.on('waiting:queue_updated', ({ waiting }) => {
      dispatch(setWaitingRoom(waiting || []));
    });

    socket.on('participant:waiting_added', ({ participant }) => {
      dispatch(addWaitingParticipant(participant));
      toast.info(`${participant.displayName} is waiting in the lobby`);
    });

    socket.on('meeting:controls_updated', ({ meeting }) => {
      dispatch(setMeetingMetadata(meeting));
    });

    socket.on('meeting:host_transferred', ({ newHostIdentity, meeting, participants }) => {
      dispatch(setHostReconnecting(null));
      if (meeting) {
        dispatch(setMeetingMetadata(meeting));
      }
      if (Array.isArray(participants)) {
        dispatch(setParticipantsList(participants));
      }
      queryClient.invalidateQueries({ queryKey: ['recording-capabilities', code] });
      const curSelf = store.getState().meeting.self;
      if (newHostIdentity && curSelf?.participantIdentity === newHostIdentity) {
        toast.success('You are now the meeting host');
        meetingsApi.refreshToken(code, meetingToken).catch(() => {});
      } else {
        toast.info('Host ownership was transferred');
      }
    });

    socket.on('meeting:host_reconnecting', (payload) => {
      dispatch(setHostReconnecting(payload));
    });

    socket.on('meeting:host_reconnected', ({ hostName }) => {
      dispatch(setHostReconnecting(null));
      toast.info(`${hostName || 'Host'} reconnected to the meeting`);
    });

    socket.on('meeting:host_absent', () => {
      dispatch(setHostReconnecting(null));
      toast.warning('Host did not reconnect within the grace window.');
    });

    socket.on('host:muted_you', ({ by }) => {
      roomRef.current?.localParticipant?.setMicrophoneEnabled(false).catch(() => {});
      dispatch(updateMediaPrefs({ micMuted: true }));
      toast.warning(`You were muted by ${by || 'the host'}`);
    });

    socket.on('host:mute_all', ({ by, restrictUnmute, participants }) => {
      dispatch(setParticipantsList(participants));
      const latestSelf = store.getState().meeting.self;
      const selfIsMod =
        latestSelf?.role === 'host' || latestSelf?.role === 'cohost';
      if (!selfIsMod) {
        roomRef.current?.localParticipant?.setMicrophoneEnabled(false).catch(() => {});
        dispatch(updateMediaPrefs({ micMuted: true }));
        toast.info(
          restrictUnmute
            ? `${by} muted all participants and locked unmuting`
            : `${by} muted all participants`
        );
      }
    });

    socket.on('chat:receipt_updated', (payload) => {
      dispatch(applyChatReceiptUpdate(payload));
    });

    socket.on('chat:message', ({ message }) => {
      dispatch(upsertServerMessage(message));
      if (!message) return;

      const curState = store.getState();
      const curSelfId = curState.meeting.self?.participantIdentity;
      if (message._id && message.senderIdentity !== curSelfId) {
        emitWithAck('chat:delivered', { meetingCode: code, messageIds: [message._id] }).catch(() => {});
        if (curState.meeting.activePanel === 'chat' && !document.hidden) {
          emitWithAck('chat:mark_read', { meetingCode: code, messageIds: [message._id] }).catch(() => {});
        }
      }

      const msgKey = message.clientMessageId || message._id;
      const chatOpen = curState.meeting.activePanel === 'chat';
      const notifSettings = curState.auth.user?.preferences?.notifications || {};
      const previewMode = notifSettings.chatPreviewMode || 'full';

      if (
        message.senderIdentity === curSelfId ||
        chatOpen ||
        notifSettings.muteChatToasts ||
        previewMode === 'hidden' ||
        (notifSettings.muteDuringScreenShare && isPresenting) ||
        seenChatToastIdsRef.current.has(msgKey)
      ) {
        return;
      }

      if (message.scope === 'private' && message.recipientIdentity && message.recipientIdentity !== curSelfId) {
        return;
      }

      seenChatToastIdsRef.current.add(msgKey);
      const senderP = curState.meeting.participants.find(
        (p) => p.participantIdentity === message.senderIdentity
      );
      const toastItem = {
        id: msgKey,
        senderName: message.senderName || senderP?.displayName || 'Participant',
        senderAvatarUrl: senderP?.avatarUrl || '',
        senderAvatarColor: senderP?.avatarColor || '#2563EB',
        previewText: (message.content || '').slice(0, 90),
        isPrivate: message.scope === 'private',
        createdAt: message.createdAt,
      };
      setChatToasts((prev) => [...prev.slice(-2), toastItem]);
      setTimeout(() => {
        setChatToasts((prev) => prev.filter((item) => item.id !== toastItem.id));
      }, 5500);

      if (
        notifSettings.desktopNotifications &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted' &&
        document.hidden
      ) {
        new Notification(toastItem.senderName, {
          body:
            previewMode === 'sender_only'
              ? 'Sent a new message in Meridian'
              : toastItem.previewText || 'Sent an attachment',
        });
      }
    });

    socket.on('support:observer_requested', ({ supportSession }) => {
      if (!supportSession) return;
      setSupportObserverRequests((prev) =>
        prev.some((s) => s.id === supportSession.id) ? prev : [...prev, supportSession]
      );
    });

    socket.on('support:observer_joined', (obs) => {
      if (!obs) return;
      setActiveObservers((prev) =>
        prev.some((o) => o.sessionId === obs.sessionId) ? prev : [...prev, obs]
      );
      toast.info(`Support Observer active: ${obs.observerName}`);
    });

    socket.on('support:observer_ended', ({ sessionId }) => {
      setActiveObservers((prev) => prev.filter((o) => o.sessionId !== sessionId));
    });

    socket.on('reaction:burst', (reaction) => {
      dispatch(pushReaction(reaction));
      setTimeout(() => dispatch(removeReaction(reaction.id)), 2600);
    });

    socket.on('poll:created', ({ poll }) => {
      dispatch(upsertPoll(poll));
      toast.info(`New poll: ${poll.question}`);
    });

    socket.on('poll:updated', ({ poll }) => {
      dispatch(upsertPoll(poll));
    });

    socket.on('qa:submitted', ({ question }) => {
      dispatch(upsertQuestion(question));
    });

    socket.on('qa:updated', ({ question }) => {
      dispatch(upsertQuestion(question));
    });

    socket.on('qa:deleted', ({ questionId }) => {
      dispatch(removeQuestionById(questionId));
    });

    socket.on('whiteboard:op', (op) => {
      dispatch(applyWhiteboardOp(op));
    });

    socket.on('breakouts:updated', ({ rooms }) => {
      dispatch(setBreakoutRooms(rooms || []));
    });

    socket.on('breakouts:assigned', ({ breakoutRoom }) => {
      if (breakoutRoom) {
        toast.info(`You were assigned to ${breakoutRoom.name}`);
        handleSwitchLiveKitRoom(breakoutRoom);
      } else {
        handleSwitchLiveKitRoom(null);
      }
    });

    socket.on('breakouts:broadcast', (msg) => {
      dispatch(setBreakoutBroadcast(msg));
      toast.info(`${msg.from}: ${msg.message}`);
    });

    socket.on('breakouts:closed', () => {
      dispatch(setBreakoutRooms([]));
      toast.info('Breakout rooms closed. Returning to main meeting.');
      handleSwitchLiveKitRoom(null);
    });

    socket.on('caption:segment', ({ segment }) => {
      dispatch(pushCaptionSegment(segment));
    });

    socket.on('recording:status_changed', (payload) => {
      dispatch(updateRecordingStatus(payload));
      if (payload.recordingState === 'recording') {
        setRecordingConsentAck(false);
        toast.info('Recording started');
      } else if (payload.recordingState === 'idle') {
        toast.success('Recording saved');
      }
    });

    socket.on('screenshare:approval_requested', (req) => {
      setShareApprovalQueue((prev) =>
        prev.some((x) => x.participantIdentity === req.participantIdentity) ? prev : [...prev, req]
      );
    });

    socket.on('screenshare:decision', ({ approved }) => {
      if (approved) {
        toast.success('Host approved your screen share request. Click Present again.');
      } else {
        toast.error('Host declined your screen share request');
      }
    });

    return () => {
      if (roomRef.current) {
        const currentRoom = roomRef.current;
        roomRef.current = null;
        stopRoomTracksAndDisconnect(currentRoom).catch(() => {});
      }
      disconnectMeetingSocket();
      dispatch(resetMeetingState());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, meetingToken]);

  // Monitor device hot-plug / unplug events while in meeting
  useEffect(() => {
    return subscribeDeviceChanges(async () => {
      const activeRoom = roomRef.current;
      if (!activeRoom?.localParticipant) return;
      const micPub = activeRoom.localParticipant.getTrackPublication(Track.Source.Microphone);
      const camPub = activeRoom.localParticipant.getTrackPublication(Track.Source.Camera);

      if (micPub?.track && micPub.track.mediaStreamTrack?.readyState === 'ended' && !micPub.isMuted) {
        toast.warning('Active microphone disconnected. Switching to an available microphone...');
        try {
          await enableLocalMicrophoneSafe(activeRoom, store.getState().mediaPrefs);
        } catch (err) {
          const classified = classifyMediaError(err, 'audio');
          setMediaErrors((prev) => ({ ...prev, audio: classified }));
          toast.error(classified.message);
        }
        await syncLocalMediaTruthToServer(activeRoom, { forceEmit: true });
      }
      if (camPub?.track && camPub.track.mediaStreamTrack?.readyState === 'ended' && !camPub.isMuted) {
        toast.warning('Selected camera disconnected. Attempting fallback camera...');
        try {
          const camRes = await enableLocalCameraSafe(activeRoom, store.getState().mediaPrefs);
          if (camRes?.missingPreferred && camRes.actual?.label) {
            toast.info(`Switched to fallback camera: ${camRes.actual.label}`);
          }
        } catch (err) {
          const classified = classifyMediaError(err, 'video');
          setMediaErrors((prev) => ({ ...prev, video: classified }));
          toast.error(classified.message);
        }
        await syncLocalMediaTruthToServer(activeRoom, { forceEmit: true });
      }
    });
  }, [syncLocalMediaTruthToServer]);

  // Periodic presence heartbeat (Socket primary + HTTP fallback) & tab-close beacon
  useEffect(() => {
    if (!meetingToken || !code) return undefined;

    const sendHeartbeat = () => {
      const sock = getMeetingSocket();
      if (sock?.connected) {
        emitWithAck('presence:heartbeat', { meetingCode: code }).catch(() => {
          meetingsApi.heartbeat(code, {}, meetingToken).catch(() => {});
        });
      } else {
        meetingsApi.heartbeat(code, {}, meetingToken).catch(() => {});
      }
    };

    const hbTimer = setInterval(sendHeartbeat, 15_000);

    const sendTabCloseBeacon = (ev) => {
      // Mobile BFCache / app switch sets persisted=true; do not treat suspension as permanent departure
      if (ev?.type === 'pagehide' && ev.persisted) return;
      if (explicitLeaveRef.current) return;
      const url = `${API_BASE_URL}/meetings/${encodeURIComponent(code)}/beacon-leave`;
      const payload = JSON.stringify({
        meetingToken,
        reason: 'tab_closed',
        socketId: getMeetingSocket()?.id || '',
        connectionId: getTabSessionId(),
      });

      let sent = false;
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        try {
          sent = navigator.sendBeacon(url, new Blob([payload], { type: 'text/plain' }));
        } catch {
          sent = false;
        }
      }
      if (!sent && typeof fetch === 'function') {
        fetch(url, {
          method: 'POST',
          keepalive: true,
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Meeting-Token': meetingToken,
          },
          body: payload,
        }).catch(() => {});
      }
      if (roomRef.current) {
        roomRef.current.disconnect().catch(() => {});
      }
    };

    const handleVisibilityRecovery = async () => {
      if (typeof document === 'undefined') return;
      if (document.hidden) {
        const currentPrefs = store.getState().mediaPrefs;
        if (currentPrefs.autoPipOnTabSwitch && !docPipWindowRef.current) {
          openFloatingMeetingWindow({ silent: true }).catch(() => {});
        }
        return;
      }

      // Close Document PiP automatically when user returns to meeting tab
      if (docPipWindowRef.current && !docPipWindowRef.current.closed) {
        try {
          docPipWindowRef.current.close();
        } catch {
          // ignore
        }
        docPipWindowRef.current = null;
      }

      // Recover Socket.IO & presence heartbeat after mobile backgrounding / OS sleep
      const sock = getMeetingSocket();
      if (sock) {
        if (!sock.connected) sock.connect();
        emitWithAck('presence:heartbeat', { meetingCode: code }).catch(() => {
          meetingsApi.heartbeat(code, {}, meetingToken).catch(() => {});
        });
      }

      const activeRoom = roomRef.current;
      if (!activeRoom?.localParticipant) return;
      activeRoom.startAudio?.().catch(() => {});

      // Detect if mobile OS killed active screen share while backgrounded
      const screenPub = activeRoom.localParticipant.getTrackPublication(Track.Source.ScreenShare);
      if (isPresenting && (!screenPub?.track || screenPub.track.mediaStreamTrack?.readyState === 'ended')) {
        setIsPresenting(false);
        activeRoom.localParticipant.setScreenShareEnabled(false).catch(() => {});
        emitWithAck('screenshare:state', {
          meetingCode: code,
          sharing: false,
          connectionId: getTabSessionId(),
        }).catch(() => {});
        toast.info('Screen sharing stopped while the browser was in the background.');
      }

      // Recover mic/camera if mobile OS interrupted live media tracks while intended ON
      const intent = initialMediaIntentRef.current || readTabMediaIntent(code, store.getState().mediaPrefs);
      const micPub = activeRoom.localParticipant.getTrackPublication(Track.Source.Microphone);
      const camPub = activeRoom.localParticipant.getTrackPublication(Track.Source.Camera);

      if (!intent.micMuted && (!micPub?.track || micPub.track.mediaStreamTrack?.readyState === 'ended')) {
        enableLocalMicrophoneSafe(activeRoom, store.getState().mediaPrefs).catch(() => {});
      }
      if (!intent.camOff && (!camPub?.track || camPub.track.mediaStreamTrack?.readyState === 'ended')) {
        enableLocalCameraSafe(activeRoom, store.getState().mediaPrefs).catch(() => {});
      }
      await syncLocalMediaTruthToServer(activeRoom, { forceEmit: true });
      setTrackVersion((v) => v + 1);
    };

    window.addEventListener('pagehide', sendTabCloseBeacon);
    window.addEventListener('beforeunload', sendTabCloseBeacon);
    document.addEventListener('visibilitychange', handleVisibilityRecovery);
    return () => {
      clearInterval(hbTimer);
      window.removeEventListener('pagehide', sendTabCloseBeacon);
      window.removeEventListener('beforeunload', sendTabCloseBeacon);
      document.removeEventListener('visibilitychange', handleVisibilityRecovery);
    };
  }, [code, meetingToken, isPresenting, syncLocalMediaTruthToServer]);

  // Push-to-Talk Spacebar Listener
  useEffect(() => {
    if (!prefs.pushToTalk) return undefined;

    const isInputFocused = (el) =>
      el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);

    const onKeyDown = async (e) => {
      if (e.code !== 'Space' || e.repeat || isInputFocused(document.activeElement)) return;
      if (!meetingState.self?.canSpeak && !meetingState.isModerator) return;
      const truth = roomRef.current ? readLocalMediaTruth(roomRef.current) : null;
      if (truth ? !truth.micMuted : !prefs.micMuted) return;
      e.preventDefault();
      pttActiveRef.current = true;
      if (roomRef.current) {
        await enableLocalMicrophoneSafe(roomRef.current, store.getState().mediaPrefs).catch(() => {});
        await syncLocalMediaTruthToServer(roomRef.current, { forceEmit: true });
      } else {
        emitWithAck('participant:media_state', { meetingCode: code, isMuted: false }).catch(() => {});
      }
    };

    const onKeyUp = async (e) => {
      if (e.code !== 'Space' || !pttActiveRef.current) return;
      e.preventDefault();
      pttActiveRef.current = false;
      if (roomRef.current) {
        await roomRef.current.localParticipant.setMicrophoneEnabled(false).catch(() => {});
        await syncLocalMediaTruthToServer(roomRef.current, { forceEmit: true });
      } else {
        emitWithAck('participant:media_state', { meetingCode: code, isMuted: true }).catch(() => {});
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [prefs.pushToTalk, prefs.micMuted, code, meetingState.self?.canSpeak, meetingState.isModerator]);

  const handleToggleMic = async () => {
    const activeRoom = roomRef.current;
    const truth = livekitConfigured && activeRoom ? readLocalMediaTruth(activeRoom) : null;
    const currentlyMuted = truth ? truth.micMuted : (meetingState.self?.isMuted ?? prefs.micMuted);
    const nextMuted = !currentlyMuted;

    if (!nextMuted && !meetingState.self?.canSpeak && !meetingState.isModerator) {
      toast.error('Host has restricted unmuting right now');
      return;
    }

    try {
      if (activeRoom) {
        if (nextMuted) {
          await activeRoom.localParticipant.setMicrophoneEnabled(false);
        } else {
          await enableLocalMicrophoneSafe(activeRoom, store.getState().mediaPrefs);
        }
        setMediaErrors((prev) => ({ ...prev, audio: null }));
        const confirmed = await syncLocalMediaTruthToServer(activeRoom, { forceEmit: true });
        initialMediaIntentRef.current = {
          ...initialMediaIntentRef.current,
          micMuted: confirmed ? confirmed.micMuted : nextMuted,
        };
      } else {
        dispatch(updateMediaPrefs({ micMuted: nextMuted }));
        writeTabMediaIntent(code, { micMuted: nextMuted });
        initialMediaIntentRef.current = { ...initialMediaIntentRef.current, micMuted: nextMuted };
        await emitWithAck('participant:media_state', { meetingCode: code, isMuted: nextMuted });
      }
      setTrackVersion((v) => v + 1);
    } catch (err) {
      const classified = err?.classified || classifyMediaError(err, 'audio');
      setMediaErrors((prev) => ({ ...prev, audio: classified }));
      if (activeRoom) await syncLocalMediaTruthToServer(activeRoom, { forceEmit: true });
      toast.error(`${classified.message} ${classified.suggestion}`);
    }
  };

  const handleToggleCam = async () => {
    const activeRoom = roomRef.current;
    const truth = livekitConfigured && activeRoom ? readLocalMediaTruth(activeRoom) : null;
    const currentlyOff = truth ? truth.camOff : (meetingState.self?.isCameraOff ?? prefs.camOff);
    const nextOff = !currentlyOff;

    if (!nextOff && !meetingState.self?.canShareVideo && !meetingState.isModerator) {
      toast.error('Host has disabled participant video');
      return;
    }

    try {
      if (activeRoom) {
        if (nextOff) {
          await activeRoom.localParticipant.setCameraEnabled(false);
        } else {
          const camRes = await enableLocalCameraSafe(activeRoom, store.getState().mediaPrefs);
          if (camRes?.missingPreferred) {
            toast.info('Saved camera unavailable — switched to an available camera.');
          }
        }
        setMediaErrors((prev) => ({ ...prev, video: null }));
        const confirmed = await syncLocalMediaTruthToServer(activeRoom, { forceEmit: true });
        initialMediaIntentRef.current = {
          ...initialMediaIntentRef.current,
          camOff: confirmed ? confirmed.camOff : nextOff,
        };
      } else {
        dispatch(updateMediaPrefs({ camOff: nextOff }));
        writeTabMediaIntent(code, { camOff: nextOff });
        initialMediaIntentRef.current = { ...initialMediaIntentRef.current, camOff: nextOff };
        await emitWithAck('participant:media_state', { meetingCode: code, isCameraOff: nextOff });
      }
      setTrackVersion((v) => v + 1);
    } catch (err) {
      const classified = err?.classified || classifyMediaError(err, 'video');
      setMediaErrors((prev) => ({ ...prev, video: classified }));
      if (activeRoom) await syncLocalMediaTruthToServer(activeRoom, { forceEmit: true });
      toast.error(`${classified.message} ${classified.suggestion}`);
    }
  };

  const handleToggleScreenShare = async (enable, withAudio = true) => {
    if (enable) {
      const mode = meetingState.meeting?.screenSharePolicy?.mode;
      if (mode === 'approval_required' && !meetingState.isModerator && !meetingState.self?.canShareScreen) {
        await emitWithAck('screenshare:request_approval', { meetingCode: code });
        toast.info('Screen share approval request sent to host');
        return;
      }
      if (!meetingState.self?.canShareScreen && !meetingState.isModerator) {
        toast.error('Screen sharing is restricted to hosts or approved speakers');
        return;
      }
    }

    const hintPref = store.getState().mediaPrefs.screenShareContentHint || 'clarity';
    const captureOpts = enable
      ? {
          audio: withAudio ? { suppressLocalAudioPlayback: true } : false,
          selfBrowserSurface: 'exclude',
          surfaceSwitching: 'include',
          systemAudio: withAudio ? 'include' : 'exclude',
          contentHint: hintPref === 'motion' ? 'motion' : 'detail',
          resolution:
            hintPref === 'low_bandwidth'
              ? { width: 1280, height: 720, frameRate: 12 }
              : hintPref === 'motion'
                ? { width: 1920, height: 1080, frameRate: 30 }
                : { width: 1920, height: 1080, frameRate: 15 },
        }
      : undefined;

    try {
      if (roomRef.current) {
        const pub = await roomRef.current.localParticipant.setScreenShareEnabled(enable, captureOpts);
        const actualPub = pub || roomRef.current.localParticipant.getTrackPublication(Track.Source.ScreenShare);
        const audioPub = roomRef.current.localParticipant.getTrackPublication(Track.Source.ScreenShareAudio);
        const actuallySharing = Boolean(
          enable && actualPub?.track && !actualPub.isMuted && actualPub.track.mediaStreamTrack?.readyState === 'live'
        );
        const hasAudioTrack = Boolean(
          actuallySharing && audioPub?.track && !audioPub.isMuted && audioPub.track.mediaStreamTrack?.readyState === 'live'
        );
        setIsPresenting(actuallySharing);
        if (enable && actuallySharing && withAudio && !hasAudioTrack) {
          toast.info('Screen shared without system audio — check "Share audio" in the browser picker (supported on Chrome/Edge tabs & Windows audio).');
        }
        await emitWithAck('screenshare:state', {
          meetingCode: code,
          sharing: actuallySharing,
          connectionId: getTabSessionId(),
        });
      } else {
        setIsPresenting(enable);
        await emitWithAck('screenshare:state', {
          meetingCode: code,
          sharing: enable,
          connectionId: getTabSessionId(),
        });
      }
    } catch (err) {
      const truthSharing = roomRef.current ? readLocalMediaTruth(roomRef.current).screenSharing : false;
      setIsPresenting(truthSharing);
      if (!enable) {
        await emitWithAck('screenshare:state', {
          meetingCode: code,
          sharing: false,
          connectionId: getTabSessionId(),
        }).catch(() => {});
      } else if (err?.name !== 'NotAllowedError') {
        toast.error(err.message || 'Screen sharing failed');
      }
    }
  };

  const openFloatingMeetingWindow = async ({ silent = false } = {}) => {
    if (docPipWindowRef.current && !docPipWindowRef.current.closed) {
      docPipWindowRef.current.close();
      docPipWindowRef.current = null;
      return;
    }

    const activeRoom = roomRef.current;
    const st = store.getState().meeting;
    const spotlightOrPin =
      st.pinnedIdentity || st.meeting?.spotlightIdentity || st.activeSpeakerIdentity;

    let targetTrack = null;
    let targetLabel = st.meeting?.title || 'Meridian Meeting';

    if (activeRoom) {
      const lp = activeRoom.localParticipant;
      const allLk = [lp, ...Array.from(activeRoom.remoteParticipants.values())].filter(Boolean);
      for (const p of allLk) {
        const sp = p.getTrackPublication(Track.Source.ScreenShare);
        if (sp?.track && !sp.isMuted && sp.track.mediaStreamTrack?.readyState !== 'ended') {
          targetTrack = sp.track;
          targetLabel = `${p.name || p.identity} (Screen)`;
          break;
        }
      }
      if (!targetTrack) {
        const preferredLk =
          allLk.find((p) => p.identity === spotlightOrPin) ||
          allLk.find((p) => p.identity !== lp?.identity) ||
          lp;
        const cp = preferredLk?.getTrackPublication(Track.Source.Camera);
        if (cp?.track && !cp.isMuted && cp.track.mediaStreamTrack?.readyState !== 'ended') {
          targetTrack = cp.track;
          targetLabel = preferredLk.name || 'Participant';
        }
      }
    }

    if (typeof window !== 'undefined' && window.documentPictureInPicture?.requestWindow) {
      try {
        const pipWin = await window.documentPictureInPicture.requestWindow({
          width: 340,
          height: 240,
        });
        docPipWindowRef.current = pipWin;
        pipWin.document.title = `Meridian · ${st.meeting?.title || 'Meeting'}`;
        pipWin.document.body.style.cssText =
          'margin:0;background:#0b1120;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;display:flex;flex-direction:column;height:100vh;overflow:hidden;';

        const stage = pipWin.document.createElement('div');
        stage.style.cssText =
          'position:relative;flex:1;display:flex;align-items:center;justify-content:center;background:#111827;overflow:hidden;';

        let vidEl = null;
        if (targetTrack) {
          vidEl = pipWin.document.createElement('video');
          vidEl.muted = true;
          vidEl.autoplay = true;
          vidEl.playsInline = true;
          vidEl.style.cssText = 'width:100%;height:100%;object-fit:contain;';
          targetTrack.attach(vidEl);
          vidEl.play?.().catch(() => {});
          stage.appendChild(vidEl);
        } else {
          const placeholder = pipWin.document.createElement('div');
          placeholder.style.cssText = 'text-align:center;padding:12px;';
          placeholder.innerHTML = `<div style="font-weight:600;font-size:14px;">${targetLabel}</div><div style="font-size:11px;color:#94a3b8;margin-top:4px;">${st.participants.length} in call</div>`;
          stage.appendChild(placeholder);
        }

        const badge = pipWin.document.createElement('div');
        badge.textContent = targetLabel;
        badge.style.cssText =
          'position:absolute;left:8px;bottom:8px;background:rgba(0,0,0,0.68);padding:3px 8px;border-radius:999px;font-size:11px;max-width:85%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
        stage.appendChild(badge);

        const bar = pipWin.document.createElement('div');
        bar.style.cssText =
          'display:flex;align-items:center;justify-content:center;gap:8px;padding:8px;background:#090d16;border-top:1px solid rgba(255,255,255,0.1);';

        const mkBtn = (label, onClick, accent = false) => {
          const b = pipWin.document.createElement('button');
          b.textContent = label;
          b.style.cssText = `border:1px solid rgba(255,255,255,0.18);background:${
            accent ? '#4f46e5' : '#1e293b'
          };color:#fff;border-radius:999px;padding:5px 12px;font-size:11px;font-weight:600;cursor:pointer;`;
          b.onclick = onClick;
          return b;
        };

        const micBtn = mkBtn('Mic', () => {
          handleToggleMic();
        });
        const camBtn = mkBtn('Cam', () => {
          handleToggleCam();
        });
        const backBtn = mkBtn(
          'Return to call',
          () => {
            try {
              window.focus();
            } catch {
              // ignore
            }
            pipWin.close();
          },
          true
        );

        bar.appendChild(micBtn);
        bar.appendChild(camBtn);
        bar.appendChild(backBtn);
        pipWin.document.body.appendChild(stage);
        pipWin.document.body.appendChild(bar);

        pipWin.addEventListener('pagehide', () => {
          if (vidEl && targetTrack) {
            try {
              targetTrack.detach(vidEl);
            } catch {
              // ignore
            }
          }
          if (docPipWindowRef.current === pipWin) {
            docPipWindowRef.current = null;
          }
        });
        return;
      } catch {
        // Fall through to standard video PiP if Document PiP was blocked or unavailable
      }
    }

    const vid =
      Array.from(document.querySelectorAll('video[data-meridian-stage="true"]')).find(
        (v) => v.readyState >= 2 && v.videoWidth > 0
      ) || document.querySelector('video[data-meridian-stage="true"]');

    if (vid && document.pictureInPictureEnabled) {
      try {
        if (document.pictureInPictureElement) {
          await document.exitPictureInPicture();
        } else {
          await vid.requestPictureInPicture();
        }
        return;
      } catch {
        if (!silent) toast.info('Picture-in-picture unavailable for active video');
      }
    } else if (!silent) {
      toast.info('Picture-in-picture requires an active video stream or Chromium Document PiP.');
    }
  };

  const handleStopAnyPresentation = async () => {
    if (isPresenting) {
      await handleToggleScreenShare(false);
    } else if (meetingState.isModerator && meetingState.meeting?.screenSharePolicy?.activeSharerIdentity) {
      await participantsApi.updatePermissions(
        code,
        meetingState.meeting.screenSharePolicy.activeSharerIdentity,
        { canShareScreen: false }
      );
      toast.success('Stopped participant screen sharing');
    }
  };

  const recordingControls = {
    openStartDialog: () => setRecordingModalOpen(true),
    start: async ({
      destination,
      mode = 'video',
      accessPolicy = 'host_only',
      retentionDays = 30,
      folderId,
      folderName,
    }) => {
      try {
        const res = await recordingsApi.start(code, {
          destination,
          mode,
          accessPolicy,
          retentionDays,
          folderId,
          folderName,
        });
        if (res.alreadyActive) {
          dispatch(
            updateRecordingStatus({
              recordingState: res.recording?.status === 'paused' ? 'paused' : 'recording',
              recording: res.recording,
            })
          );
          toast.info('A recording is already running in this meeting');
          return;
        }
        if (res.recording.source === 'client_capture') {
          try {
            const recorder = new ClientMeetingRecorder({
              meetingCode: code,
              recordingId: res.recording._id,
              mode,
              destination: res.recording.destination || destination,
              recordingTitle: res.recording.title || meetingState.meeting?.title || 'Meeting Recording',
              meetingTitle: meetingState.meeting?.title || 'Meridian Meeting',
              branding: res.branding || null,
              room: roomRef.current,
            });
            recorder.start();
            clientRecorderRef.current = recorder;
          } catch (recErr) {
            await recordingsApi
              .clientUploadFailed(code, {
                recordingId: res.recording._id,
                errorMessage: recErr?.message || 'Browser capture failed to initialize',
              })
              .catch(() => {});
            throw recErr;
          }
        }
        toast.success(
          destination === 'google_drive'
            ? 'Recording started (saving to Google Drive)'
            : 'Recording started (saving to app storage)'
        );
      } catch (err) {
        toast.error(getApiErrorMessage(err));
        throw err;
      }
    },
    pause: async () => {
      try {
        await recordingsApi.pause(code);
        clientRecorderRef.current?.pause();
      } catch (err) {
        toast.error(getApiErrorMessage(err));
      }
    },
    resume: async () => {
      try {
        await recordingsApi.resume(code);
        clientRecorderRef.current?.resume();
      } catch (err) {
        toast.error(getApiErrorMessage(err));
      }
    },
    stop: async () => {
      const activeRecorder = clientRecorderRef.current;
      clientRecorderRef.current = null;
      try {
        await recordingsApi.stop(code);
        if (activeRecorder) {
          toast.info(
            activeRecorder.destination === 'google_drive'
              ? 'Uploading recording to your Google Drive...'
              : 'Uploading recording securely...'
          );
          await activeRecorder.stopAndUpload();
          toast.success('Recording uploaded and ready');
        }
      } catch (err) {
        toast.error(getApiErrorMessage(err, 'Recording stop failed'));
      }
    },
  };

  const handleToggleSpotlight = useCallback(
    async (targetIdentity) => {
      try {
        const nextSpotlight =
          meetingState.meeting?.spotlightIdentity === targetIdentity ? '' : targetIdentity;
        const res = await meetingsApi.updateControls(code, { spotlightIdentity: nextSpotlight });
        if (res?.meeting) {
          dispatch(setMeetingMetadata(res.meeting));
        }
        toast.success(
          nextSpotlight ? 'Participant spotlighted for everyone' : 'Spotlight cleared'
        );
      } catch (err) {
        toast.error(getApiErrorMessage(err));
      }
    },
    [code, dispatch, meetingState.meeting?.spotlightIdentity]
  );

  const handleLeave = async () => {
    explicitLeaveRef.current = true;
    if (roomRef.current) {
      const currentRoom = roomRef.current;
      roomRef.current = null;
      await stopRoomTracksAndDisconnect(currentRoom);
    }
    try {
      await meetingsApi.leave(code);
    } catch {
      // ignore
    }
    clearStoredMeetingToken(code);
    navigate('/');
  };

  const handleEndForAll = async () => {
    explicitLeaveRef.current = true;
    if (roomRef.current) {
      const currentRoom = roomRef.current;
      roomRef.current = null;
      await stopRoomTracksAndDisconnect(currentRoom);
    }
    try {
      await meetingsApi.end(code);
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
    clearStoredMeetingToken(code);
    navigate(user ? `/meetings/${code}/summary` : '/');
  };

  // Build LiveKit track map indexed by participantIdentity
  const trackMap = new Map();
  let screenShareInfo = null;
  const room = roomRef.current;

  if (room) {
    const collectTracks = (lkParticipant) => {
      const camPub = lkParticipant.getTrackPublication(Track.Source.Camera);
      const micPub = lkParticipant.getTrackPublication(Track.Source.Microphone);
      const screenPub = lkParticipant.getTrackPublication(Track.Source.ScreenShare);
      const screenAudioPub = lkParticipant.getTrackPublication(Track.Source.ScreenShareAudio);
      const camTrack = camPub?.track || null;
      const screenTrack = screenPub?.track || null;
      const screenAudioTrack = screenAudioPub?.track || null;
      const isSelfParticipant = lkParticipant.identity === room.localParticipant?.identity;

      trackMap.set(lkParticipant.identity, {
        videoTrack: camTrack,
        videoPublication: camPub || null,
        audioTrack: micPub?.track || null,
        audioPublication: micPub || null,
        screenTrack,
        screenPublication: screenPub || null,
        screenAudioTrack,
      });
      if (
        screenTrack &&
        !screenPub.isMuted &&
        screenTrack.mediaStreamTrack?.readyState !== 'ended'
      ) {
        const hasAudio = Boolean(
          screenAudioTrack &&
            !screenAudioPub.isMuted &&
            screenAudioTrack.mediaStreamTrack?.readyState !== 'ended'
        );
        screenShareInfo = {
          presenterIdentity: lkParticipant.identity,
          presenterName: lkParticipant.name || lkParticipant.identity,
          track: screenTrack,
          audioTrack: isSelfParticipant ? null : screenAudioTrack,
          hasAudio,
        };
      }
    };
    collectTracks(room.localParticipant);
    room.remoteParticipants.forEach(collectTracks);
  }
  void trackVersion;

  if (!screenShareInfo && meetingState.meeting?.screenSharePolicy?.activeSharerIdentity) {
    const sharerId = meetingState.meeting.screenSharePolicy.activeSharerIdentity;
    const isSelfSharer = sharerId === meetingState.self?.participantIdentity;
    const remoteLk = room?.remoteParticipants?.get(sharerId);
    const liveRemoteHasScreen = Boolean(
      remoteLk?.getTrackPublication(Track.Source.ScreenShare)?.track
    );
    // Avoid ghost presentation layout if LiveKit confirms the sharer no longer publishes a screen track
    const shouldSuppressStaleFallback =
      Boolean(livekitConfigured && room?.state === 'connected') &&
      (isSelfSharer || (remoteLk && !liveRemoteHasScreen));

    if (!shouldSuppressStaleFallback) {
      const sharer = meetingState.participants.find(
        (p) => p.participantIdentity === sharerId
      );
      if (sharer) {
        screenShareInfo = {
          presenterIdentity: sharer.participantIdentity,
          presenterName: sharer.displayName,
          track: null,
        };
      }
    }
  }

  // Loading / Connecting View
  if (waitingStatus === 'loading' && !meetingState.meeting) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-canvas)] px-4">
        <div className="w-full max-w-sm rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center shadow-[var(--shadow-sm)] space-y-4">
          <MeridianLogo className="justify-center" />
          <Loader2 className="mx-auto h-6 w-6 animate-spin text-[var(--accent-primary)]" />
          <p className="text-sm text-[var(--text-secondary)]">Connecting to meeting...</p>
        </div>
      </div>
    );
  }

  // Waiting Room View
  if (waitingStatus === 'waiting') {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-canvas)] px-4">
        <div className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center shadow-[var(--shadow-md)] space-y-5">
          <MeridianLogo className="justify-center" />
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)]">
            <Loader2 className="h-7 w-7 animate-spin" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl font-semibold">
              {waitingReason === 'WAITING_FOR_HOST'
                ? 'Waiting for the host to start the meeting'
                : 'Asking to be let in...'}
            </h1>
            <p className="text-sm text-[var(--text-secondary)]">
              You will join automatically once the host admits you.
            </p>
          </div>
          <Button variant="outline" onClick={handleLeave}>
            Cancel & leave
          </Button>
        </div>
      </div>
    );
  }

  const isPrimaryHost =
    Boolean(user) && String(meetingState.meeting?.hostId) === String(user?.id || user?._id);

  const liveLocalTruth =
    livekitConfigured && room?.localParticipant && !mediaApplyingRef.current
      ? readLocalMediaTruth(room)
      : null;
  const fallbackIntent = initialMediaIntentRef.current || readTabMediaIntent(code, prefs);
  const effectiveSelf = meetingState.self
    ? liveLocalTruth
      ? {
          ...meetingState.self,
          isMuted: liveLocalTruth.micMuted,
          isCameraOff: liveLocalTruth.camOff,
          isScreenSharing: liveLocalTruth.screenSharing,
        }
      : {
          ...meetingState.self,
          isMuted: Boolean(meetingState.self.isObserver || fallbackIntent.micMuted),
          isCameraOff: Boolean(meetingState.self.isObserver || fallbackIntent.camOff),
        }
    : null;

  const selfTracks = trackMap.get(meetingState.self?.participantIdentity) || {};
  const showFloatingPip =
    Boolean(effectiveSelf) &&
    ((meetingState.participants.length >= 2 && floatSelfView) ||
      (isPresenting && floatingScreenShare));

  const panelTitles = {
    people: `Participants (${meetingState.participants.length})`,
    chat: 'In-call messages',
    activities: 'Activities',
    info: 'Meeting details',
  };

  return (
    <div
      ref={stageContainerRef}
      className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-stage)] text-[var(--text-primary)]"
    >
      <MeetingHeader
        meeting={meetingState.meeting}
        socketConnected={meetingState.socketConnected}
        activeBreakoutRoom={meetingState.activeBreakoutRoom}
      />

      <MeetingRecoveryBanner
        meetingCode={code}
        meetingToken={meetingToken}
        room={roomRef.current}
        socketConnected={meetingState.socketConnected}
        messages={meetingState.messages}
      />

      {/* Alert / Disclosure Banners */}
      {!livekitConfigured && (
        <div className="flex items-center justify-center gap-2 bg-[var(--warning-soft)] px-4 py-1.5 text-xs text-[var(--warning)] border-b border-[var(--warning)]/25">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>
            LiveKit Cloud credentials are not configured in backend/.env. Chat, polls, Q&A,
            whiteboard, and host controls work normally; add LiveKit credentials for WebRTC A/V.
          </span>
        </div>
      )}

      {audioPlaybackBlocked && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 bg-[var(--danger-soft)] px-4 py-2 text-xs border-b border-[var(--danger)]/25"
        >
          <span className="font-medium text-[var(--danger)]">
            Your browser blocked audio playback for remote participants.
          </span>
          <Button
            size="sm"
            variant="destructive"
            className="h-7 text-xs"
            onClick={async () => {
              try {
                if (roomRef.current) {
                  await roomRef.current.startAudio();
                  setAudioPlaybackBlocked(!roomRef.current.canPlaybackAudio);
                } else {
                  setAudioPlaybackBlocked(false);
                }
                document.querySelectorAll('audio').forEach((a) => {
                  a.play().catch(() => {});
                });
              } catch {
                toast.error('Please allow audio playback in your browser and try again.');
              }
            }}
          >
            Enable Audio
          </Button>
        </div>
      )}

      {duplicateTabConflict && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 bg-[var(--warning-soft)] px-4 py-2 text-xs text-[var(--warning)] border-b border-[var(--warning)]/25"
        >
          <span className="font-medium">
            This meeting is active in another browser tab — audio and video paused in this tab to avoid conflicts.
          </span>
          {livekitUrlTokenRef.current && (
            <Button
              size="sm"
              variant="secondary"
              className="h-7 text-xs"
              onClick={() => connectLiveKit(livekitUrlTokenRef.current)}
            >
              Switch media to this tab
            </Button>
          )}
        </div>
      )}

      {meetingState.hostReconnecting && (
        <div
          role="status"
          className="flex items-center justify-center gap-2 bg-[var(--warning-soft)] px-4 py-1.5 text-xs text-[var(--warning)] border-b border-[var(--warning)]/25"
        >
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          <span>
            Host ({meetingState.hostReconnecting.hostName || 'Host'}) temporarily disconnected.
            Waiting for reconnection without interrupting the meeting or active recording.
          </span>
        </div>
      )}

      {meetingState.meeting?.recordingState === 'recording' && !recordingConsentAck && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--danger-soft)] px-4 py-2 text-xs border-b border-[var(--danger)]/20">
          <span className="flex items-center gap-2 font-medium text-[var(--danger)]">
            <Disc className="h-3.5 w-3.5 animate-pulse" />
            <span>
              This meeting is being recorded. By staying in the call, you consent to recording.{' '}
              <a
                href="/recording-policy"
                target="_blank"
                rel="noreferrer"
                className="underline font-normal"
              >
                Recording Policy
              </a>
            </span>
          </span>
          <Button
            size="sm"
            variant="secondary"
            className="h-7 text-xs"
            onClick={async () => {
              setRecordingConsentAck(true);
              await recordingsApi.consent(code).catch(() => {});
            }}
          >
            Got it
          </Button>
        </div>
      )}

      {meetingState.breakoutBroadcast && (
        <div className="flex items-center justify-between gap-2 bg-[var(--accent-soft)] px-4 py-2 text-xs">
          <span className="flex items-center gap-2">
            <Megaphone className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
            <strong>{meetingState.breakoutBroadcast.from}:</strong>{' '}
            {meetingState.breakoutBroadcast.message}
          </span>
          <button
            type="button"
            onClick={() => dispatch(setBreakoutBroadcast(null))}
            className="cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {activeObservers.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-500/15 border-b border-amber-500/30 px-4 py-1.5 text-xs text-amber-700 dark:text-amber-300">
          <span className="font-medium">
            Support Observer Mode active: {activeObservers.map((o) => o.observerName).join(', ')} (read-only diagnostics, mic/camera/recording disabled)
          </span>
        </div>
      )}

      {supportObserverRequests.length > 0 && meetingState.isModerator && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--accent-soft)] px-4 py-2 text-xs border-b border-[var(--border-subtle)]">
          <span>
            Support admin <strong>{supportObserverRequests[0].adminName}</strong> requests temporary read-only Observer Mode access: &ldquo;{supportObserverRequests[0].reason}&rdquo;
          </span>
          <div className="flex gap-2">
            <Button
              size="sm"
              className="h-7 text-xs"
              onClick={async () => {
                const reqItem = supportObserverRequests[0];
                try {
                  await meetingsApi.respondObserverRequest(code, reqItem.id, 'approve');
                  toast.success('Observer access approved (visible badge shown to all attendees)');
                } catch (err) {
                  toast.error(getApiErrorMessage(err));
                }
                setSupportObserverRequests((q) => q.slice(1));
              }}
            >
              Approve Observer
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={async () => {
                const reqItem = supportObserverRequests[0];
                await meetingsApi.respondObserverRequest(code, reqItem.id, 'deny').catch(() => {});
                setSupportObserverRequests((q) => q.slice(1));
              }}
            >
              Deny
            </Button>
          </div>
        </div>
      )}

      {shareApprovalQueue.length > 0 && meetingState.isModerator && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--accent-soft)] px-4 py-2 text-xs border-b border-[var(--border-subtle)]">
          <span>
            <strong>{shareApprovalQueue[0].displayName}</strong> is requesting to share their screen.
          </span>
          <div className="flex gap-2">
            <Button
              size="sm"
              className="h-7 text-xs"
              onClick={async () => {
                const target = shareApprovalQueue[0];
                await emitWithAck('screenshare:decision', {
                  meetingCode: code,
                  targetIdentity: target.participantIdentity,
                  approved: true,
                });
                setShareApprovalQueue((q) => q.slice(1));
              }}
            >
              Allow
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={async () => {
                const target = shareApprovalQueue[0];
                await emitWithAck('screenshare:decision', {
                  meetingCode: code,
                  targetIdentity: target.participantIdentity,
                  approved: false,
                });
                setShareApprovalQueue((q) => q.slice(1));
              }}
            >
              Decline
            </Button>
          </div>
        </div>
      )}

      {/* Main Stage + Slide-over Side Panel */}
      <div className="relative flex flex-1 min-h-0 overflow-hidden p-3 sm:p-4 gap-4">
        <div ref={pipStageRef} className="relative flex-1 min-w-0 flex flex-col">
          <div className="flex-1 min-h-0">
            <VideoStage
              meetingCode={code}
              participants={meetingState.participants}
              selfIdentity={effectiveSelf?.participantIdentity}
              trackMap={trackMap}
              screenShareInfo={screenShareInfo}
              layout={meetingState.layout}
              pinnedIdentity={meetingState.pinnedIdentity}
              spotlightIdentity={meetingState.meeting?.spotlightIdentity || ''}
              activeSpeakerIdentity={meetingState.activeSpeakerIdentity}
              prefs={prefs}
              isModerator={meetingState.isModerator}
              hideSelfFromGrid={
                showFloatingPip && floatSelfView && meetingState.participants.length >= 2
              }
              floatingScreenShare={floatingScreenShare}
              screenShareLayout={prefs.screenShareLayout}
              onChangeScreenShareLayout={(val) =>
                dispatch(updateMediaPrefs({ screenShareLayout: val }))
              }
              onToggleFloatingScreenShare={setFloatingScreenShare}
              onTogglePin={(id) => dispatch(setPinnedIdentity(id))}
              onToggleSpotlight={meetingState.isModerator ? handleToggleSpotlight : undefined}
              onStopPresenting={handleStopAnyPresentation}
              onAudioPlaybackBlocked={() => setAudioPlaybackBlocked(true)}
              onLocalCameraRecoveryNeeded={handleRecoverLocalCamera}
              participantActions={{
                onMuteParticipant: (id) => participantsApi.mute(code, id),
                onToggleCanSpeak: (id, canSpeak) =>
                  participantsApi.updatePermissions(code, id, { canSpeak }),
                onToggleCanVideo: (id, canShareVideo) =>
                  participantsApi.updatePermissions(code, id, { canShareVideo }),
                onToggleCoHost: (id, role) => participantsApi.updateRole(code, id, role),
                onRemoveParticipant: (id, blockRejoin) =>
                  participantsApi.remove(code, id, blockRejoin),
              }}
            />
          </div>
          <FloatingMediaPip
            meetingCode={code}
            containerRef={pipStageRef}
            selfParticipant={effectiveSelf}
            selfVideoTrack={selfTracks.videoTrack}
            mirrorVideo={prefs.mirrorVideo}
            lowLightEnhance={prefs.lowLightEnhance}
            isSelfPresenting={isPresenting}
            selfScreenTrack={selfTracks.screenTrack}
            floatingScreenShare={floatingScreenShare}
            onExpandPresentation={() => setFloatingScreenShare(false)}
            onStopScreenShare={handleStopAnyPresentation}
            onLocalCameraRecoveryNeeded={handleRecoverLocalCamera}
            visible={showFloatingPip}
          />

          <LiveCaptionsBar
            meetingCode={code}
            enabled={prefs.captionsEnabled}
            language={prefs.captionLanguage}
            self={effectiveSelf}
            isMicMuted={effectiveSelf?.isMuted ?? prefs.micMuted}
          />
        </div>

        {/* Desktop Side Panel & Mobile Sheet */}
        <AnimatePresence>
          {meetingState.activePanel && (
            <motion.aside
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 24 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-x-2 bottom-20 top-16 z-40 md:static md:inset-auto md:w-[360px] shrink-0 flex flex-col rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-lg)] overflow-hidden"
            >
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
                <h2 className="text-sm font-semibold">
                  {panelTitles[meetingState.activePanel] || 'Panel'}
                </h2>
                <button
                  type="button"
                  aria-label="Close panel"
                  onClick={() => dispatch(setActivePanel(meetingState.activePanel))}
                  className="rounded-full p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface-subtle)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-hidden p-4">
                {meetingState.activePanel === 'people' && (
                  <ParticipantsPanel
                    meetingCode={code}
                    participants={meetingState.participants}
                    waitingRoom={meetingState.waitingRoom}
                    selfIdentity={meetingState.self?.participantIdentity}
                    isModerator={meetingState.isModerator}
                    isPrimaryHost={isPrimaryHost}
                    pinnedIdentity={meetingState.pinnedIdentity}
                    spotlightIdentity={meetingState.meeting?.spotlightIdentity || ''}
                    onTogglePin={(id) => dispatch(setPinnedIdentity(id))}
                    onToggleSpotlight={meetingState.isModerator ? handleToggleSpotlight : undefined}
                  />
                )}
                {meetingState.activePanel === 'chat' && (
                  <ChatPanel
                    meetingCode={code}
                    meeting={meetingState.meeting}
                    messages={meetingState.messages}
                    participants={meetingState.participants}
                    self={meetingState.self}
                    isModerator={meetingState.isModerator}
                  />
                )}
                {meetingState.activePanel === 'activities' && (
                  <ActivitiesPanel
                    meetingCode={code}
                    meeting={meetingState.meeting}
                    participants={meetingState.participants}
                    self={meetingState.self}
                    isModerator={meetingState.isModerator}
                    onSwitchLiveKitRoom={handleSwitchLiveKitRoom}
                  />
                )}
                {meetingState.activePanel === 'info' && (
                  <MeetingInfoPanel
                    meetingCode={code}
                    meeting={meetingState.meeting}
                    room={roomRef.current}
                    socketConnected={meetingState.socketConnected}
                    mediaErrors={mediaErrors}
                    audioPlaybackBlocked={audioPlaybackBlocked}
                  />
                )}
              </div>
            </motion.aside>
          )}
        </AnimatePresence>
      </div>

      <ReactionsOverlay />

      <MeetingToolbar
        room={roomRef.current}
        meeting={meetingState.meeting}
        self={effectiveSelf}
        localMediaTruth={liveLocalTruth}
        mediaErrors={mediaErrors}
        audioPlaybackBlocked={audioPlaybackBlocked}
        isModerator={meetingState.isModerator}
        isPrimaryHost={isPrimaryHost}
        isPresenting={isPresenting}
        floatingScreenShare={floatingScreenShare}
        showSelfPip={floatSelfView}
        onToggleFloatingScreenShare={setFloatingScreenShare}
        onToggleSelfPip={setFloatSelfView}
        onToggleMic={handleToggleMic}
        onToggleCam={handleToggleCam}
        onToggleHand={() => emitWithAck('hand:toggle', { meetingCode: code }).catch(() => {})}
        onSendReaction={(emoji) =>
          emitWithAck('reaction:send', { meetingCode: code, emoji }).catch((err) =>
            toast.error(err.message)
          )
        }
        onToggleScreenShare={handleToggleScreenShare}
        onToggleFullscreen={() => {
          if (!document.fullscreenElement) {
            stageContainerRef.current?.requestFullscreen?.().catch(() => {});
          } else {
            document.exitFullscreen?.().catch(() => {});
          }
        }}
        onTogglePip={() => openFloatingMeetingWindow({ silent: false })}
        onLeaveClick={() => {
          if (meetingState.isModerator) {
            setLeaveDialogOpen(true);
          } else {
            handleLeave();
          }
        }}
        onEndMeetingClick={handleEndForAll}
        recordingControls={recordingControls}
      />

      <ChatToastOverlay
        toasts={chatToasts}
        previewMode={user?.preferences?.notifications?.chatPreviewMode || 'full'}
        onOpenChat={(item) => {
          dispatch(setActivePanel('chat'));
          setChatToasts((prev) => prev.filter((x) => x.id !== item.id));
        }}
        onDismiss={(id) => setChatToasts((prev) => prev.filter((x) => x.id !== id))}
      />

      <RecordingDestinationModal
        open={recordingModalOpen}
        onOpenChange={setRecordingModalOpen}
        meetingCode={code}
        onConfirmStart={recordingControls.start}
      />

      {/* Host Leave vs End For All Dialog */}
      <Dialog open={leaveDialogOpen} onOpenChange={setLeaveDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Leave or end meeting?</DialogTitle>
            <DialogDescription>
              You can leave the call while others continue, or end the meeting for everyone.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
            <Button variant="secondary" className="flex-1" onClick={handleLeave}>
              Leave just for me
            </Button>
            <Button variant="destructive" className="flex-1" onClick={handleEndForAll}>
              End meeting for everyone
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Meeting Ended Modal */}
      <Dialog open={Boolean(endedNotice)} onOpenChange={() => {}}>
        <DialogContent hideClose>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-[var(--accent-primary)]" />
              Meeting ended
            </DialogTitle>
            <DialogDescription>{endedNotice}</DialogDescription>
          </DialogHeader>
          <div className="flex gap-2.5 pt-2">
            <Button variant="secondary" className="flex-1" onClick={() => navigate('/')}>
              Return home
            </Button>
            {user && (
              <Button
                className="flex-1"
                onClick={() => navigate(`/meetings/${code}/summary`)}
              >
                View summary
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
