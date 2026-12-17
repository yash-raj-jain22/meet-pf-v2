import React, { useEffect, useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import { RoomEvent } from 'livekit-client';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { chatApi } from '@/api/endpoints';
import { getMeetingSocket, emitWithAck } from '@/services/socket';
import { hydrateMeetingState, mergeChatHistory } from '@/store/meetingSlice';
import { Button } from '@/components/ui/button';

export function MeetingRecoveryBanner({
  meetingCode,
  meetingToken,
  room,
  socketConnected,
  messages,
}) {
  const dispatch = useDispatch();
  const [browserOnline, setBrowserOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [lkState, setLkState] = useState(room?.state || 'connected');
  const [recovering, setRecovering] = useState(false);
  const [showDisconnectedBanner, setShowDisconnectedBanner] = useState(false);

  const wasConnectedOnceRef = useRef(false);
  const hadSocketDropRef = useRef(false);
  const latestSeqRef = useRef(0);

  useEffect(() => {
    const maxSeq = (messages || []).reduce((acc, m) => Math.max(acc, m.seq || 0), 0);
    latestSeqRef.current = maxSeq;
  }, [messages]);

  useEffect(() => {
    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => {
      setBrowserOnline(false);
      setShowDisconnectedBanner(true);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (!room) return undefined;
    setLkState(room.state);
    const onStateChanged = (nextState) => {
      setLkState(nextState);
    };
    room.on(RoomEvent.ConnectionStateChanged, onStateChanged);
    return () => {
      room.off(RoomEvent.ConnectionStateChanged, onStateChanged);
    };
  }, [room]);

  const recoverMeetingState = async (showFeedback = false) => {
    if (!meetingCode) return;
    setRecovering(true);
    try {
      const sock = getMeetingSocket();
      if (sock && !sock.connected) {
        sock.connect();
      }
      if (sock?.connected) {
        const res = await emitWithAck('meeting:join_room', {
          meetingCode,
          ...(meetingToken ? { meetingToken } : {}),
        }).catch(() => null);
        if (res?.data?.state) {
          dispatch(hydrateMeetingState(res.data.state));
        } else {
          const syncRes = await emitWithAck('meeting:sync_state', { meetingCode }).catch(() => null);
          if (syncRes?.data) {
            dispatch(hydrateMeetingState(syncRes.data));
          }
        }
      }
      const hist = await chatApi.history(meetingCode, latestSeqRef.current).catch(() => null);
      if (hist?.messages?.length) {
        dispatch(mergeChatHistory(hist.messages));
      }
      if (showFeedback) {
        toast.success('Meeting connection synchronized');
      }
    } catch {
      if (showFeedback) {
        toast.error('Unable to sync meeting state yet. Retrying automatically.');
      }
    } finally {
      setRecovering(false);
    }
  };

  // Detect socket drops & auto-recover state + missed chat messages once socket returns
  useEffect(() => {
    if (socketConnected) {
      if (wasConnectedOnceRef.current && hadSocketDropRef.current) {
        hadSocketDropRef.current = false;
        recoverMeetingState(false);
      }
      wasConnectedOnceRef.current = true;
      setShowDisconnectedBanner(false);
      return undefined;
    }

    if (!wasConnectedOnceRef.current) return undefined;
    hadSocketDropRef.current = true;
    const timer = setTimeout(() => {
      setShowDisconnectedBanner(true);
    }, 1500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socketConnected]);

  const lkReconnecting = Boolean(room) && (lkState === 'reconnecting' || lkState === 'disconnected');
  const shouldShow = !browserOnline || showDisconnectedBanner || lkReconnecting;

  if (!shouldShow) return null;

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 bg-[var(--warning-soft)] px-4 py-2 text-xs text-[var(--warning)] border-b border-[var(--warning)]/25"
    >
      <span className="flex items-center gap-2 font-medium">
        {!browserOnline ? (
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
        )}
        {!browserOnline
          ? 'Network offline. Waiting for internet connection to resume the call...'
          : 'Temporary connection issue detected. Attempting automatic recovery without changing your mic or camera state...'}
      </span>
      <Button
        size="sm"
        variant="secondary"
        className="h-7 text-xs"
        disabled={!browserOnline || recovering}
        onClick={() => recoverMeetingState(true)}
      >
        <RefreshCw className={`h-3 w-3 ${recovering ? 'animate-spin' : ''}`} />
        Reconnect now
      </Button>
    </div>
  );
}
