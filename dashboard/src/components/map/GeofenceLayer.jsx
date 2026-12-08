import React, { useEffect } from 'react';
import L from 'leaflet';
import 'leaflet-draw';
import { Polygon, Popup, Tooltip, useMap } from 'react-leaflet';

export default function GeofenceLayer({
  geofences,
  breachedGeofenceIds,
  isAdmin = false,
  currentUserId = null,
  drawMode,
  onPolygonDrawn,
  onDeleteGeofence,
}) {
  const map = useMap();

  useEffect(() => {
    if (!drawMode) return undefined;

    const drawnItems = new L.FeatureGroup();
    map.addLayer(drawnItems);

    const drawControl = new L.Control.Draw({
      position: 'topright',
      edit: false,
      draw: {
        polygon: {
          allowIntersection: false,
          showArea: false,
          shapeOptions: {
            color: '#3b82f6',
            weight: 2,
            fillOpacity: 0.18,
          },
        },
        rectangle: {
          showArea: false,
          shapeOptions: {
            color: '#3b82f6',
            weight: 2,
            fillOpacity: 0.18,
          },
        },
        polyline: false,
        circle: false,
        circlemarker: false,
        marker: false,
      },
    });

    map.addControl(drawControl);

    const handleCreated = (event) => {
      const layer = event.layer;
      const geojson = layer.toGeoJSON();
      if (geojson?.geometry?.type === 'Polygon') {
        onPolygonDrawn(geojson.geometry);
      }
      drawnItems.clearLayers();
    };

    map.on(L.Draw.Event.CREATED, handleCreated);

    return () => {
      map.off(L.Draw.Event.CREATED, handleCreated);
      map.removeControl(drawControl);
      map.removeLayer(drawnItems);
    };
  }, [drawMode, map, onPolygonDrawn]);

  return (
    <>
      {(geofences || []).map((fence) => {
        const ring = fence.geometry?.coordinates?.[0];
        if (!Array.isArray(ring) || ring.length < 3) return null;
        // GeoJSON is [lng, lat], Leaflet Polygon expects [lat, lng]
        const positions = ring.map(([lng, lat]) => [lat, lng]);
        const isBreached = breachedGeofenceIds.has(fence._id);
        const color = isBreached ? '#ef4444' : fence.color || '#2563eb';

        return (
          <Polygon
            key={fence._id}
            positions={positions}
            pathOptions={{
              color,
              weight: isBreached ? 3 : 2,
              dashArray: isBreached ? '6 4' : undefined,
              fillColor: color,
              fillOpacity: isBreached ? 0.22 : 0.12,
            }}
          >
            <Tooltip sticky>
              <span className="font-semibold">{fence.name}</span>
              {isBreached ? ' (BREACH ACTIVE)' : ''}
            </Tooltip>
            <Popup>
              <div className="min-w-[180px] text-slate-900">
                <div className="font-semibold text-sm">{fence.name}</div>
                {fence.description && (
                  <p className="text-xs text-slate-600 mt-1">{fence.description}</p>
                )}
                {fence.guiderId?.name && (
                  <div className="text-xs text-slate-600 mt-1">
                    Created By: <span className="font-semibold">{fence.guiderId.name}</span>
                  </div>
                )}
                <div className="text-xs text-slate-500 mt-1">
                  Assigned Agents:{' '}
                  {fence.assignedAgentIds?.length
                    ? fence.assignedAgentIds
                        .filter(Boolean)
                        .map((a) => (typeof a === 'object' ? a.name || a.email || a._id || '' : String(a)))
                        .filter(Boolean)
                        .join(', ') || 'All Team Agents'
                    : 'All Team Agents'}
                </div>
                {(isAdmin ||
                  String(fence.guiderId?._id || fence.guiderId || '') ===
                    String(currentUserId || '')) && (
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm(`Delete territory "${fence.name}"?`)) {
                        onDeleteGeofence(fence._id);
                      }
                    }}
                    className="mt-2 w-full rounded bg-red-600 px-2 py-1 text-xs font-medium text-white hover:bg-red-700"
                  >
                    Delete Territory
                  </button>
                )}
              </div>
            </Popup>
          </Polygon>
        );
      })}
    </>
  );
}
