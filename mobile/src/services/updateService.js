import { DeviceEventEmitter, Linking, NativeEventEmitter, NativeModules, Platform } from 'react-native';
import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { apiRequest } from './api';
import {
  ANDROID_PACKAGE_NAME,
  DISTRIBUTION_CHANNEL,
  IS_PLAYSTORE_BUILD,
  PLAY_STORE_URL,
} from '../config/env';

const UPDATE_SNOOZE_KEY = 'jgm_update_snooze_v1';
const UPDATE_DIR = FileSystem.cacheDirectory ? `${FileSystem.cacheDirectory}updates/` : null;

const manualModalListeners = new Set();

export function requestManualUpdateModal(status) {
  manualModalListeners.forEach((cb) => {
    try {
      cb(status);
    } catch {
      // ignore listener errors
    }
  });
}

export function subscribeManualUpdateModal(cb) {
  manualModalListeners.add(cb);
  return () => manualModalListeners.delete(cb);
}

export function getInstalledAppInfo() {
  const version = Constants.nativeAppVersion || Constants.expoConfig?.version || '1.0.0';
  const nativeBuild = Number(Constants.nativeBuildVersion);
  const configCode = Number(Constants.expoConfig?.android?.versionCode);
  const versionCode =
    Number.isFinite(nativeBuild) && nativeBuild > 0
      ? Math.floor(nativeBuild)
      : Number.isFinite(configCode) && configCode > 0
        ? Math.floor(configCode)
        : 0;
  return {
    version,
    versionCode,
    channel: DISTRIBUTION_CHANNEL,
    isPlayStore: IS_PLAYSTORE_BUILD,
  };
}

export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatTransferSpeed(bps) {
  const n = Number(bps);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB/s`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB/s`;
}

/**
 * Deterministic FNV-1a bucket check for staged rollouts.
 * Mandatory updates bypass rollout gating.
 */
export function isInRolloutBucket(seed, rolloutPercent = 100) {
  const pct = Number(rolloutPercent);
  if (!Number.isFinite(pct) || pct >= 100) return true;
  if (pct <= 0) return false;
  const input = String(seed || ANDROID_PACKAGE_NAME);
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 100 < pct;
}

export async function getSnoozedUpdate() {
  try {
    const raw = await SecureStore.getItemAsync(UPDATE_SNOOZE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (Date.now() >= Number(parsed.expiresAt || 0)) {
      await SecureStore.deleteItemAsync(UPDATE_SNOOZE_KEY).catch(() => {});
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function snoozeUpdate(versionCode, hours = 24) {
  const code = Number(versionCode);
  if (!Number.isFinite(code) || code <= 0) return;
  const payload = {
    versionCode: Math.floor(code),
    expiresAt: Date.now() + Math.max(1, Number(hours) || 24) * 60 * 60 * 1000,
  };
  await SecureStore.setItemAsync(UPDATE_SNOOZE_KEY, JSON.stringify(payload)).catch(() => {});
}

export async function clearUpdateSnooze() {
  await SecureStore.deleteItemAsync(UPDATE_SNOOZE_KEY).catch(() => {});
}

export function normalizeServerUpdatePayload(data, installed = getInstalledAppInfo()) {
  const latestCode = Number(data?.latestVersionCode || 0);
  const minCode = Number(data?.minVersionCode || 0);
  const mandatory =
    Number.isFinite(minCode) && minCode > 0 && installed.versionCode > 0 && installed.versionCode < minCode;

  const rawPriority = String(data?.priority || '').toLowerCase();
  const priority = mandatory
    ? 'mandatory'
    : ['optional', 'recommended', 'mandatory'].includes(rawPriority)
      ? rawPriority
      : 'optional';

  const highlights = Array.isArray(data?.highlights)
    ? data.highlights.map((h) => String(h || '').trim()).filter(Boolean)
    : data?.releaseNotes
      ? [String(data.releaseNotes).trim()]
      : [];

  const rawDownloadUrl = typeof data?.downloadUrl === 'string' ? data.downloadUrl.trim() : '';
  const downloadUrl = /^https:\/\//i.test(rawDownloadUrl)
    ? rawDownloadUrl
    : 'https://track.jgmindustries.in/download';

  const rawPlayUrl = typeof data?.playStoreUrl === 'string' ? data.playStoreUrl.trim() : '';
  const playStoreUrl = /^https:\/\//i.test(rawPlayUrl) ? rawPlayUrl : PLAY_STORE_URL;

  const rolloutPercent = Number.isFinite(Number(data?.rolloutPercent))
    ? Math.max(1, Math.min(100, Math.floor(Number(data.rolloutPercent))))
    : 100;

  return {
    installed,
    latestVersion: data?.latestVersion || '',
    latestVersionCode: Number.isFinite(latestCode) ? Math.floor(latestCode) : 0,
    minVersionCode: Number.isFinite(minCode) ? Math.floor(minCode) : 0,
    mandatory,
    priority,
    releaseNotes: data?.releaseNotes || '',
    highlights,
    releaseDate: data?.releaseDate || null,
    apkSizeBytes: Number.isFinite(Number(data?.apkSizeBytes)) ? Number(data.apkSizeBytes) : null,
    apkSha256:
      typeof data?.apkSha256 === 'string' && /^[a-f0-9]{64}$/i.test(data.apkSha256.trim())
        ? data.apkSha256.trim().toLowerCase()
        : null,
    rolloutPercent,
    downloadUrl,
    playStoreUrl,
  };
}

export async function fetchAppUpdateStatus({ userId = null, ignoreSnooze = false } = {}) {
  if (Platform.OS !== 'android') {
    return { updateAvailable: false, mandatory: false, snoozed: false };
  }

  const installed = getInstalledAppInfo();
  const data = await apiRequest('/api/app/version', { timeoutMs: 8000 });
  const normalized = normalizeServerUpdatePayload(data, installed);

  let playUpdate = null;
  if (IS_PLAYSTORE_BUILD && NativeModules.InAppUpdateModule?.checkPlayUpdate) {
    try {
      playUpdate = await NativeModules.InAppUpdateModule.checkPlayUpdate();
    } catch {
      playUpdate = null;
    }
  }

  const serverHasNewer =
    normalized.latestVersionCode > 0 &&
    installed.versionCode > 0 &&
    (normalized.mandatory || normalized.latestVersionCode > installed.versionCode);

  const playHasUpdate = Boolean(
    IS_PLAYSTORE_BUILD && (playUpdate?.available || playUpdate?.developerTriggered)
  );

  let updateAvailable = serverHasNewer || playHasUpdate;

  // Apply staged rollout gating for non-mandatory updates (bypassed on manual check)
  if (updateAvailable && !normalized.mandatory && !ignoreSnooze && !playHasUpdate) {
    const bucketSeed = userId || `${installed.versionCode}:${ANDROID_PACKAGE_NAME}`;
    if (!isInRolloutBucket(bucketSeed, normalized.rolloutPercent)) {
      updateAvailable = false;
    }
  }

  const snooze = updateAvailable && !normalized.mandatory && !ignoreSnooze ? await getSnoozedUpdate() : null;
  const effectiveCode = Math.max(normalized.latestVersionCode, playUpdate?.availableVersionCode || 0);
  const snoozed = Boolean(snooze && effectiveCode > 0 && snooze.versionCode === effectiveCode);

  return {
    ...normalized,
    updateAvailable,
    snoozed,
    playUpdate,
    effectiveVersionCode: effectiveCode,
  };
}

export async function openPlayStoreListing(playStoreUrl = PLAY_STORE_URL) {
  const marketUrl = `market://details?id=${ANDROID_PACKAGE_NAME}`;
  try {
    const canMarket = await Linking.canOpenURL(marketUrl);
    if (canMarket) {
      await Linking.openURL(marketUrl);
      return true;
    }
  } catch {
    // fall through to https link
  }
  await Linking.openURL(playStoreUrl || PLAY_STORE_URL);
  return true;
}

export async function runPlayStoreUpdate({ mandatory = false, playStoreUrl = PLAY_STORE_URL, onProgress } = {}) {
  const mod = NativeModules.InAppUpdateModule;
  if (!IS_PLAYSTORE_BUILD || !mod?.startPlayUpdate) {
    await openPlayStoreListing(playStoreUrl);
    return { openedStore: true };
  }

  let subscription = null;
  if (typeof onProgress === 'function') {
    const emitter =
      typeof mod.addListener === 'function' ? new NativeEventEmitter(mod) : DeviceEventEmitter;
    subscription = emitter.addListener('InAppUpdateProgress', (evt) => {
      onProgress(evt);
    });
  }

  try {
    const outcome = await mod.startPlayUpdate(mandatory ? 'immediate' : 'flexible');
    if (outcome === 'not_available' || outcome === 'not_allowed') {
      await openPlayStoreListing(playStoreUrl);
      return { openedStore: true, outcome };
    }
    return { outcome, cleanupListener: () => subscription?.remove?.() };
  } catch (err) {
    subscription?.remove?.();
    throw err;
  }
}

export async function completePlayFlexibleUpdate() {
  const mod = NativeModules.InAppUpdateModule;
  if (!IS_PLAYSTORE_BUILD || !mod?.completeFlexibleUpdate) {
    return false;
  }
  return mod.completeFlexibleUpdate();
}

export async function canDirectInstallPackages() {
  if (IS_PLAYSTORE_BUILD) return false;
  const mod = NativeModules.InAppUpdateModule;
  if (!mod?.canInstallPackages) return true;
  return Boolean(await mod.canInstallPackages());
}

export async function openDirectInstallPermissionSettings() {
  if (IS_PLAYSTORE_BUILD) return false;
  const mod = NativeModules.InAppUpdateModule;
  if (mod?.openInstallPermissionSettings) {
    await mod.openInstallPermissionSettings();
    return true;
  }
  return false;
}

export async function installLocalApk(localPath) {
  if (IS_PLAYSTORE_BUILD) {
    throw new Error('APK installation is disabled on Google Play Store builds.');
  }
  const mod = NativeModules.InAppUpdateModule;
  if (!mod?.installApk) {
    return { fallbackBrowser: true };
  }
  await mod.installApk(localPath);
  return { installed: true };
}

async function cleanupOldUpdateApks(keepFileName = null) {
  if (!UPDATE_DIR) return;
  try {
    const info = await FileSystem.getInfoAsync(UPDATE_DIR);
    if (!info.exists) return;
    const files = await FileSystem.readDirectoryAsync(UPDATE_DIR);
    await Promise.all(
      files
        .filter((name) => name.endsWith('.apk') && name !== keepFileName)
        .map((name) =>
          FileSystem.deleteAsync(`${UPDATE_DIR}${name}`, { idempotent: true }).catch(() => {})
        )
    );
  } catch {
    // ignore cleanup errors
  }
}

/**
 * Starts an in-app resumable APK download with progress, SHA-256 verification, and native installer trigger.
 * Guarded against Play Store builds.
 */
export function startDirectApkUpdate({
  downloadUrl,
  versionCode,
  expectedSha256 = null,
  onStage,
  onProgress,
}) {
  if (IS_PLAYSTORE_BUILD) {
    return {
      cancel: async () => {},
      promise: Promise.reject(new Error('Direct APK downloads are disabled on Play Store builds.')),
    };
  }
  if (!UPDATE_DIR) {
    return {
      cancel: async () => {},
      promise: Promise.reject(new Error('Device cache directory unavailable')),
    };
  }

  const safeCode = Number.isFinite(Number(versionCode)) ? Math.floor(Number(versionCode)) : Date.now();
  const fileName = `jgm-one-v${safeCode}.apk`;
  const destUri = `${UPDATE_DIR}${fileName}`;
  let downloadResumable = null;
  let canceled = false;

  const promise = (async () => {
    onStage?.('downloading');
    await FileSystem.makeDirectoryAsync(UPDATE_DIR, { intermediates: true });
    await cleanupOldUpdateApks(fileName);

    let lastReportTs = 0;
    let prevBytes = 0;
    let prevTime = Date.now();

    downloadResumable = FileSystem.createDownloadResumable(
      downloadUrl,
      destUri,
      {},
      (progress) => {
        if (canceled) return;
        const now = Date.now();
        const downloadedBytes = Number(progress?.totalBytesWritten || 0);
        const totalBytes = Number(progress?.totalBytesExpectedToWrite || 0);
        if (now - lastReportTs < 150 && downloadedBytes < totalBytes) return;

        const dtSec = Math.max(0.1, (now - prevTime) / 1000);
        const speedBps = Math.max(0, (downloadedBytes - prevBytes) / dtSec);
        prevBytes = downloadedBytes;
        prevTime = now;
        lastReportTs = now;

        const percent =
          totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
        onProgress?.({ downloadedBytes, totalBytes, percent, speedBps });
      }
    );

    const result = await downloadResumable.downloadAsync();
    if (canceled) {
      throw new Error('Download canceled');
    }
    if (!result?.uri) {
      throw new Error('Download failed without a local APK file');
    }

    const fileInfo = await FileSystem.getInfoAsync(result.uri);
    if (!fileInfo.exists || (fileInfo.size !== undefined && fileInfo.size < 1024 * 1024)) {
      await FileSystem.deleteAsync(result.uri, { idempotent: true }).catch(() => {});
      throw new Error('Downloaded update file appears incomplete. Please retry.');
    }

    const mod = NativeModules.InAppUpdateModule;
    if (expectedSha256 && mod?.computeFileSha256) {
      onStage?.('verifying');
      const actualSha256 = String(await mod.computeFileSha256(result.uri)).toLowerCase();
      if (actualSha256 !== expectedSha256.toLowerCase()) {
        await FileSystem.deleteAsync(result.uri, { idempotent: true }).catch(() => {});
        throw new Error('Update package verification failed (SHA-256 mismatch). Please retry.');
      }
    }

    if (mod?.canInstallPackages) {
      const allowed = await mod.canInstallPackages();
      if (!allowed) {
        return { needsInstallPermission: true, localPath: result.uri };
      }
    }

    if (!mod?.installApk) {
      return { fallbackBrowser: true, localPath: result.uri };
    }

    onStage?.('installing');
    await mod.installApk(result.uri);
    return { launchedInstaller: true, localPath: result.uri };
  })();

  return {
    promise,
    async cancel() {
      canceled = true;
      try {
        await downloadResumable?.pauseAsync?.();
      } catch {
        // ignore pause failure
      }
      await FileSystem.deleteAsync(destUri, { idempotent: true }).catch(() => {});
    },
  };
}
