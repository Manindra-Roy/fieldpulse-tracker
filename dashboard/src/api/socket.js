import { io } from 'socket.io-client';
import { getAuthToken } from './client';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || window.location.origin;

let socketInstance = null;
let pendingDisconnectTimer = null;

export function connectSocket({ forceReconnect = false } = {}) {
  if (pendingDisconnectTimer) {
    clearTimeout(pendingDisconnectTimer);
    pendingDisconnectTimer = null;
  }

  const token = getAuthToken();
  if (!token) return null;

  if (socketInstance) {
    socketInstance.auth = { token };
    if (forceReconnect) {
      socketInstance.disconnect();
      socketInstance.connect();
    } else if (!socketInstance.connected) {
      socketInstance.connect();
    }
    return socketInstance;
  }

  socketInstance = io(SOCKET_URL, {
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 2000,
    reconnectionAttempts: Infinity,
  });

  return socketInstance;
}

export function disconnectSocket({ defer = false } = {}) {
  if (pendingDisconnectTimer) {
    clearTimeout(pendingDisconnectTimer);
    pendingDisconnectTimer = null;
  }

  const doDisconnect = () => {
    if (socketInstance) {
      socketInstance.disconnect();
      socketInstance = null;
    }
  };

  if (defer) {
    pendingDisconnectTimer = setTimeout(() => {
      pendingDisconnectTimer = null;
      doDisconnect();
    }, 100);
    return;
  }

  doDisconnect();
}

export function getSocket() {
  return socketInstance;
}
