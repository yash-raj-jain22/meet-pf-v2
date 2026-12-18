import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { AnimatePresence, motion } from 'framer-motion';
import { ConnectionQuality, Room, RoomEvent, Track } from 'livekit-client';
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
  clearStoredMeetingToken,
  getApiErrorMessage,
  getStoredMeetingToken,
  setStoredMeetingToken,
} from '@/api/client';
import {
  addWaitingParticipant,
  applyWhiteboardOp,
  hydrateMeetingState,
  pushCaptionSegment,
  pushReaction,
  removeParticipantById,
  removeQuestionById,
  removeReaction,
  resetMeetingState,
  setActiveBreakoutRoom,
  setActivePanel,
  setActiveSpeakerIdentity,
  setBreakoutBroadcast,
  setBreakoutRooms,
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
} from '@/services/socket';
import {
  applyLocalAudioSettings,
  applyLocalVideoQuality,
  applyRemoteQualityPreferences,
  applyVideoBackgroundEffect,
} from '@/services/mediaEngine';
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
  const [endedNotice, setEndedNotice] = useState('');

  const roomRef = useRef(null);
  const clientRecorderRef = useRef(null);
  const stageContainerRef = useRef(null);
  const pipStageRef = useRef(null);
  const pttActiveRef = useRef(false);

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

  // Connect / Switch LiveKit Room
  const connectLiveKit = useCallback(
    async ({ url, token }) => {
      if (roomRef.current) {
        roomRef.current.removeAllListeners();
        await roomRef.current.disconnect();
        roomRef.current = null;
      }

      if (!url || !token) {
        setLivekitConfigured(false);
        return;
      }
      setLivekitConfigured(true);

      const room = new Room({
        adaptiveStream: true,
        dynacast: true,
        stopLocalTrackOnUnpublish: true,
      });

      const bump = () => setTrackVersion((v) => v + 1);

      room
        .on(RoomEvent.TrackSubscribed, () => {
          applyRemoteQualityPreferences(room, store.getState().mediaPrefs);
          bump();
        })
        .on(RoomEvent.TrackUnsubscribed, bump)
        .on(RoomEvent.LocalTrackPublished, (pub) => {
          const latestPrefs = store.getState().mediaPrefs;
          if (pub.source === Track.Source.ScreenShare) setIsPresenting(true);
          if (
            pub.source === Track.Source.Camera &&
            pub.videoTrack &&
            latestPrefs.backgroundEffect !== 'none'
          ) {
            applyVideoBackgroundEffect(
              pub.videoTrack,
              latestPrefs.backgroundEffect,
              latestPrefs.virtualBackgroundId
            ).catch(() => {});
          }
          bump();
        })
        .on(RoomEvent.LocalTrackUnpublished, (pub) => {
          if (pub.source === Track.Source.ScreenShare) setIsPresenting(false);
          bump();
        })
        .on(RoomEvent.TrackMuted, bump)
        .on(RoomEvent.TrackUnmuted, bump)
        .on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
          dispatch(setActiveSpeakerIdentity(speakers[0]?.identity || null));
        })
        .on(RoomEvent.ConnectionQualityChanged, (quality, participant) => {
          if (participant?.isLocal) {
            emitWithAck('participant:media_state', {
              meetingCode: code,
              connectionQuality: mapLkQuality(quality),
            }).catch(() => {});
          }
        })
        .on(RoomEvent.Reconnecting, () => toast.info('Reconnecting audio & video...'))
        .on(RoomEvent.Reconnected, () => toast.success('Media connection restored'));

      await room.connect(url, token);
      roomRef.current = room;

      const livePrefs = store.getState().mediaPrefs;
      try {
        if (!livePrefs.micMuted) {
          await room.localParticipant.setMicrophoneEnabled(true);
          await applyLocalAudioSettings(room, livePrefs);
        }
      } catch (err) {
        toast.warning(`Microphone unavailable: ${err.message}`);
      }

      try {
        if (!livePrefs.camOff) {
          await room.localParticipant.setCameraEnabled(true);
          await applyLocalVideoQuality(room, livePrefs);
        }
      } catch (err) {
        toast.warning(`Camera unavailable: ${err.message}`);
      }

      bump();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [code, dispatch]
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
        const ack = await emitWithAck('meeting:join_room', { meetingCode: code, meetingToken });
        if (ack?.data?.status === 'waiting') {
          setWaitingStatus('waiting');
          return;
        }
        if (ack?.data?.state) {
          dispatch(hydrateMeetingState(ack.data.state));
          setWaitingStatus('admitted');

          // Connect LiveKit if we don't have an active room yet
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
          }
        }
      } catch (err) {
        toast.error(err.message || 'Unable to connect to meeting');
        navigate(`/join/${code}`, { replace: true });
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

    socket.on('participant:joined', ({ participant }) => {
      dispatch(upsertParticipant(participant));
    });

    socket.on('participant:updated', ({ participant }) => {
      dispatch(upsertParticipant(participant));
      const latestSelf = store.getState().meeting.self;
      if (latestSelf?.participantIdentity === participant.participantIdentity) {
        const isMod = participant.role === 'host' || participant.role === 'cohost';
        if (!isMod && !participant.canSpeak) {
          roomRef.current?.localParticipant?.setMicrophoneEnabled(false).catch(() => {});
          dispatch(updateMediaPrefs({ micMuted: true }));
        }
        if (!isMod && !participant.canShareVideo) {
          roomRef.current?.localParticipant?.setCameraEnabled(false).catch(() => {});
          dispatch(updateMediaPrefs({ camOff: true }));
        }
      }
    });

    socket.on('participant:left', ({ participantIdentity }) => {
      dispatch(removeParticipantById(participantIdentity));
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

    socket.on('meeting:host_transferred', ({ participants }) => {
      dispatch(setParticipantsList(participants));
      toast.info('Host ownership was transferred');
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

    socket.on('chat:message', ({ message }) => {
      dispatch(upsertServerMessage(message));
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
        roomRef.current.removeAllListeners();
        roomRef.current.disconnect();
        roomRef.current = null;
      }
      disconnectMeetingSocket();
      dispatch(resetMeetingState());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, meetingToken]);

  // Push-to-Talk Spacebar Listener
  useEffect(() => {
    if (!prefs.pushToTalk) return undefined;

    const isInputFocused = (el) =>
      el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);

    const onKeyDown = async (e) => {
      if (e.code !== 'Space' || e.repeat || isInputFocused(document.activeElement)) return;
      if (!meetingState.self?.canSpeak && !meetingState.isModerator) return;
      if (!prefs.micMuted) return;
      e.preventDefault();
      pttActiveRef.current = true;
      await roomRef.current?.localParticipant?.setMicrophoneEnabled(true).catch(() => {});
      emitWithAck('participant:media_state', { meetingCode: code, isMuted: false }).catch(() => {});
    };

    const onKeyUp = async (e) => {
      if (e.code !== 'Space' || !pttActiveRef.current) return;
      e.preventDefault();
      pttActiveRef.current = false;
      await roomRef.current?.localParticipant?.setMicrophoneEnabled(false).catch(() => {});
      emitWithAck('participant:media_state', { meetingCode: code, isMuted: true }).catch(() => {});
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [prefs.pushToTalk, prefs.micMuted, code, meetingState.self?.canSpeak, meetingState.isModerator]);

  const handleToggleMic = async () => {
    const currentlyMuted = meetingState.self?.isMuted ?? prefs.micMuted;
    const nextMuted = !currentlyMuted;

    if (!nextMuted && !meetingState.self?.canSpeak && !meetingState.isModerator) {
      toast.error('Host has restricted unmuting right now');
      return;
    }

    dispatch(updateMediaPrefs({ micMuted: nextMuted }));
    try {
      if (roomRef.current) {
        await roomRef.current.localParticipant.setMicrophoneEnabled(!nextMuted);
      }
      await emitWithAck('participant:media_state', { meetingCode: code, isMuted: nextMuted });
    } catch (err) {
      toast.error(err.message || 'Could not change microphone state');
    }
  };

  const handleToggleCam = async () => {
    const currentlyOff = meetingState.self?.isCameraOff ?? prefs.camOff;
    const nextOff = !currentlyOff;

    if (!nextOff && !meetingState.self?.canShareVideo && !meetingState.isModerator) {
      toast.error('Host has disabled participant video');
      return;
    }

    dispatch(updateMediaPrefs({ camOff: nextOff }));
    try {
      if (roomRef.current) {
        await roomRef.current.localParticipant.setCameraEnabled(!nextOff);
        if (!nextOff) {
          await applyLocalVideoQuality(roomRef.current, prefs);
        }
      }
      await emitWithAck('participant:media_state', { meetingCode: code, isCameraOff: nextOff });
    } catch (err) {
      toast.error(err.message || 'Could not change camera state');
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

    try {
      if (roomRef.current) {
        await roomRef.current.localParticipant.setScreenShareEnabled(enable, {
          audio: withAudio,
          selfBrowserSurface: 'exclude',
          surfaceSwitching: 'include',
        });
      }
      setIsPresenting(enable);
      await emitWithAck('screenshare:state', { meetingCode: code, sharing: enable });
    } catch (err) {
      if (err?.name !== 'NotAllowedError') {
        toast.error(err.message || 'Screen sharing failed');
      }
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
        if (res.recording.source === 'client_capture') {
          try {
            const recorder = new ClientMeetingRecorder({
              meetingCode: code,
              recordingId: res.recording._id,
              mode,
              destination: res.recording.destination || destination,
              recordingTitle: res.recording.title || meetingState.meeting?.title || 'Meeting Recording',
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

  const handleLeave = async () => {
    try {
      await meetingsApi.leave(code);
    } catch {
      // ignore
    }
    clearStoredMeetingToken(code);
    navigate('/');
  };

  const handleEndForAll = async () => {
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
      trackMap.set(lkParticipant.identity, {
        videoTrack: camPub?.track || null,
        videoPublication: camPub || null,
        audioTrack: micPub?.track || null,
        screenTrack: screenPub?.track || null,
      });
      if (screenPub?.track && !screenPub.isMuted) {
        screenShareInfo = {
          presenterIdentity: lkParticipant.identity,
          presenterName: lkParticipant.name || lkParticipant.identity,
          track: screenPub.track,
        };
      }
    };
    collectTracks(room.localParticipant);
    room.remoteParticipants.forEach(collectTracks);
  }
  void trackVersion;

  if (!screenShareInfo && meetingState.meeting?.screenSharePolicy?.activeSharerIdentity) {
    const sharer = meetingState.participants.find(
      (p) => p.participantIdentity === meetingState.meeting.screenSharePolicy.activeSharerIdentity
    );
    if (sharer) {
      screenShareInfo = {
        presenterIdentity: sharer.participantIdentity,
        presenterName: sharer.displayName,
        track: null,
      };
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

  const selfTracks = trackMap.get(meetingState.self?.participantIdentity) || {};
  const showFloatingPip =
    Boolean(meetingState.self) &&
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
              selfIdentity={meetingState.self?.participantIdentity}
              trackMap={trackMap}
              screenShareInfo={screenShareInfo}
              layout={meetingState.layout}
              pinnedIdentity={meetingState.pinnedIdentity}
              activeSpeakerIdentity={meetingState.activeSpeakerIdentity}
              prefs={prefs}
              isModerator={meetingState.isModerator}
              hideSelfFromGrid={
                showFloatingPip && floatSelfView && meetingState.participants.length >= 2
              }
              floatingScreenShare={floatingScreenShare}
              onToggleFloatingScreenShare={setFloatingScreenShare}
              onTogglePin={(id) => dispatch(setPinnedIdentity(id))}
              onStopPresenting={handleStopAnyPresentation}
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
            selfParticipant={meetingState.self}
            selfVideoTrack={selfTracks.videoTrack}
            mirrorVideo={prefs.mirrorVideo}
            lowLightEnhance={prefs.lowLightEnhance}
            isSelfPresenting={isPresenting}
            selfScreenTrack={selfTracks.screenTrack}
            floatingScreenShare={floatingScreenShare}
            onExpandPresentation={() => setFloatingScreenShare(false)}
            onStopScreenShare={handleStopAnyPresentation}
            visible={showFloatingPip}
          />

          <LiveCaptionsBar
            meetingCode={code}
            enabled={prefs.captionsEnabled}
            language={prefs.captionLanguage}
            self={meetingState.self}
            isMicMuted={meetingState.self?.isMuted ?? prefs.micMuted}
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
        self={meetingState.self}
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
        onTogglePip={async () => {
          const vid = document.querySelector('video[data-meridian-stage="true"]');
          if (vid && document.pictureInPictureEnabled) {
            try {
              if (document.pictureInPictureElement) {
                await document.exitPictureInPicture();
              } else {
                await vid.requestPictureInPicture();
              }
            } catch {
              toast.info('Picture-in-picture unavailable for active video');
            }
          }
        }}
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
