import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import * as Battery from 'expo-battery';
import * as SecureStore from 'expo-secure-store';
import { apiRequest, getToken } from './api';
import { recordLiveFix } from './locationFix';
import {
  deleteQueuedLocations,
  enqueueLocationPoints,
  getQueuedLocationCount,
  peekQueuedLocations,
} from './offlineQueue';

export const BACKGROUND_LOCATION_TASK = 'JGM_BACKGROUND_LOCATION_TASK';
const CACHED_USER_KEY = 'jgm_agent_cached_user';

let activeFlushPromise = null;
let activeQueueUserId = null;

export function setActiveQueueUserId(userId) {
  activeQueueUserId = userId || null;
}

async function resolveCurrentUserId() {
  if (activeQueueUserId) return activeQueueUserId;
  try {
    const raw = await SecureStore.getItemAsync(CACHED_USER_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      activeQueueUserId = parsed?.id || null;
      return activeQueueUserId;
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Flushes persisted offline SQLite GPS points in batches of up to 50 over HTTPS.
 * Safe to call concurrently: callers await any active flush so drainAll never returns early.
 */
export async function flushOfflineLocationQueue({ drainAll = false } = {}) {
  while (activeFlushPromise) {
    await activeFlushPromise.catch(() => {});
    const pendingUid = await resolveCurrentUserId();
    if (!drainAll || getQueuedLocationCount(pendingUid) === 0) {
      return { flushed: 0, remaining: getQueuedLocationCount(pendingUid) };
    }
  }

  let totalFlushed = 0;
  let resolvedUserId = activeQueueUserId;

  const runFlush = async () => {
    try {
      const token = await getToken();
      if (!token) return;
      const userId = await resolveCurrentUserId();
      resolvedUserId = userId;
      if (!userId) return;

      const maxRounds = drainAll ? 200 : 5;
      for (let round = 0; round < maxRounds; round += 1) {
        const batch = peekQueuedLocations(50, userId);
        if (batch.length === 0) break;

        const payloadPoints = batch.map((row) => ({
          lat: row.lat,
          lng: row.lng,
          accuracy: row.accuracy,
          speed: row.speed,
          heading: row.heading,
          battery: row.battery,
          recordedAt: row.recordedAt,
        }));

        try {
          const batchRes = await apiRequest('/api/locations/batch', {
            method: 'POST',
            token,
            body: { points: payloadPoints },
          });
          const deleted = deleteQueuedLocations(batch.map((r) => r.id));
          totalFlushed += batch.length;
          if (batchRes?.ignoredPostPunchOut || batchRes?.ignoredNotPunchedIn) {
            // Shift is closed or rolled over on server — stop foreground GPS service cleanly
            await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK).catch(() => {});
            break;
          }
          if (!deleted) {
            // Stop loop if SQLite delete failed so we don't re-POST the same rows repeatedly
            break;
          }
        } catch (err) {
          if (err?.status === 400) {
            // Quarantine/drop malformed batch so it never permanently poisons the queue head
            console.warn('[LocationTask] Dropping invalid 400 GPS batch:', err.message);
            const dropped = deleteQueuedLocations(batch.map((r) => r.id));
            if (!dropped) break;
            continue;
          }
          if (err?.status === 401 || err?.status === 403) {
            // Stop background loop when token is revoked or role unauthorized
            console.warn('[LocationTask] Auth/role rejected GPS batch; pausing background updates');
            await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK).catch(() => {});
            break;
          }
          throw err;
        }

        if (batch.length < 50) break;
      }
    } catch (err) {
      // Keep rows safely in SQLite for automatic retry on next interval
      console.warn('[LocationTask] Batch upload deferred (offline/retry):', err.message);
    } finally {
      activeFlushPromise = null;
    }
  };

  activeFlushPromise = runFlush();
  await activeFlushPromise;

  return { flushed: totalFlushed, remaining: getQueuedLocationCount(resolvedUserId) };
}

// Register top-level background GPS TaskManager handler
if (!TaskManager.isTaskDefined(BACKGROUND_LOCATION_TASK)) {
  TaskManager.defineTask(BACKGROUND_LOCATION_TASK, async ({ data, error }) => {
    if (error) {
      console.error('[LocationTask] OS GPS callback error:', error.message);
      return;
    }
    const locations = data?.locations;
    if (!Array.isArray(locations) || locations.length === 0) return;

    let batteryPct = null;
    try {
      const level = await Battery.getBatteryLevelAsync();
      if (Number.isFinite(level) && level >= 0) {
        batteryPct = Math.round(level * 100);
      }
    } catch {
      batteryPct = null;
    }

    const latestLoc = locations[locations.length - 1];
    if (latestLoc?.coords) {
      recordLiveFix(latestLoc.coords, latestLoc.timestamp || Date.now());
    }

    const userId = await resolveCurrentUserId();
    if (!userId) {
      // Do not enqueue unowned GPS points after logout (prevents cross-user queue leaks on shared devices)
      return;
    }
    const formatted = locations
      .filter(
        (loc) =>
          loc?.coords &&
          Number.isFinite(loc.coords.latitude) &&
          Number.isFinite(loc.coords.longitude) &&
          Math.abs(loc.coords.latitude) <= 90 &&
          Math.abs(loc.coords.longitude) <= 180 &&
          !(loc.coords.latitude === 0 && loc.coords.longitude === 0)
      )
      .map((loc) => ({
        userId,
        lat: loc.coords.latitude,
        lng: loc.coords.longitude,
        accuracy: Number.isFinite(loc.coords.accuracy) ? loc.coords.accuracy : null,
        speed: Number.isFinite(loc.coords.speed) && loc.coords.speed >= 0 ? loc.coords.speed : 0,
        heading:
          Number.isFinite(loc.coords.heading) && loc.coords.heading >= 0
            ? loc.coords.heading
            : null,
        battery: batteryPct,
        recordedAt: new Date(loc.timestamp || Date.now()).toISOString(),
      }));

    if (formatted.length === 0) return;

    // Write-ahead persistence into SQLite before attempting HTTPS upload
    enqueueLocationPoints(formatted, userId);
    await flushOfflineLocationQueue();
  });
}

export async function requestLocationPermissions() {
  let fg = await Location.getForegroundPermissionsAsync();
  if (fg.status !== 'granted') {
    fg = await Location.requestForegroundPermissionsAsync();
  }
  if (fg.status !== 'granted') {
    throw new Error('Foreground GPS permission is required to punch in.');
  }

  let bg = await Location.getBackgroundPermissionsAsync();
  if (bg.status !== 'granted') {
    bg = await Location.requestBackgroundPermissionsAsync();
  }
  if (bg.status !== 'granted') {
    throw new Error(
      'Background location ("Allow all the time") is required so shift tracking continues when the screen is off.'
    );
  }
  return true;
}

export async function hasBackgroundLocationPermission() {
  try {
    const fg = await Location.getForegroundPermissionsAsync();
    const bg = await Location.getBackgroundPermissionsAsync();
    return fg.status === 'granted' && bg.status === 'granted';
  } catch {
    return false;
  }
}

export async function startBackgroundTracking({ skipPermissionPrompt = false } = {}) {
  if (skipPermissionPrompt) {
    const granted = await hasBackgroundLocationPermission();
    if (!granted) return false;
  } else {
    await requestLocationPermissions();
  }

  const alreadyRunning = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
  if (alreadyRunning) return true;

  await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, {
    accuracy: Location.Accuracy.High,
    timeInterval: 20000,
    distanceInterval: 10,
    deferredUpdatesInterval: 45000,
    deferredUpdatesDistance: 25,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: 'JGM ONE Shift Active',
      notificationBody: 'Live GPS telemetry is running for your field marketing shift.',
      notificationColor: '#16A34A',
    },
  });

  return true;
}

export async function stopBackgroundTracking({ drainAll = true } = {}) {
  try {
    const running = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
    if (running) {
      await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
    }
  } catch (err) {
    console.warn('[LocationTask] Error stopping tracking:', err.message);
  }
  if (drainAll) {
    return flushOfflineLocationQueue({ drainAll: true });
  }
  const uid = await resolveCurrentUserId();
  return { flushed: 0, remaining: getQueuedLocationCount(uid) };
}

export async function isBackgroundTrackingActive() {
  try {
    return await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
  } catch {
    return false;
  }
}
