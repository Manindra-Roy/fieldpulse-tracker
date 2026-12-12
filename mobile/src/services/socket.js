import { io } from 'socket.io-client';
import { getSocketBaseUrl } from '../config/env';
import { getToken } from './api';

let socket = null;
let socketUrl = null;

export async function connectMobileSocket() {
  const token = await getToken();
  if (!token) return null;

  const nextUrl = await getSocketBaseUrl();

  if (socket && socketUrl === nextUrl) {
    socket.auth = { token };
    if (!socket.connected) socket.connect();
    return socket;
  }

  if (socket) {
    socket.disconnect();
    socket = null;
  }

  socketUrl = nextUrl;
  socket = io(nextUrl, {
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 2500,
    reconnectionDelayMax: 30000,
    randomizationFactor: 0.5,
    reconnectionAttempts: Infinity,
  });

  return socket;
}

export function disconnectMobileSocket(targetInstance = null) {
  if (!socket) return;
  if (targetInstance && socket !== targetInstance) {
    try {
      targetInstance.disconnect();
    } catch {
      // ignore
    }
    return;
  }
  socket.disconnect();
  socket = null;
  socketUrl = null;
}

export function getMobileSocket() {
  return socket;
}
