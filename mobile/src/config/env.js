import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';

const DEFAULT_PROD_URL = 'https://track.jgmindustries.in';
const SERVER_URL_OVERRIDE_KEY = 'jgm_server_url_override';

export const ALLOW_SERVER_URL_OVERRIDE =
  (typeof __DEV__ !== 'undefined' && __DEV__) ||
  process.env.EXPO_PUBLIC_ALLOW_CLEARTEXT === 'true';

export const API_BASE_URL = (
  process.env.EXPO_PUBLIC_API_URL ||
  Constants.expoConfig?.extra?.apiUrl ||
  DEFAULT_PROD_URL
).replace(/\/+$/, '');

export const SOCKET_BASE_URL = (
  process.env.EXPO_PUBLIC_SOCKET_URL ||
  API_BASE_URL
).replace(/\/+$/, '');

export const ANDROID_PACKAGE_NAME =
  Constants.expoConfig?.android?.package || 'in.jgmindustries.fieldforce';

export const DISTRIBUTION_CHANNEL =
  process.env.EXPO_PUBLIC_DISTRIBUTION_CHANNEL === 'playstore' ? 'playstore' : 'direct';

export const IS_PLAYSTORE_BUILD = DISTRIBUTION_CHANNEL === 'playstore';

export const PLAY_STORE_URL = `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE_NAME}`;

export const PRIVACY_POLICY_URL = `${API_BASE_URL}/privacy`;

let cachedOverrideUrl;

function normalizeUrl(raw) {
  return String(raw || '').trim().replace(/\/+$/, '');
}

export async function getApiBaseUrl() {
  if (!ALLOW_SERVER_URL_OVERRIDE) {
    return API_BASE_URL;
  }
  if (cachedOverrideUrl === undefined) {
    try {
      const stored = await SecureStore.getItemAsync(SERVER_URL_OVERRIDE_KEY);
      cachedOverrideUrl = stored ? normalizeUrl(stored) : null;
    } catch {
      // Do not stickily cache null on transient keystore lock — retry on next call
      return API_BASE_URL;
    }
  }
  return cachedOverrideUrl || API_BASE_URL;
}

export async function getSocketBaseUrl() {
  const apiUrl = await getApiBaseUrl();
  return ALLOW_SERVER_URL_OVERRIDE && cachedOverrideUrl ? apiUrl : SOCKET_BASE_URL;
}

export async function setServerUrlOverride(url) {
  if (!ALLOW_SERVER_URL_OVERRIDE) {
    throw new Error('Server URL override is disabled in production builds.');
  }
  const normalized = normalizeUrl(url);
  if (!normalized) {
    cachedOverrideUrl = null;
    await SecureStore.deleteItemAsync(SERVER_URL_OVERRIDE_KEY);
    return API_BASE_URL;
  }
  cachedOverrideUrl = normalized;
  await SecureStore.setItemAsync(SERVER_URL_OVERRIDE_KEY, normalized);
  return normalized;
}
