import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './AuthContext';
import { getMobileSocket } from '../services/socket';
import { MobileLiveVoiceClient } from '../services/liveVoiceService';

const LiveVoiceContext = createContext(null);

const INITIAL_STATE = {
  status: 'idle',
  roomId: null,
  roomName: '',
  lastRoomId: null,
  selfSocketId: null,
  connectedAt: null,
  muted: false,
  deafened: false,
  speakerOn: true,
  pttMode: false,
  pttActive: false,
  speaking: false,
  locallyMutedPeers: [],
  error: '',
  participants: [],
  peerStates: {},
};

export function LiveVoiceProvider({ children }) {
  const {
    user,
    socketVersion,
    clearNowPlayingVoice,
    registerBeforeLogoutHook,
    setLiveVoiceActiveCheck,
  } = useAuth();
  const [rooms, setRooms] = useState([]);
  const [voiceState, setVoiceState] = useState(INITIAL_STATE);
  const clientRef = useRef(null);
  const roomsRef = useRef([]);
  roomsRef.current = rooms;

  useEffect(() => {
    const client = new MobileLiveVoiceClient({
      onStateChange: (snapshot) => setVoiceState(snapshot),
    });
    clientRef.current = client;
    const unregLogout = registerBeforeLogoutHook?.(() => {
      client.leaveRoom();
    });
    setLiveVoiceActiveCheck?.(
      () => client.status === 'connected' || client.status === 'connecting'
    );
    return () => {
      unregLogout?.();
      setLiveVoiceActiveCheck?.(null);
      client.destroy();
      clientRef.current = null;
    };
  }, [registerBeforeLogoutHook, setLiveVoiceActiveCheck]);

  // Bind presence & signaling listeners whenever user is logged in and socket connects
  useEffect(() => {
    if (!user?.id) {
      clientRef.current?.leaveRoom();
      clientRef.current?.detachSocket();
      setRooms([]);
      return undefined;
    }

    let boundSocket = null;
    const handlePresence = (payload) => {
      if (Array.isArray(payload?.rooms)) {
        setRooms(payload.rooms);
      }
    };
    const handleRoomUpdate = ({ roomId, participants }) => {
      if (!roomId || !Array.isArray(participants)) return;
      if (!roomsRef.current.some((r) => r.roomId === roomId)) {
        boundSocket?.emit('voice_room:list');
        return;
      }
      setRooms((prev) =>
        prev.map((r) => (r.roomId === roomId ? { ...r, participants } : r))
      );
    };
    const handleConnect = () => {
      boundSocket?.emit('voice_room:list');
    };

    let poll = null;
    const bindIfReady = () => {
      const sock = getMobileSocket();
      if (!sock || sock === boundSocket) return;
      if (boundSocket) {
        boundSocket.off('voice_room:presence', handlePresence);
        boundSocket.off('voice_room:room_update', handleRoomUpdate);
        boundSocket.off('connect', handleConnect);
      }
      boundSocket = sock;
      clientRef.current?.attachSocket(sock);
      sock.on('voice_room:presence', handlePresence);
      sock.on('voice_room:room_update', handleRoomUpdate);
      sock.on('connect', handleConnect);
      if (sock.connected) {
        sock.emit('voice_room:list');
      }
      if (poll) {
        clearInterval(poll);
        poll = null;
      }
    };

    bindIfReady();
    // AuthContext connects socket asynchronously right after login; stop polling once bound
    if (!boundSocket) {
      poll = setInterval(bindIfReady, 1000);
    }

    return () => {
      if (poll) clearInterval(poll);
      if (boundSocket) {
        boundSocket.off('voice_room:presence', handlePresence);
        boundSocket.off('voice_room:room_update', handleRoomUpdate);
        boundSocket.off('connect', handleConnect);
      }
      clientRef.current?.leaveRoom();
      clientRef.current?.detachSocket();
    };
  }, [user?.id, socketVersion]);

  const refreshRooms = useCallback(() => {
    const sock = getMobileSocket();
    if (sock?.connected) {
      sock.emit('voice_room:list');
    }
  }, []);

  const joinRoom = useCallback(
    async (roomId) => {
      clearNowPlayingVoice?.();
      const sock = getMobileSocket();
      return clientRef.current?.joinRoom(sock, roomId);
    },
    [clearNowPlayingVoice]
  );

  const leaveRoom = useCallback(() => {
    clientRef.current?.leaveRoom();
  }, []);

  const toggleMute = useCallback(() => {
    clientRef.current?.toggleMute();
  }, []);

  const toggleDeafen = useCallback(() => {
    clientRef.current?.toggleDeafen();
  }, []);

  const toggleSpeaker = useCallback(() => {
    clientRef.current?.toggleSpeaker();
  }, []);

  const setPttMode = useCallback((enabled) => {
    clientRef.current?.setPttMode(enabled);
  }, []);

  const setPttActive = useCallback((active) => {
    clientRef.current?.setPttActive(active);
  }, []);

  const togglePeerLocalMute = useCallback((socketId) => {
    clientRef.current?.togglePeerLocalMute(socketId);
  }, []);

  const clearError = useCallback(() => {
    clientRef.current?.clearError();
  }, []);

  const totalOnlineInVoice = useMemo(
    () =>
      rooms.reduce((sum, r) => sum + (Array.isArray(r.participants) ? r.participants.length : 0), 0),
    [rooms]
  );

  return (
    <LiveVoiceContext.Provider
      value={{
        rooms,
        voiceState,
        totalOnlineInVoice,
        refreshRooms,
        joinRoom,
        leaveRoom,
        toggleMute,
        toggleDeafen,
        toggleSpeaker,
        setPttMode,
        setPttActive,
        togglePeerLocalMute,
        clearError,
      }}
    >
      {children}
    </LiveVoiceContext.Provider>
  );
}

export function useLiveVoice() {
  const ctx = useContext(LiveVoiceContext);
  if (!ctx) throw new Error('useLiveVoice must be used inside LiveVoiceProvider');
  return ctx;
}
