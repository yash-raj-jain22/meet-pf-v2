import { io } from 'socket.io-client';
import { getStoredAccessToken } from '@/api/client';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || window.location.origin;

let userSocket = null;

export function connectUserSocket() {
  userSocket = io(SOCKET_URL, {
    withCredentials: true,
    auth: (cb) => {
      const token = getStoredAccessToken();
      cb(token ? { accessToken: token } : {});
    },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: 10,
    reconnectionDelay: 1500,
    reconnectionDelayMax: 10000,
  });

  return userSocket;
}

export function disconnectUserSocket() {
  if (userSocket) {
    userSocket.removeAllListeners();
    userSocket.disconnect();
    userSocket = null;
  }
}
