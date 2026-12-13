import React from 'react';
import { Circle, Marker, Popup, Polyline } from 'react-leaflet';
import L from 'leaflet';
import { formatDistance } from '../../utils/geo';

const targetIcon = L.divIcon({
  className: 'jgm-agent-marker',
  html: `
    <div style="width:28px;height:28px;border-radius:9999px;background:#f59e0b;border:3px solid #fff;box-shadow:0 2px 10px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;color:#0f172a;font-weight:800;font-size:14px;">
      +
    </div>
  `,
  iconSize: [28, 28],
  iconAnchor: [14, 14],
});

export function ProximityMapOverlay({ targetPoint, nearestAgents }) {
  if (!targetPoint) return null;

  return (
    <>
      <Circle
        center={[targetPoint.lat, targetPoint.lng]}
        radius={1000}
        pathOptions={{ color: '#f59e0b', weight: 1.5, dashArray: '4 4', fillOpacity: 0.06 }}
      />
      <Marker position={[targetPoint.lat, targetPoint.lng]} icon={targetIcon}>
        <Popup>
          <div className="text-xs text-slate-900">
            <div className="font-semibold">Proximity Target Point</div>
            <div className="font-mono mt-0.5">
              {targetPoint.lat.toFixed(5)}, {targetPoint.lng.toFixed(5)}
            </div>
          </div>
        </Popup>
      </Marker>
      {(nearestAgents || []).map((ag) => (
        <Polyline
          key={`prox-line-${ag.agentId}`}
          positions={[
            [targetPoint.lat, targetPoint.lng],
            [ag.lat, ag.lng],
          ]}
          pathOptions={{ color: '#f59e0b', weight: 2, dashArray: '5 6', opacity: 0.8 }}
        />
      ))}
    </>
  );
}

export default function ProximityFinderCard({
  targetPoint,
  nearestAgents,
  voiceHudVisible = false,
  onClear,
  onDispatchToAgent,
}) {
  if (!targetPoint) return null;

  return (
    <div
      className={`absolute left-3 right-3 z-[920] max-h-[46dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-white/95 p-3.5 shadow-xl shadow-slate-900/10 backdrop-blur sm:bottom-4 sm:left-auto sm:right-4 sm:max-h-[55dvh] sm:w-80 ${
        voiceHudVisible ? 'bottom-32' : 'bottom-16'
      }`}
    >
      <div className="flex items-center justify-between">
        <div>
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-emerald-700">
            3 Nearest Field Agents
          </h4>
          <p className="font-mono text-[11px] text-slate-500">
            {targetPoint.lat.toFixed(5)}, {targetPoint.lng.toFixed(5)}
          </p>
        </div>
        <button
          type="button"
          onClick={onClear}
          className="rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
        >
          Clear
        </button>
      </div>

      {nearestAgents.length === 0 ? (
        <p className="mt-3 text-xs text-slate-500">
          No agents with live GPS coordinates available yet.
        </p>
      ) : (
        <div className="mt-3 space-y-2">
          {nearestAgents
            .filter((ag) => !ag.role || ag.role === 'agent')
            .map((ag, index) => (
            <div
              key={ag.agentId}
              className="flex items-center justify-between rounded-xl border border-slate-200/80 bg-[#F6F8F6] px-2.5 py-2"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-[11px] font-bold text-emerald-800">
                    #{index + 1}
                  </span>
                  <span className="truncate text-xs font-bold text-slate-900">{ag.name}</span>
                  {ag.role === 'guider' && (
                    <span className="shrink-0 rounded-md border border-orange-200 bg-orange-50 px-1.5 py-0.5 text-[9px] font-bold uppercase text-[#C2571A]">
                      Guider
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-[11px] font-medium text-slate-500">
                  {formatDistance(ag.distanceMeters)} away • {ag.speedKmh || 0} km/h
                  {ag.battery !== null && ag.battery !== undefined ? ` • ${ag.battery}%` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onDispatchToAgent(ag.agentId, targetPoint)}
                className="ml-2 shrink-0 rounded-lg bg-[#16A34A] px-2.5 py-1.5 text-[11px] font-bold text-white shadow-sm transition hover:bg-[#15803D]"
              >
                Dispatch
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
