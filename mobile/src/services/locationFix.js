import * as Location from 'expo-location';

let lastLiveFix = null; // { latitude, longitude, accuracy, speed, heading, timestamp }

function isValidCoords(coords) {
  return Boolean(
    coords &&
      Number.isFinite(coords.latitude) &&
      Number.isFinite(coords.longitude) &&
      Math.abs(coords.latitude) <= 90 &&
      Math.abs(coords.longitude) <= 180 &&
      !(coords.latitude === 0 && coords.longitude === 0)
  );
}

export function recordLiveFix(coords, timestamp = Date.now()) {
  if (!isValidCoords(coords)) return null;
  const ts = Number.isFinite(timestamp) ? timestamp : Date.now();
  const normalized = {
    latitude: coords.latitude,
    longitude: coords.longitude,
    accuracy: Number.isFinite(coords.accuracy) ? coords.accuracy : null,
    speed: Number.isFinite(coords.speed) ? coords.speed : 0,
    heading: Number.isFinite(coords.heading) ? coords.heading : null,
    timestamp: ts,
  };
  if (!lastLiveFix || ts >= lastLiveFix.timestamp) {
    lastLiveFix = normalized;
  }
  return normalized;
}

export function getCachedLiveFix(maxAgeMs = 120000) {
  if (!lastLiveFix) return null;
  if (maxAgeMs > 0 && Date.now() - lastLiveFix.timestamp > maxAgeMs) {
    return null;
  }
  return lastLiveFix;
}

export async function ensureForegroundLocationReady({ promptIfNeeded = true } = {}) {
  let fg = await Location.getForegroundPermissionsAsync();
  if (fg.status !== 'granted' && promptIfNeeded) {
    fg = await Location.requestForegroundPermissionsAsync();
  }
  if (fg.status !== 'granted') {
    return {
      ok: false,
      permissionDenied: true,
      servicesOff: false,
      reason: 'Location permission denied. Enable GPS in Settings to locate your position.',
    };
  }

  const enabled = await Location.hasServicesEnabledAsync();
  if (!enabled) {
    return {
      ok: false,
      permissionDenied: false,
      servicesOff: true,
      reason: 'Device Location Services are turned off. Turn on GPS to continue.',
    };
  }

  return { ok: true, permissionDenied: false, servicesOff: false, reason: '' };
}

export async function getTimedPosition(accuracy, timeoutMs = 8000) {
  let timerId;
  try {
    return await Promise.race([
      Location.getCurrentPositionAsync({
        accuracy,
        mayShowUserSettingsDialog: false,
      }),
      new Promise((_, reject) => {
        timerId = setTimeout(() => reject(new Error('GPS_TIMEOUT')), timeoutMs);
      }),
    ]);
  } finally {
    if (timerId) clearTimeout(timerId);
  }
}

/**
 * Acquires a fast, accurate one-shot GPS fix that works reliably both outdoors (High)
 * and indoors on Wi-Fi/Cell (Balanced fused fallback) without triggering Android's
 * unstable settings resolution dialog.
 */
export async function acquireFastPosition({ maxCacheAgeMs = 180000, promptIfNeeded = true } = {}) {
  const ready = await ensureForegroundLocationReady({ promptIfNeeded });
  if (!ready.ok) {
    throw new Error(ready.reason);
  }

  // Run High (satellite) and Balanced (Wi-Fi + Cell + GPS fused) in parallel.
  // Give High a 3.5s head start outdoors; fall back immediately to Balanced indoors.
  let balancedPos = null;
  const balancedPromise = getTimedPosition(Location.Accuracy.Balanced, 6000)
    .then((p) => {
      balancedPos = p;
      return p;
    })
    .catch(() => null);

  let pos = null;
  try {
    pos = await getTimedPosition(Location.Accuracy.High, 4500);
  } catch {
    pos = balancedPos || (await balancedPromise);
  }

  if (!isValidCoords(pos?.coords)) {
    pos = await Location.getLastKnownPositionAsync({ maxAge: maxCacheAgeMs }).catch(() => null);
  }
  if (!isValidCoords(pos?.coords)) {
    pos = await Location.getLastKnownPositionAsync({}).catch(() => null);
  }
  if (!isValidCoords(pos?.coords)) {
    const mem = getCachedLiveFix(300000);
    if (mem) {
      return { coords: mem, timestamp: mem.timestamp };
    }
    throw new Error(
      'Unable to acquire GPS fix. Step near a window or make sure Location is set to High Accuracy.'
    );
  }

  recordLiveFix(pos.coords, pos.timestamp || Date.now());
  return pos;
}

/**
 * Starts a resilient foreground GPS watcher for MapScreen and CheckInScreen.
 * - Uses distanceInterval: 0 so stationary Android devices receive immediate fixes.
 * - Passes mayShowUserSettingsDialog: false to prevent expo-location Android 14/15
 *   dialog-bounce loops and ApiException ClassCastException crashes.
 * - Seeds quickly from recent last-known/memory fix + Balanced one-shot, then upgrades
 *   to continuous High accuracy (with Balanced fallback watcher if indoors).
 */
export function startReliableForegroundWatch({
  onLocation,
  onError,
  timeInterval = 3000,
  allowStaleSeed = true,
  promptIfNeeded = true,
}) {
  let cancelled = false;
  let highSub = null;
  let balancedSub = null;
  let fallbackTimer = null;
  let receivedFreshFix = false;
  let receivedHighFix = false;

  const emitFix = (coords, timestamp, { isFresh = true, isHigh = false } = {}) => {
    if (cancelled || !isValidCoords(coords)) return;
    const saved = recordLiveFix(coords, timestamp || Date.now());
    if (!saved) return;
    if (isFresh) receivedFreshFix = true;
    if (isHigh) {
      receivedHighFix = true;
      if (balancedSub) {
        try {
          balancedSub.remove();
        } catch {
          // ignore
        }
        balancedSub = null;
      }
    }
    onLocation?.(saved, { isFresh, isHigh });
  };

  (async () => {
    try {
      const ready = await ensureForegroundLocationReady({ promptIfNeeded });
      if (cancelled) return;
      if (!ready.ok) {
        onError?.(ready.reason, ready);
        return;
      }

      // 1. Instant seed from recent in-memory fix or OS lastKnownPosition
      const memFix = getCachedLiveFix(allowStaleSeed ? 300000 : 60000);
      if (memFix && !cancelled) {
        emitFix(memFix, memFix.timestamp, { isFresh: false });
      } else {
        const lastKnown =
          (await Location.getLastKnownPositionAsync({ maxAge: 300000 }).catch(() => null)) ||
          (allowStaleSeed
            ? await Location.getLastKnownPositionAsync({}).catch(() => null)
            : null);
        if (lastKnown?.coords && !cancelled) {
          emitFix(lastKnown.coords, lastKnown.timestamp, { isFresh: false });
        }
      }

      if (cancelled) return;

      // 2. Fast parallel Balanced one-shot so indoor Wi-Fi/Cell fix locks within ~1-3s
      getTimedPosition(Location.Accuracy.Balanced, 6500)
        .then((pos) => {
          if (!cancelled && !receivedHighFix && pos?.coords) {
            emitFix(pos.coords, pos.timestamp, { isFresh: true, isHigh: false });
          }
        })
        .catch(() => {});

      // 3. Primary High-accuracy continuous watcher (distanceInterval: 0 delivers initial fix immediately)
      try {
        const watcher = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.High,
            timeInterval,
            distanceInterval: 0,
            mayShowUserSettingsDialog: false,
          },
          (pos) => {
            if (cancelled || !pos?.coords) return;
            emitFix(pos.coords, pos.timestamp, { isFresh: true, isHigh: true });
          },
          (errMsg) => {
            if (!cancelled && !receivedFreshFix) {
              console.warn('[LocationFix] High watcher callback warning:', errMsg);
            }
          }
        );
        if (cancelled) {
          watcher.remove();
        } else {
          highSub = watcher;
        }
      } catch (highErr) {
        console.warn('[LocationFix] High watcher failed, switching to Balanced:', highErr?.message);
      }

      if (cancelled) return;

      // 4. Indoor fallback: if High watcher hasn't delivered a fix after 4.5s (or failed to start),
      //    start a Balanced watcher so indoor devices always get continuous updates.
      const startBalancedFallback = async () => {
        if (cancelled || receivedHighFix || balancedSub) return;
        try {
          const bWatcher = await Location.watchPositionAsync(
            {
              accuracy: Location.Accuracy.Balanced,
              timeInterval: Math.max(4000, timeInterval),
              distanceInterval: 0,
              mayShowUserSettingsDialog: false,
            },
            (pos) => {
              if (cancelled || !pos?.coords) return;
              emitFix(pos.coords, pos.timestamp, { isFresh: true, isHigh: false });
            },
            (errMsg) => {
              if (!cancelled && !receivedFreshFix) {
                onError?.(errMsg || 'Unable to acquire GPS fix.');
              }
            }
          );
          if (cancelled || receivedHighFix) {
            bWatcher.remove();
          } else {
            balancedSub = bWatcher;
          }
        } catch (balErr) {
          if (!cancelled && !receivedFreshFix && !highSub) {
            onError?.(balErr?.message || 'Unable to start GPS watcher. Check Location Services.');
          }
        }
      };

      if (!highSub) {
        await startBalancedFallback();
      } else {
        fallbackTimer = setTimeout(() => {
          startBalancedFallback();
        }, 4500);
      }
    } catch (err) {
      if (!cancelled) {
        onError?.(err?.message || 'Unable to start GPS watcher. Check Location Services.');
      }
    }
  })();

  return () => {
    cancelled = true;
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    if (highSub) {
      try {
        highSub.remove();
      } catch {
        // ignore
      }
      highSub = null;
    }
    if (balancedSub) {
      try {
        balancedSub.remove();
      } catch {
        // ignore
      }
      balancedSub = null;
    }
  };
}
