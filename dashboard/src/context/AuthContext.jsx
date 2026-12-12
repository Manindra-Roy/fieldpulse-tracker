import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest, getAuthToken, setAuthToken, setUnauthorizedHandler } from '../api/client';
import { disconnectSocket } from '../api/socket';
import { stopAutoPlayingVoice } from '../utils/voiceRecorder';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const logout = useCallback(() => {
    const token = getAuthToken();
    if (token) {
      apiRequest('/api/auth/logout', { method: 'POST' }).catch(() => {});
    }
    stopAutoPlayingVoice();
    disconnectSocket();
    setAuthToken(null);
    setUser(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      stopAutoPlayingVoice();
      disconnectSocket();
      setAuthToken(null);
      setUser(null);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      setLoading(false);
      return;
    }

    apiRequest('/api/auth/me')
      .then((data) => {
        if (data.user && (data.user.role === 'admin' || data.user.role === 'guider')) {
          setUser(data.user);
        } else {
          setAuthToken(null);
        }
      })
      .catch((err) => {
        if (err?.status === 401 || err?.status === 403) {
          setAuthToken(null);
        }
      })
      .finally(() => setLoading(false));
  }, []);

  async function login(email, password) {
    const data = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { email, password, client: 'web' },
    });

    if (!['admin', 'guider'].includes(data.user?.role)) {
      throw new Error(
        'Field Agent accounts can only sign in on the JGM ONE Android app. Download it at https://track.jgmindustries.in/download.'
      );
    }

    setAuthToken(data.token);
    setUser(data.user);
    return data.user;
  }

  async function requestOtp(identifier) {
    return apiRequest('/api/auth/otp/request', {
      method: 'POST',
      body: { identifier, client: 'web' },
    });
  }

  async function verifyOtp(identifier, otp) {
    const data = await apiRequest('/api/auth/otp/verify', {
      method: 'POST',
      body: { identifier, otp, client: 'web' },
    });

    if (!['admin', 'guider'].includes(data.user?.role)) {
      throw new Error(
        'Field Agent accounts can only sign in on the JGM ONE Android app. Download it at https://track.jgmindustries.in/download.'
      );
    }

    setAuthToken(data.token);
    setUser(data.user);
    return data.user;
  }

  function updateUser(nextUser) {
    if (nextUser) setUser(nextUser);
  }

  return (
    <AuthContext.Provider
      value={{ user, loading, login, requestOtp, verifyOtp, logout, updateUser }}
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
