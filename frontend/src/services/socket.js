import { io } from 'socket.io-client';
import { getStoredAccessToken } from '@/api/client';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || window.location.origin;

let socket = null;

export function getTabSessionId() {
  try {
    let existing = sessionStorage.getItem('meridian_tab_id');
    if (!existing) {
      existing =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      sessionStorage.setItem('meridian_tab_id', existing);
    }
    return existing;
  } catch {
    return `tab_${Date.now().toString(36)}`;
  }
}

export function connectMeetingSocket({ meetingToken }) {
  if (socket) {
    socket.disconnect();
    socket = null;
  }

  socket = io(SOCKET_URL, {
    withCredentials: true,
    auth: (cb) => {
      const accessToken = getStoredAccessToken();
      cb({
        tabSessionId: getTabSessionId(),
        ...(meetingToken ? { meetingToken } : {}),
        ...(accessToken ? { accessToken } : {}),
      });
    },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 8000,
  });

  return socket;
}

export function getMeetingSocket() {
  return socket;
}

export function disconnectMeetingSocket() {
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }
}

export function emitWithAck(event, payload, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    if (!socket || !socket.connected) {
      reject(new Error('Real-time connection unavailable'));
      return;
    }
    socket.timeout(timeoutMs).emit(event, payload, (err, response) => {
      if (err) {
        reject(new Error('Socket acknowledgement timed out'));
        return;
      }
      if (response && response.ok === false) {
        reject(new Error(response.error || 'Action rejected by server'));
        return;
      }
      resolve(response);
    });
  });
}
