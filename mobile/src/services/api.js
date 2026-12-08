import * as SecureStore from 'expo-secure-store';
import { getApiBaseUrl } from '../config/env';

const TOKEN_KEY = 'jgm_agent_jwt';
let unauthorizedHandler = null;

export function setMobileUnauthorizedHandler(fn) {
  unauthorizedHandler = typeof fn === 'function' ? fn : null;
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
  } catch {
    // Recover from Android Keystore / backup restore AEAD decryption corruption
    await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => {});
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
