import React, { useEffect, useMemo } from 'react';
import { CircleMarker, Marker, Polyline, Popup, useMap } from 'react-leaflet';
import L from 'leaflet';
import { formatTimeIST } from '../../utils/formatters';

const playbackCursorIcon = L.divIcon({
  className: 'jgm-agent-marker',
  html: `
    <div style="width:26px;height:26px;border-radius:9999px;background:#38bdf8;border:3px solid #ffffff;box-shadow:0 0 16px rgba(56,189,248,0.85);display:flex;align-items:center;justify-content:center;color:#0f172a;font-weight:800;font-size:11px;">
      ▶
    </div>
  `,
  iconSize: [26, 26],
  iconAnchor: [13, 13],
});

export default function PlaybackLayer({ playbackData, currentIndex }) {
  const map = useMap();
  const points = useMemo(
    () =>
      (playbackData?.points || []).filter(
        (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng)
      ),
    [playbackData]
  );
  const historicalPins = useMemo(
    () =>
      (playbackData?.pins || []).filter(
        (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng)
      ),
    [playbackData]
  );

  useEffect(() => {
    const coords = [
      ...points.map((p) => [p.lat, p.lng]),
      ...historicalPins.map((p) => [p.lat, p.lng]),
    ];
    if (coords.length > 0) {
      const bounds = L.latLngBounds(coords);
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16 });
      }
    }
  }, [map, points, historicalPins]);

  if (!playbackData || (points.length === 0 && historicalPins.length === 0)) return null;

  const fullPath = points.map((p) => [p.lat, p.lng]);
  const safeIdx = points.length > 0 ? Math.min(Math.max(0, currentIndex), points.length - 1) : 0;
  const traveledPath = fullPath.slice(0, safeIdx + 1);
  const activePoint = points[safeIdx] || null;
  const firstPoint = points[0] || null;
  const lastPoint = points[points.length - 1] || null;

  return (
    <>
      {points.length > 0 && (
        <>
          {/* Full trail */}
          <Polyline
            positions={fullPath}
            pathOptions={{ color: '#475569', weight: 4, opacity: 0.55, dashArray: '6 6' }}
          />
          {/* Played trail */}
          <Polyline
            positions={traveledPath}
            pathOptions={{ color: '#38bdf8', weight: 5, opacity: 0.95 }}
          />

          {/* Start marker */}
          {firstPoint && (
            <CircleMarker
              center={[firstPoint.lat, firstPoint.lng]}
              radius={7}
              pathOptions={{ color: '#ffffff', fillColor: '#10b981', fillOpacity: 1, weight: 2 }}
            >
              <Popup>
                <div className="text-xs text-slate-900">
                  <div className="font-semibold">Shift Start</div>
                  <div>{formatTimeIST(firstPoint.recordedAt)}</div>
                </div>
              </Popup>
            </CircleMarker>
          )}

          {/* End marker */}
          {lastPoint && (
            <CircleMarker
              center={[lastPoint.lat, lastPoint.lng]}
              radius={7}
              pathOptions={{ color: '#ffffff', fillColor: '#f43f5e', fillOpacity: 1, weight: 2 }}
            >
              <Popup>
                <div className="text-xs text-slate-900">
                  <div className="font-semibold">Latest / End Point</div>
                  <div>{formatTimeIST(lastPoint.recordedAt)}</div>
                </div>
              </Popup>
            </CircleMarker>
          )}

          {/* Active playback cursor */}
          {activePoint && (
            <Marker position={[activePoint.lat, activePoint.lng]} icon={playbackCursorIcon}>
              <Popup>
                <div className="text-xs text-slate-900 space-y-0.5">
                  <div className="font-semibold">{playbackData.agent?.name}</div>
                  <div>Time: {formatTimeIST(activePoint.recordedAt)}</div>
                  <div>Speed: {activePoint.speed ?? 0} km/h</div>
                  {activePoint.battery !== null && activePoint.battery !== undefined && (
                    <div>Battery: {activePoint.battery}%</div>
                  )}
                  {activePoint.accuracy !== null && activePoint.accuracy !== undefined && (
                    <div>GPS Accuracy: ±{Math.round(activePoint.accuracy)}m</div>
                  )}
                </div>
              </Popup>
            </Marker>
          )}
        </>
      )}

      {/* Historical pins visited/dispatched on this playback date */}
      {historicalPins
        .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
        .map((pin) => {
          const fill =
            pin.status === 'completed'
              ? '#10b981'
              : pin.status === 'arrived'
                ? '#a855f7'
                : pin.status === 'cancelled'
                  ? '#64748b'
                  : '#3b82f6';
          return (
            <CircleMarker
              key={pin._id}
              center={[pin.lat, pin.lng]}
              radius={8}
              pathOptions={{ color: '#ffffff', fillColor: fill, fillOpacity: 0.95, weight: 2.5 }}
            >
              <Popup>
                <div className="min-w-[190px] text-xs text-slate-900 space-y-1">
                  <div className="font-bold">{pin.title}</div>
                  <div className="text-[11px] uppercase font-semibold text-slate-600">
                    {pin.status}
                  </div>
                  {pin.address && <div className="text-[11px] text-slate-600">{pin.address}</div>}
                  {pin.completedAt && (
                    <div className="text-[11px] text-slate-500">
                      Completed: {formatTimeIST(pin.completedAt)}
                    </div>
                  )}
                  {(pin.leadName || pin.outcome) && (
                    <div className="rounded bg-emerald-50 p-1 text-[11px] text-emerald-900">
                      {pin.leadName ? (
                        <>
                          Lead: <strong>{pin.leadName}</strong>
                          {pin.outcome ? ` · ${pin.outcome}` : ''}
                        </>
                      ) : (
                        <>
                          Outcome: <strong>{pin.outcome}</strong>
                        </>
                      )}
                    </div>
                  )}
                  {typeof pin.photoUrl === 'string' &&
                    /^https:\/\//i.test(pin.photoUrl.trim()) && (
                      <a
                        href={pin.photoUrl.trim()}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block pt-1"
                      >
                        <img
                          src={pin.photoUrl.trim()}
                          alt="Visit proof"
                          className="h-20 w-full rounded object-cover border border-slate-200"
                        />
                      </a>
                    )}
                </div>
              </Popup>
            </CircleMarker>
          );
        })}
    </>
  );
}
