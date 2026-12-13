import * as SecureStore from 'expo-secure-store';
import { getApiBaseUrl } from '../config/env';

const TOKEN_KEY = 'jgm_agent_jwt';
let unauthorizedHandler = null;
let unauthorizedPausedUntil = 0;

export function setMobileUnauthorizedHandler(fn) {
  unauthorizedHandler = typeof fn === 'function' ? fn : null;
}

export function pauseUnauthorizedHandler(ms = 5000) {
  unauthorizedPausedUntil = Date.now() + Math.max(0, Number(ms) || 0);
}

export function resumeUnauthorizedHandler() {
  unauthorizedPausedUntil = 0;
}

export async function saveToken(token) {
  if (token) {
    await SecureStore.setItemAsync(TOKEN_KEY, token);
  } else {
    await SecureStore.deleteItemAsync(TOKEN_KEY);
  }
}

export async function getToken() {
  try {
    return await SecureStore.getItemAsync(TOKEN_KEY);
  } catch (err) {
    const msg = String(err?.message || err || '');
    // Only wipe stored JWT on permanent Keystore/AEAD corruption, never on transient lock-screen/Binder errors
    if (/AEAD|BadPadding|KeyStore.*corrupt|decryption failed|InvalidKey/i.test(msg)) {
      await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => {});
    } else {
      console.warn('[Auth] Transient SecureStore read failure:', msg);
    }
    return null;
  }
}

function isPublicAuthPath(path) {
  return (
    path.startsWith('/api/auth/login') ||
    path.startsWith('/api/auth/otp/') ||
    path.startsWith('/api/app/version')
  );
}

export async function apiRequest(path, options = {}) {
  const skipAuth = Boolean(options.skipAuth) || isPublicAuthPath(path);
  const token = skipAuth ? null : options.token || (await getToken());
  const baseUrl = await getApiBaseUrl();
  const isFormData = options.body instanceof FormData;
  const timeoutMs = options.timeoutMs || (isFormData ? 45000 : 20000);

  const headers = {
    ...(!isFormData && options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  let text = '';
  try {
    response = await fetch(`${baseUrl}${path}`, {
      ...options,
      headers,
      signal: controller.signal,
      body:
        !isFormData && options.body && typeof options.body !== 'string'
          ? JSON.stringify(options.body)
          : options.body,
    });
    text = await response.text();
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Request timed out. Check your internet or server connection.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }

  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { error: text };
  }

  if (!response.ok) {
    if (
      response.status === 401 &&
      unauthorizedHandler &&
      Date.now() >= unauthorizedPausedUntil &&
      !path.startsWith('/api/auth/login') &&
      !path.startsWith('/api/auth/otp/') &&
      !path.startsWith('/api/auth/change-password') &&
      !path.startsWith('/api/auth/me')
    ) {
      unauthorizedHandler();
    }
    const err = new Error(json.error || `Request failed (${response.status})`);
    err.status = response.status;
    err.payload = json;
    throw err;
  }

  return json;
}
