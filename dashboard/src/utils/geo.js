const EARTH_RADIUS_M = 6371000;

export function haversineMeters(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return EARTH_RADIUS_M * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function findNearestAgents(agents, targetLat, targetLng, count = 3) {
  return (agents || [])
    .filter((a) => Number.isFinite(a.lat) && Number.isFinite(a.lng))
    .map((agent) => ({
      ...agent,
      distanceMeters: Math.round(haversineMeters(targetLat, targetLng, agent.lat, agent.lng)),
    }))
    .sort((a, b) => {
      // Prioritize punched-in agents slightly only if distances are identical; otherwise strictly nearest
      if (a.distanceMeters !== b.distanceMeters) {
        return a.distanceMeters - b.distanceMeters;
      }
      return (b.punchedIn ? 1 : 0) - (a.punchedIn ? 1 : 0);
    })
    .slice(0, count);
}

export function formatDistance(meters) {
  if (!Number.isFinite(meters)) return '—';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}
