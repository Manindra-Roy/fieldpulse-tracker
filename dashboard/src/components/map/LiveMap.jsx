import React, { useEffect, useMemo } from 'react';
import L from 'leaflet';
import {
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import GeofenceLayer from './GeofenceLayer';
import { ProximityMapOverlay } from './ProximityFinder';
import PlaybackLayer from './PlaybackLayer';
import { formatRelativeTime, formatTimeIST, getInitials } from '../../utils/formatters';
import { formatDistance, haversineMeters } from '../../utils/geo';

const DEFAULT_LAT = Number(import.meta.env.VITE_DEFAULT_MAP_LAT) || 28.6139;
const DEFAULT_LNG = Number(import.meta.env.VITE_DEFAULT_MAP_LNG) || 77.209;
const DEFAULT_ZOOM = Number(import.meta.env.VITE_DEFAULT_MAP_ZOOM) || 12;

const agentIconCache = new Map();
const pinIconCache = new Map();

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, (ch) => {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return map[ch] || ch;
  });
}

function getSafeAvatarUrl(url) {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (
    trimmed.startsWith('https://') ||
    /^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(trimmed) ||
    (!import.meta.env.PROD && trimmed.startsWith('http://localhost'))
  ) {
    return trimmed;
  }
  return '';
}

function createAgentIcon(agent) {
  const isBreached = (agent.breachedGeofenceIds || []).length > 0;
  const isGuider = agent.role === 'guider';
  let bg = '#64748b'; // offline / punched_out
  if (agent.status === 'active' || agent.status === 'online') bg = '#10b981';
  else if (agent.status === 'idle') bg = '#f59e0b';
  if (isBreached) bg = '#ef4444';

  const initials = escapeHtml(getInitials(agent.name) || (isGuider ? 'GD' : 'AG'));
  const safeAvatar = getSafeAvatarUrl(agent.avatarUrl);
  const cacheKey = `${initials}|${bg}|${isBreached ? '1' : '0'}|${isGuider ? 'G' : 'A'}|${safeAvatar}`;
  if (agentIconCache.has(cacheKey)) {
    return agentIconCache.get(cacheKey);
  }
  if (agentIconCache.size > 300) {
    agentIconCache.clear();
  }

  const pulse = isBreached
    ? `<div class="breach-ring" style="position:absolute;inset:-6px;border-radius:9999px;border:3px solid #ef4444;"></div>`
    : '';
  const borderColor = safeAvatar ? bg : isGuider ? '#f59e0b' : '#ffffff';
  const guiderBadge = isGuider
    ? `<div style="position:absolute;right:-3px;bottom:-3px;width:15px;height:15px;border-radius:9999px;background:#f59e0b;border:1.5px solid #0f172a;color:#0f172a;font-size:9px;font-weight:900;display:flex;align-items:center;justify-content:center;line-height:1;">G</div>`
    : '';
  const statusDot =
    safeAvatar && !isGuider
      ? `<div style="position:absolute;right:-1px;bottom:-1px;width:11px;height:11px;border-radius:9999px;background:${bg};border:2px solid #0f172a;"></div>`
      : '';
  const innerContent = safeAvatar
    ? `<img src="${escapeHtml(safeAvatar)}" alt="${escapeHtml(agent.name)}" style="width:100%;height:100%;object-fit:cover;display:block;" />`
    : initials;

  const icon = L.divIcon({
    className: 'jgm-agent-marker',
    html: `
      <div style="position:relative;width:40px;height:40px;display:flex;align-items:center;justify-content:center;">
        ${pulse}
        <div style="width:38px;height:38px;border-radius:${isGuider ? '11px' : '9999px'};overflow:hidden;background:${bg};border:2.5px solid ${borderColor};box-shadow:0 3px 10px rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;color:#ffffff;font-weight:700;font-size:12px;letter-spacing:0.02em;">
          ${innerContent}
        </div>
        ${guiderBadge}
        ${statusDot}
      </div>
    `,
    iconSize: [40, 40],
    iconAnchor: [20, 20],
    popupAnchor: [0, -20],
  });
  agentIconCache.set(cacheKey, icon);
  return icon;
}

function createPinIcon(status) {
  const key = status || 'assigned';
  if (pinIconCache.has(key)) {
    return pinIconCache.get(key);
  }
  const colorMap = {
    assigned: '#3b82f6',
    arrived: '#a855f7',
    completed: '#10b981',
    cancelled: '#64748b',
  };
  const color = colorMap[key] || '#3b82f6';
  const icon = L.divIcon({
    className: 'jgm-agent-marker',
    html: `
      <div style="width:24px;height:24px;border-radius:8px 8px 8px 0;transform:rotate(-45deg);background:${color};border:2px solid #ffffff;box-shadow:0 2px 8px rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;">
        <div style="width:6px;height:6px;border-radius:9999px;background:#ffffff;transform:rotate(45deg);"></div>
      </div>
    `,
    iconSize: [24, 24],
    iconAnchor: [12, 24],
    popupAnchor: [0, -24],
  });
  pinIconCache.set(key, icon);
  return icon;
}

function MapClickHandler({ mapMode, onMapClick }) {
  useMapEvents({
    click(e) {
      if (mapMode === 'dispatch' || mapMode === 'proximity') {
        onMapClick({ lat: e.latlng.lat, lng: e.latlng.lng });
      }
    },
  });
  return null;
}

function FlyToController({ focusTarget, fitBoundsTarget }) {
  const map = useMap();
  useEffect(() => {
    if (focusTarget && Number.isFinite(focusTarget.lat) && Number.isFinite(focusTarget.lng)) {
      map.flyTo([focusTarget.lat, focusTarget.lng], focusTarget.zoom || 15, {
        duration: 0.7,
      });
    }
  }, [focusTarget, map]);

  useEffect(() => {
    if (!fitBoundsTarget?.points || fitBoundsTarget.points.length === 0) return;
    if (fitBoundsTarget.points.length === 1) {
      map.flyTo(fitBoundsTarget.points[0], 15, { duration: 0.7 });
      return;
    }
    map.fitBounds(fitBoundsTarget.points, { padding: [60, 60], maxZoom: 15 });
  }, [fitBoundsTarget, map]);
  return null;
}

function MapResizeObserver() {
  const map = useMap();
  useEffect(() => {
    const container = map.getContainer();
    if (!container || typeof ResizeObserver === 'undefined') return undefined;
    let rafId = null;
    const observer = new ResizeObserver(() => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        map.invalidateSize({ animate: false });
      });
    });
    observer.observe(container);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [map]);
  return null;
}

export default function LiveMap({
  agents,
  pins,
  geofences,
  guiderNameById,
  isAdmin,
  currentUserId,
  showAssignmentLinks,
  mapMode,
  focusTarget,
  fitBoundsTarget,
  proximityTarget,
  nearestAgents,
  playbackData,
  playbackIndex,
  onMapClick,
  onPolygonDrawn,
  onDeleteGeofence,
  onOpenChat,
  onOpenGuiderChat,
  onOpenPlayback,
  onCancelPin,
}) {
  const agentById = useMemo(() => {
    const map = new Map();
    for (const ag of agents || []) {
      map.set(ag.agentId, ag);
    }
    return map;
  }, [agents]);

  const assignmentLinks = useMemo(() => {
    if (!showAssignmentLinks || playbackData) return [];
    const links = [];
    for (const pin of pins || []) {
      if (pin.status !== 'assigned' && pin.status !== 'arrived') continue;
      if (!Number.isFinite(pin.lat) || !Number.isFinite(pin.lng)) continue;
      const targetAgentId =
        typeof pin.agentId === 'object' ? pin.agentId?._id || pin.agentId?.id : pin.agentId;
      const ag = targetAgentId ? agentById.get(String(targetAgentId)) : null;
      if (!ag || !Number.isFinite(ag.lat) || !Number.isFinite(ag.lng)) continue;
      const distanceMeters = haversineMeters(ag.lat, ag.lng, pin.lat, pin.lng);
      links.push({
        id: `${pin._id}-${ag.agentId}`,
        pin,
        agent: ag,
        distanceMeters,
        positions: [
          [ag.lat, ag.lng],
          [pin.lat, pin.lng],
        ],
        color: pin.status === 'arrived' ? '#a855f7' : '#3b82f6',
      });
    }
    return links;
  }, [showAssignmentLinks, playbackData, pins, agentById]);
  const breachedGeofenceIds = useMemo(() => {
    const set = new Set();
    for (const ag of agents || []) {
      for (const id of ag.breachedGeofenceIds || []) {
        set.add(id);
      }
    }
    return set;
  }, [agents]);

  const showLiveAgents = !playbackData;

  return (
    <MapContainer
      center={[DEFAULT_LAT, DEFAULT_LNG]}
      zoom={DEFAULT_ZOOM}
      className="h-full w-full"
      zoomControl={true}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        referrerPolicy="strict-origin-when-cross-origin"
        maxZoom={19}
      />

      <MapClickHandler mapMode={mapMode} onMapClick={onMapClick} />
      <FlyToController focusTarget={focusTarget} fitBoundsTarget={fitBoundsTarget} />
      <MapResizeObserver />

      <GeofenceLayer
        geofences={geofences}
        breachedGeofenceIds={breachedGeofenceIds}
        isAdmin={isAdmin}
        currentUserId={currentUserId}
        drawMode={mapMode === 'geofence'}
        onPolygonDrawn={onPolygonDrawn}
        onDeleteGeofence={onDeleteGeofence}
      />

      {/* Visual Assignment Links: Active Dispatched Pins -> Assigned Agents */}
      {assignmentLinks.map((link) => (
        <Polyline
          key={link.id}
          positions={link.positions}
          pathOptions={{
            color: link.color,
            weight: 2.5,
            dashArray: link.pin.status === 'arrived' ? '4 4' : '7 6',
            opacity: 0.85,
          }}
        >
          <Tooltip sticky>
            <div className="text-xs">
              <div className="font-semibold">
                {link.agent.name} → {link.pin.title}
              </div>
              <div>
                Assigned by {link.pin.guiderId?.name || 'Operations'} ·{' '}
                {formatDistance(link.distanceMeters)} ({link.pin.status})
              </div>
            </div>
          </Tooltip>
        </Polyline>
      ))}

      {!playbackData && (
        <ProximityMapOverlay targetPoint={proximityTarget} nearestAgents={nearestAgents} />
      )}

      {playbackData && <PlaybackLayer playbackData={playbackData} currentIndex={playbackIndex} />}

      {/* Live Agent Markers */}
      {showLiveAgents &&
        (agents || [])
          .filter((ag) => Number.isFinite(ag.lat) && Number.isFinite(ag.lng))
          .map((ag) => (
            <Marker key={ag.agentId} position={[ag.lat, ag.lng]} icon={createAgentIcon(ag)}>
              <Popup>
                <div className="min-w-[220px] text-slate-900">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-slate-200 bg-slate-800 text-xs font-bold text-white">
                        {getSafeAvatarUrl(ag.avatarUrl) ? (
                          <img
                            src={getSafeAvatarUrl(ag.avatarUrl)}
                            alt={ag.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          getInitials(ag.name) || 'AG'
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-bold text-sm truncate">{ag.name}</span>
                          {ag.role === 'guider' && (
                            <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-800">
                              Guider
                            </span>
                          )}
                        </div>
                        {ag.employeeCode && (
                          <div className="text-[10px] font-mono text-slate-500">
                            {ag.employeeCode}
                          </div>
                        )}
                      </div>
                    </div>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                        ag.status === 'active' || ag.status === 'online'
                          ? 'bg-emerald-100 text-emerald-700'
                          : ag.status === 'idle'
                            ? 'bg-amber-100 text-amber-700'
                            : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {ag.status}
                    </span>
                  </div>
                  <div className="mt-1.5 grid grid-cols-2 gap-1 text-xs text-slate-700">
                    <div>Speed: {ag.speedKmh || 0} km/h</div>
                    <div>
                      Battery:{' '}
                      {ag.battery !== null && ag.battery !== undefined ? `${ag.battery}%` : '—'}
                    </div>
                    <div>Distance: {ag.roadSnappedKm ?? ag.liveDistanceKm ?? 0} km</div>
                    <div>Visits: {ag.visitsCompleted || 0}</div>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    Last seen: {formatRelativeTime(ag.lastSeen)}
                  </div>
                  {ag.role !== 'guider' && ag.guiderId && guiderNameById?.get(ag.guiderId) && (
                    <div className="mt-0.5 text-[11px] text-slate-600">
                      Guider:{' '}
                      <span className="font-semibold text-slate-800">
                        {guiderNameById.get(ag.guiderId)}
                      </span>
                    </div>
                  )}
                  {(ag.breachedGeofenceIds || []).length > 0 && (
                    <div className="mt-1.5 rounded bg-red-100 px-2 py-1 text-[11px] font-semibold text-red-700">
                      Outside assigned territory!
                    </div>
                  )}
                  <div className="mt-2.5 flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => onOpenChat(ag)}
                      className="flex-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                    >
                      Chat
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenPlayback(ag)}
                      className="flex-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-700"
                    >
                      Playback
                    </button>
                  </div>
                </div>
              </Popup>
            </Marker>
          ))}

      {/* Dispatched Pins (hidden while viewing historical route playback) */}
      {showLiveAgents &&
        (pins || [])
          .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
          .map((pin) => {
            const pinOwnerId =
              typeof pin.guiderId === 'object' ? pin.guiderId?._id || pin.guiderId?.id : pin.guiderId;
            const canChatGuider =
              isAdmin &&
              pinOwnerId &&
              String(pinOwnerId) !== String(currentUserId) &&
              guiderNameById?.has(String(pinOwnerId));
            const canCancel =
              (pin.status === 'assigned' || pin.status === 'arrived') &&
              (isAdmin || (pinOwnerId && String(pinOwnerId) === String(currentUserId)));

            return (
              <Marker key={pin._id} position={[pin.lat, pin.lng]} icon={createPinIcon(pin.status)}>
                <Popup>
                  <div className="min-w-[220px] max-w-[260px] text-slate-900">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-xs">{pin.title}</span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-700">
                        {pin.status}
                      </span>
                    </div>
                    {pin.address && <p className="mt-1 text-[11px] text-slate-600">{pin.address}</p>}
                    <div className="mt-1 text-[11px] text-slate-600">
                      Assigned To:{' '}
                      <span className="font-semibold text-slate-800">
                        {pin.agentId?.name || 'Assigned'}
                      </span>
                    </div>
                    {pin.guiderId?.name && (
                      <div className="text-[11px] text-slate-600">
                        Assigned By:{' '}
                        <span className="font-semibold text-amber-700">{pin.guiderId.name}</span>
                      </div>
                    )}
                    <div className="text-[11px] text-slate-500">
                      Dispatched: {formatTimeIST(pin.dispatchedAt)}
                    </div>
                    {canChatGuider && onOpenGuiderChat && (
                      <button
                        type="button"
                        onClick={() => onOpenGuiderChat(pin.guiderId)}
                        className="mt-2 w-full rounded bg-blue-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-blue-700"
                      >
                        Chat with Guider (
                        {pin.guiderId?.name || guiderNameById?.get(String(pinOwnerId)) || 'Guider'})
                      </button>
                    )}
                    {(pin.leadName || pin.outcome || pin.materialsGiven) && (
                      <div className="mt-1.5 rounded bg-emerald-50 p-1.5 text-[11px]">
                        {pin.leadName && (
                          <div className="font-semibold text-emerald-900">Lead: {pin.leadName}</div>
                        )}
                        {pin.outcome && (
                          <div className="text-emerald-800">Outcome: {pin.outcome}</div>
                        )}
                        {pin.materialsGiven && (
                          <div className="text-emerald-700">Materials: {pin.materialsGiven}</div>
                        )}
                      </div>
                    )}
                    {getSafeAvatarUrl(pin.photoUrl) && (
                      <a
                        href={getSafeAvatarUrl(pin.photoUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 block overflow-hidden rounded border border-slate-200"
                      >
                        <img
                          src={getSafeAvatarUrl(pin.photoUrl)}
                          alt="Check-in proof"
                          className="h-24 w-full object-cover"
                        />
                      </a>
                    )}
                    {canCancel && (
                      <button
                        type="button"
                        onClick={() => onCancelPin(pin._id)}
                        className="mt-2 w-full rounded bg-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-red-100 hover:text-red-700"
                      >
                        Cancel Pin
                      </button>
                    )}
                  </div>
                </Popup>
              </Marker>
            );
          })}
    </MapContainer>
  );
}
