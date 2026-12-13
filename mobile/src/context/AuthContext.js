import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import {
  apiRequest,
  getToken,
  saveToken,
  setMobileUnauthorizedHandler,
} from '../services/api';
import { connectMobileSocket, disconnectMobileSocket } from '../services/socket';
import {
  registerFcmPushToken,
  presentLocalAlert,
  subscribeFcmTokenRotation,
} from '../services/notifications';
import { setActiveQueueUserId, stopBackgroundTracking } from '../services/locationTask';
import { clearQueuedLocationsForOtherUsers } from '../services/offlineQueue';
import {
  isMobileVoiceRecording,
  playMobileVoiceUrl,
  stopMobileVoicePlayback,
} from '../services/voiceService';

const CACHED_USER_KEY = 'jgm_agent_cached_user';
const AuthContext = createContext(null);

async function saveCachedUser(userObj) {
  try {
    if (userObj) {
      await SecureStore.setItemAsync(CACHED_USER_KEY, JSON.stringify(userObj));
    } else {
      await SecureStore.deleteItemAsync(CACHED_USER_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

async function getCachedUser() {
  try {
    const raw = await SecureStore.getItemAsync(CACHED_USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [latestPinEvent, setLatestPinEvent] = useState(null);
  const [latestChatEvent, setLatestChatEvent] = useState(null);
  const [walkieAutoPlay, setWalkieAutoPlay] = useState(true);
  const walkieAutoPlayRef = useRef(true);
  const [activeSpeaker, setActiveSpeaker] = useState(null);
  const [nowPlayingVoice, setNowPlayingVoice] = useState(null);
  const [socketVersion, setSocketVersion] = useState(0);
  const [appSettings, setAppSettings] = useState({ requireVisitOutcomeForm: false });

  const pinListenersRef = useRef(new Set());
  const chatListenersRef = useRef(new Set());
  const updateListenersRef = useRef(new Set());
  const beforeLogoutHooksRef = useRef(new Set());
  const isLiveVoiceActiveCheckRef = useRef(null);
  const loggingOutRef = useRef(false);
  const sessionEpochRef = useRef(0);

  const registerBeforeLogoutHook = useCallback((fn) => {
    if (typeof fn !== 'function') return () => {};
    beforeLogoutHooksRef.current.add(fn);
    return () => beforeLogoutHooksRef.current.delete(fn);
  }, []);

  const setLiveVoiceActiveCheck = useCallback((fn) => {
    isLiveVoiceActiveCheckRef.current = typeof fn === 'function' ? fn : null;
  }, []);

  const reconnectSocket = useCallback(() => {
    setSocketVersion((v) => v + 1);
  }, []);

  const subscribePinEvents = useCallback((fn) => {
    pinListenersRef.current.add(fn);
    return () => pinListenersRef.current.delete(fn);
  }, []);

  const subscribeChatEvents = useCallback((fn) => {
    chatListenersRef.current.add(fn);
    return () => chatListenersRef.current.delete(fn);
  }, []);

  const subscribeUpdateEvents = useCallback((fn) => {
    updateListenersRef.current.add(fn);
    return () => updateListenersRef.current.delete(fn);
  }, []);

  const logout = useCallback(async ({ skipServerLogout = false } = {}) => {
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;
    sessionEpochRef.current += 1;
    try {
      // Tear down Live Voice BEFORE draining GPS or disconnecting Socket.io so voice_room:leave emits cleanly
      for (const hook of beforeLogoutHooksRef.current) {
        try {
          hook();
        } catch {
          // ignore
        }
      }
      await stopMobileVoicePlayback().catch(() => {});
      await stopBackgroundTracking({ drainAll: !skipServerLogout }).catch(() => {});
      if (!skipServerLogout) {
        await apiRequest('/api/auth/logout', { method: 'POST', timeoutMs: 5000 }).catch(() => {});
      }
      disconnectMobileSocket();
      setActiveQueueUserId(null);
      await saveToken(null).catch(() => {});
      await saveCachedUser(null).catch(() => {});
      await SecureStore.deleteItemAsync('jgm_cached_shift_today').catch(() => {});
    } finally {
      setActiveSpeaker(null);
      setNowPlayingVoice(null);
      setLatestPinEvent(null);
      setLatestChatEvent(null);
      setUser(null);
      loggingOutRef.current = false;
    }
  }, []);

  useEffect(() => {
    setMobileUnauthorizedHandler(() => {
      logout({ skipServerLogout: true });
    });
    return () => setMobileUnauthorizedHandler(null);
  }, [logout]);

  useEffect(() => {
    walkieAutoPlayRef.current = walkieAutoPlay;
    if (!walkieAutoPlay) {
      stopMobileVoicePlayback();
      setNowPlayingVoice(null);
    }
  }, [walkieAutoPlay]);

  useEffect(() => {
    let cancelled = false;
    const bootEpoch = sessionEpochRef.current;
    (async () => {
      try {
        const [token, cached] = await Promise.all([getToken(), getCachedUser()]);
        if (!token || cancelled || sessionEpochRef.current !== bootEpoch) {
          return;
        }

        // Hydrate cached user immediately so cold start opens without blocking on network RTT
        const hydratedFromCache = Boolean(cached && cached.role === 'agent');
        if (hydratedFromCache && !cancelled && sessionEpochRef.current === bootEpoch) {
          setActiveQueueUserId(cached.id || null);
          setUser(cached);
          setLoading(false);
        }

        try {
          const data = await apiRequest('/api/auth/me', { timeoutMs: 8000 });
          if (cancelled || sessionEpochRef.current !== bootEpoch) return;
          if (data.user?.role !== 'agent') {
            await logout({ skipServerLogout: true });
          } else {
            setActiveQueueUserId(data.user?.id || null);
            setUser(data.user);
            await saveCachedUser(data.user);
          }
        } catch (err) {
          if (cancelled || sessionEpochRef.current !== bootEpoch) return;
          if (err?.status === 401 || err?.status === 403) {
            // Token expired/revoked — perform complete session cleanup
            await logout({ skipServerLogout: true });
          } else if (!hydratedFromCache && cached && cached.role === 'agent') {
            setActiveQueueUserId(cached.id || null);
            setUser(cached);
          }
        }
      } catch {
        // Recover cleanly if SecureStore or boot hydration throws unexpectedly
      } finally {
        if (!cancelled && sessionEpochRef.current === bootEpoch) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [logout]);

  const userId = user?.id || null;

  useEffect(() => {
    if (!userId) return undefined;

    let cancelled = false;
    let activeSocket = null;
    let fcmRegistered = false;
    let settingsLoaded = false;

    const syncSessionPrereqs = () => {
      if (cancelled) return;
      if (!fcmRegistered) {
        registerFcmPushToken()
          .then((tok) => {
            if (!cancelled && tok) fcmRegistered = true;
          })
          .catch(() => {});
      }
      if (!settingsLoaded) {
        apiRequest('/api/settings', { timeoutMs: 8000 })
          .then((res) => {
            if (!cancelled && res?.settings) {
              settingsLoaded = true;
              setAppSettings({
                requireVisitOutcomeForm: Boolean(res.settings.requireVisitOutcomeForm),
              });
            }
          })
          .catch(() => {});
      }
    };

    syncSessionPrereqs();
    const tokenSub = subscribeFcmTokenRotation();
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        syncSessionPrereqs();
      }
    });

    const handleAppSettingsUpdated = (nextSettings) => {
      if (!cancelled && nextSettings && typeof nextSettings === 'object') {
        setAppSettings({
          requireVisitOutcomeForm: Boolean(nextSettings.requireVisitOutcomeForm),
        });
      }
    };

    const handleAppUpdateAvailable = (payload) => {
      if (cancelled || !payload) return;
      updateListenersRef.current.forEach((cb) => {
        try {
          cb(payload);
        } catch {
          // ignore
        }
      });
    };

    const notifyPin = (evt) => {
      setLatestPinEvent(evt);
      pinListenersRef.current.forEach((cb) => {
        try {
          cb(evt);
        } catch {
          // ignore
        }
      });
    };

    const notifyChat = (msg) => {
      setLatestChatEvent(msg);
      chatListenersRef.current.forEach((cb) => {
        try {
          cb(msg);
        } catch {
          // ignore
        }
      });
    };

    const handlePinDispatched = (pin) => {
      notifyPin({ type: 'dispatched', pin, ts: Date.now() });
      presentLocalAlert(
        `New Field Pin: ${pin.title}`,
        pin.address || pin.notes || 'Open JGM ONE to navigate and check in.',
        { type: 'PIN_DISPATCHED', pinId: pin._id }
      );
    };

    const handlePinUpdated = (pin) => {
      notifyPin({ type: 'updated', pin, ts: Date.now() });
      if (pin?.status === 'cancelled') {
        presentLocalAlert(
          `Pin Cancelled: ${pin.title || 'Field Pin'}`,
          pin.remarks || 'Your guider has cancelled this pin assignment.',
          { type: 'PIN_CANCELLED', pinId: pin._id }
        );
      }
    };

    const handleChatMessage = (msg) => {
      notifyChat(msg);
      if (msg.senderId !== userId && msg.type !== 'voice') {
        presentLocalAlert(`Message from ${msg.senderName || 'Operations'}`, msg.text, {
          type: 'CHAT_MESSAGE',
          senderId: msg.senderId,
          senderName: msg.senderName || '',
          senderRole: msg.senderRole || '',
        });
      }
    };

    const handleVoiceTalking = (payload) => {
      if (!payload?.fromUserId || payload.fromUserId === userId) return;
      if (payload.isTalking) {
        setActiveSpeaker(payload);
      } else {
        setActiveSpeaker((cur) => (cur?.fromUserId === payload.fromUserId ? null : cur));
      }
    };

    const handleVoiceClip = (clip) => {
      if (!clip?.audioUrl || clip.senderId === userId) return;
      setActiveSpeaker((cur) => (cur?.fromUserId === clip.senderId ? null : cur));
      notifyChat(clip);

      const title = clip.isBroadcast
        ? `Team Broadcast from ${clip.senderName || 'Operations'}`
        : `Voice from ${clip.senderName || 'Operations'}`;
      presentLocalAlert(title, clip.text || 'Live voice message received', {
        type: clip.isBroadcast ? 'VOICE_BROADCAST' : 'VOICE_MESSAGE',
        senderId: clip.senderId,
        senderName: clip.senderName || '',
        senderRole: clip.senderRole || '',
      });

      const liveVoiceActive = Boolean(isLiveVoiceActiveCheckRef.current?.());
      if (walkieAutoPlayRef.current && !liveVoiceActive && !isMobileVoiceRecording()) {
        setNowPlayingVoice(clip);
        playMobileVoiceUrl(clip.audioUrl, clip._id, (status) => {
          if (status.finished) {
            setNowPlayingVoice((cur) => (cur?._id === clip._id ? null : cur));
          }
        });
      }
    };

    const handleDisconnect = () => {
      setActiveSpeaker(null);
    };

    const handleConnectError = (err) => {
      const msg = String(err?.message || '').toLowerCase();
      if (
        msg.includes('invalid or expired') ||
        msg.includes('expired') ||
        msg.includes('inactive') ||
        msg.includes('revoked') ||
        msg.includes('required') ||
        msg.includes('field agents only') ||
        msg.includes('web dashboard') ||
        msg.includes('client_not_allowed')
      ) {
        logout({ skipServerLogout: true });
      }
    };

    connectMobileSocket()
      .then((sock) => {
        if (!sock) return;
        if (cancelled) {
          disconnectMobileSocket(sock);
          return;
        }
        activeSocket = sock;

        sock.on('connect', syncSessionPrereqs);
        sock.on('agent:pin_dispatched', handlePinDispatched);
        sock.on('agent:pin_updated', handlePinUpdated);
        sock.on('app:settings_updated', handleAppSettingsUpdated);
        sock.on('app:update_available', handleAppUpdateAvailable);
        sock.on('chat:message', handleChatMessage);
        sock.on('voice:talking', handleVoiceTalking);
        sock.on('voice:clip', handleVoiceClip);
        sock.on('disconnect', handleDisconnect);
        sock.on('connect_error', handleConnectError);
      })
      .catch((err) => {
        console.warn('[Auth] Socket connection setup error:', err?.message);
      });

    return () => {
      cancelled = true;
      tokenSub?.remove?.();
      appStateSub?.remove?.();
      if (activeSocket) {
        activeSocket.off('connect', syncSessionPrereqs);
        activeSocket.off('agent:pin_dispatched', handlePinDispatched);
        activeSocket.off('agent:pin_updated', handlePinUpdated);
        activeSocket.off('app:settings_updated', handleAppSettingsUpdated);
        activeSocket.off('app:update_available', handleAppUpdateAvailable);
        activeSocket.off('chat:message', handleChatMessage);
        activeSocket.off('voice:talking', handleVoiceTalking);
        activeSocket.off('voice:clip', handleVoiceClip);
        activeSocket.off('disconnect', handleDisconnect);
        activeSocket.off('connect_error', handleConnectError);
        disconnectMobileSocket(activeSocket);
      }
    };
  }, [userId, logout, socketVersion]);

  async function establishSession(data) {
    if (data.user?.role !== 'agent') {
      throw new Error(
        'The JGM ONE Android app is for Field Agents only. Admins and Guiders sign in on the web dashboard at https://track.jgmindustries.in.'
      );
    }
    sessionEpochRef.current += 1;
    setActiveQueueUserId(data.user?.id || null);
    clearQueuedLocationsForOtherUsers(data.user?.id);
    await saveToken(data.token);
    await saveCachedUser(data.user);
    setLatestPinEvent(null);
    setLatestChatEvent(null);
    setUser(data.user);
    return data.user;
  }

  async function login(email, password) {
    const data = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { email, password, client: 'mobile' },
    });
    return establishSession(data);
  }

  async function requestOtp(identifier) {
    return apiRequest('/api/auth/otp/request', {
      method: 'POST',
      body: { identifier, phone: identifier, client: 'mobile' },
    });
  }

  async function verifyOtp(identifier, otp) {
    const data = await apiRequest('/api/auth/otp/verify', {
      method: 'POST',
      body: { identifier, phone: identifier, otp, client: 'mobile' },
    });
    return establishSession(data);
  }

  async function updateUser(nextUser) {
    if (!nextUser) return;
    setUser(nextUser);
    await saveCachedUser(nextUser);
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        requestOtp,
        verifyOtp,
        logout,
        updateUser,
        reconnectSocket,
        socketVersion,
        registerBeforeLogoutHook,
        setLiveVoiceActiveCheck,
        latestPinEvent,
        latestChatEvent,
        appSettings,
        subscribePinEvents,
        subscribeChatEvents,
        subscribeUpdateEvents,
        walkieAutoPlay,
        setWalkieAutoPlay,
        activeSpeaker,
        nowPlayingVoice,
        clearNowPlayingVoice: () => {
          stopMobileVoicePlayback();
          setNowPlayingVoice(null);
        },
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
