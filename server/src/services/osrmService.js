const { downsamplePoints, haversineMeters, isValidLatLng } = require('../utils/geo');

const DEFAULT_OSRM_BASE_URL = 'https://router.project-osrm.org';
const DEFAULT_OSRM_TIMEOUT_MS = 8000;

function roundKm(value) {
  return Number(Math.max(0, value).toFixed(3));
}

/**
 * Downsamples shift coordinates to <= 80 points and queries OSRM Match API
 * to compute road-snapped mileage (km). Always falls back to liveDistanceMeters / 1000
 * on timeout, network failure, or sparse points per AGENTS.md Rule 4.
 */
async function computeRoadSnappedKm(locationPoints, liveDistanceMeters = 0) {
  const fallbackKm = roundKm((Number(liveDistanceMeters) || 0) / 1000);

  const validPoints = (locationPoints || [])
    .filter(
      (p) =>
        p &&
        isValidLatLng(Number(p.lat), Number(p.lng)) &&
        Number.isFinite(new Date(p.recordedAt).getTime())
    )
    .sort((a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime());

  if (validPoints.length < 2) {
    return {
      roadSnappedKm: fallbackKm,
      mileageSource: 'haversine_fallback',
      pointsUsed: validPoints.length,
    };
  }

  // Prefer accurate fixes (<= 50m) so noisy indoor cell jumps don't distort road snapping
  const accuratePoints = validPoints.filter((p) => {
    const acc =
      p.accuracy !== null && p.accuracy !== undefined && p.accuracy !== ''
        ? Number(p.accuracy)
        : NaN;
    return Number.isFinite(acc) && acc <= 50;
  });
  const candidatePoints = accuratePoints.length >= 2 ? accuratePoints : validPoints;

  // Early exit for stationary shifts so GPS jitter across a divided highway cannot bill a U-turn loop
  if (Number(liveDistanceMeters) < 20) {
    let maxDisp = 0;
    const origin = candidatePoints[0];
    for (let i = 1; i < candidatePoints.length; i += 1) {
      const d = haversineMeters(
        Number(origin.lat),
        Number(origin.lng),
        Number(candidatePoints[i].lat),
        Number(candidatePoints[i].lng)
      );
      if (Number.isFinite(d) && d > maxDisp) maxDisp = d;
    }
    if (maxDisp < 25) {
      return {
        roadSnappedKm: fallbackKm,
        mileageSource: 'haversine_fallback',
        pointsUsed: candidatePoints.length,
      };
    }
  }
  // Deduplicate stationary clusters (<15m) before downsampling so OSRM doesn't waste points on parked stops
  const movingPoints = [candidatePoints[0]];
  for (let i = 1; i < candidatePoints.length; i += 1) {
    const prev = movingPoints[movingPoints.length - 1];
    const curr = candidatePoints[i];
    if (
      i === candidatePoints.length - 1 ||
      haversineMeters(Number(prev.lat), Number(prev.lng), Number(curr.lat), Number(curr.lng)) >= 15
    ) {
      movingPoints.push(curr);
    }
  }
  const sampled = downsamplePoints(movingPoints.length >= 2 ? movingPoints : candidatePoints, 80);

  // Build OSRM parameters: lng,lat;lng,lat... with strictly increasing timestamps
  const coordParts = [];
  const radiusParts = [];
  const timestampParts = [];
  let prevSec = 0;

  for (const pt of sampled) {
    const lat = Number(pt.lat);
    const lng = Number(pt.lng);
    coordParts.push(`${lng.toFixed(6)},${lat.toFixed(6)}`);

    const acc =
      pt.accuracy !== null && pt.accuracy !== undefined && pt.accuracy !== ''
        ? Number(pt.accuracy)
        : NaN;
    const radius = Number.isFinite(acc) && acc > 0 ? Math.min(50, Math.max(10, Math.round(acc))) : 25;
    radiusParts.push(String(radius));

    let sec = Math.floor(new Date(pt.recordedAt).getTime() / 1000);
    if (!Number.isFinite(sec) || sec <= prevSec) {
      sec = prevSec + 1;
    }
    prevSec = sec;
    timestampParts.push(String(sec));
  }

  const baseUrl = (process.env.OSRM_BASE_URL || DEFAULT_OSRM_BASE_URL).replace(/\/+$/, '');
  const rawTimeout = Number(process.env.OSRM_TIMEOUT_MS);
  const timeoutMs =
    Number.isFinite(rawTimeout) && rawTimeout >= 1000 ? rawTimeout : DEFAULT_OSRM_TIMEOUT_MS;

  // gaps=ignore prevents OSRM from splitting & dropping legs across >60s gaps on downsampled multi-hour shifts
  const url =
    `${baseUrl}/match/v1/driving/${coordParts.join(';')}` +
    `?overview=false&gaps=ignore&radiuses=${radiusParts.join(';')}&timestamps=${timestampParts.join(';')}`;

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'JGM-ONE/1.0 (https://track.jgmindustries.in)',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      throw new Error(`OSRM HTTP ${response.status}`);
    }

    const data = await response.json();
    if (data.code !== 'Ok' || !Array.isArray(data.matchings) || data.matchings.length === 0) {
      throw new Error(`OSRM match failed: ${data.code || 'no_matchings'}`);
    }

    if (Array.isArray(data.tracepoints) && data.tracepoints.length > 0) {
      const matchedCount = data.tracepoints.filter(Boolean).length;
      if (matchedCount / sampled.length < 0.5) {
        throw new Error(`OSRM low match ratio (${matchedCount}/${sampled.length})`);
      }
    }

    const totalMeters = data.matchings.reduce(
      (sum, matching) => sum + (Number(matching.distance) || 0),
      0
    );

    if (!Number.isFinite(totalMeters) || totalMeters <= 0) {
      throw new Error('OSRM returned zero distance');
    }

    // Guard against OSRM splitting/dropping legs OR mis-snapping across divided carriageways
    if (Number(liveDistanceMeters) > 200 && totalMeters < Number(liveDistanceMeters) * 0.5) {
      throw new Error(
        `OSRM distance (${Math.round(totalMeters)}m) implausibly lower than live Haversine (${Math.round(liveDistanceMeters)}m)`
      );
    }
    const maxPlausibleMeters = Math.max(Number(liveDistanceMeters) * 2.5, Number(liveDistanceMeters) + 1500);
    if (totalMeters > maxPlausibleMeters) {
      throw new Error(
        `OSRM distance (${Math.round(totalMeters)}m) implausibly higher than live Haversine (${Math.round(liveDistanceMeters)}m)`
      );
    }

    return {
      roadSnappedKm: roundKm(totalMeters / 1000),
      mileageSource: 'osrm',
      pointsUsed: sampled.length,
    };
  } catch (err) {
    console.warn(`[OSRM] Falling back to liveDistanceMeters (${fallbackKm} km):`, err.message);
    return {
      roadSnappedKm: fallbackKm,
      mileageSource: 'haversine_fallback',
      pointsUsed: sampled.length,
    };
  }
}

module.exports = { computeRoadSnappedKm };
