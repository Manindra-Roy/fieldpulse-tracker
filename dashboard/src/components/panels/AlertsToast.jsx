import React from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { formatTimeIST } from '../../utils/formatters';

export default function AlertsToast({ alerts, chatOpen = false, onDismiss, onDismissAll, onLocate }) {
  if (!alerts || alerts.length === 0) return null;

  return (
    <div
      className={`pointer-events-none absolute top-3 z-[1050] flex left-3 right-3 flex-col gap-2 transition-all sm:left-auto sm:w-80 ${
        chatOpen ? 'sm:right-[400px]' : 'sm:right-4'
      }`}
    >
      {alerts.length > 1 && onDismissAll && (
        <div className="pointer-events-auto flex justify-end">
          <button
            type="button"
            onClick={onDismissAll}
            className="rounded-full border border-slate-200 bg-white/95 px-2.5 py-0.5 text-[10px] font-semibold text-slate-600 shadow-sm transition hover:bg-slate-50 hover:text-slate-900"
          >
            Dismiss all ({alerts.length})
          </button>
        </div>
      )}
      {alerts.slice(0, 4).map((alert) => {
        const isBreach = alert.type === 'geofence_breach';
        return (
          <div
            key={alert.id}
            className={`pointer-events-auto rounded-2xl border bg-white/95 p-3 shadow-xl shadow-slate-900/10 backdrop-blur ${
              isBreach ? 'border-red-200 text-slate-900' : 'border-emerald-200 text-slate-900'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <div
                  className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${
                    isBreach ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-[#16A34A]'
                  }`}
                >
                  {isBreach ? (
                    <AlertTriangle className="h-4 w-4" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                </div>
                <div>
                  <div
                    className={`text-xs font-bold ${
                      isBreach ? 'text-red-700' : 'text-emerald-800'
                    }`}
                  >
                    {isBreach ? 'Territory Breach Alert' : 'Agent Returned to Territory'}
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-600">
                    <strong className="font-semibold text-slate-900">{alert.agentName}</strong>{' '}
                    {isBreach ? 'exited' : 're-entered'} <em>{alert.geofenceName}</em>
                  </p>
                  <div className="mt-1 flex items-center gap-2 text-[10px] font-medium text-slate-400">
                    <span>{formatTimeIST(alert.timestamp)}</span>
                    {Number.isFinite(alert.lat) && Number.isFinite(alert.lng) && (
                      <button
                        type="button"
                        onClick={() => onLocate({ lat: alert.lat, lng: alert.lng, zoom: 15 })}
                        className="font-bold text-[#16A34A] underline hover:text-[#15803D]"
                      >
                        Locate
                      </button>
                    )}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onDismiss(alert.id)}
                className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
