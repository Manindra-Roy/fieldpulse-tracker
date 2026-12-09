import React, { useEffect, useRef, useState } from 'react';
import { Download, FileSpreadsheet, RefreshCw } from 'lucide-react';
import { apiRequest, downloadReport } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { formatTimeIST, getTodayIST } from '../../utils/formatters';

export default function ReportsExport() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const today = getTodayIST();
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [guiderId, setGuiderId] = useState('');
  const [guiders, setGuiders] = useState([]);
  const [summaries, setSummaries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState('');
  const [error, setError] = useState('');
  const reqIdRef = useRef(0);

  useEffect(() => {
    if (!isAdmin) return undefined;
    let cancelled = false;
    apiRequest('/api/users?role=guider')
      .then((data) => {
        if (!cancelled) setGuiders(data.users || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  async function loadPreview(dateStr, filterGuiderId = guiderId) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return;
    const reqId = ++reqIdRef.current;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ date: dateStr });
      if (isAdmin && filterGuiderId) params.set('guiderId', filterGuiderId);
      const data = await apiRequest(`/api/attendance/summaries?${params.toString()}`);
      if (reqId === reqIdRef.current) {
        setSummaries(data.summaries || []);
      }
    } catch (err) {
      if (reqId === reqIdRef.current) {
        setError(err.message);
      }
    } finally {
      if (reqId === reqIdRef.current) {
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    loadPreview(startDate, guiderId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startDate, guiderId]);

  async function handleExport(format) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      setError('Select valid start and end dates before exporting.');
      return;
    }
    setExporting(format);
    setError('');
    try {
      await downloadReport({
        format,
        startDate,
        endDate,
        guiderId: isAdmin && guiderId ? guiderId : undefined,
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setExporting('');
    }
  }

  const totalKm = summaries
    .reduce(
      (sum, s) =>
        sum +
        (s.roadSnappedKm !== null && s.roadSnappedKm !== undefined
          ? Number(s.roadSnappedKm) || 0
          : (s.liveDistanceMeters || 0) / 1000),
      0
    )
    .toFixed(1);
  const totalVisits = summaries.reduce((sum, s) => sum + (s.visitsCompleted || 0), 0);
  const totalBreaches = summaries.reduce((sum, s) => sum + (s.geofenceBreaches || 0), 0);

  return (
    <div className="h-full overflow-y-auto bg-[#F6F8F6] p-3.5 pb-20 sm:p-6">
      <div className="mx-auto max-w-6xl space-y-4 sm:space-y-6">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between lg:gap-4">
          <div>
            <h2 className="text-base font-extrabold tracking-tight text-slate-900 sm:text-lg">
              Attendance, Mileage & Visit Reports
            </h2>
            <p className="mt-0.5 text-xs font-medium text-slate-500">
              All dates locked to Asia/Kolkata (IST). Exports cover the full selected date range;
              preview shows {startDate}.
            </p>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            {isAdmin && (
              <select
                value={guiderId}
                onChange={(e) => setGuiderId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 shadow-sm shadow-slate-900/[0.02] focus:border-[#16A34A] focus:outline-none sm:w-auto sm:py-1.5"
              >
                <option value="">All Teams &amp; Guiders</option>
                {guiders.map((g) => (
                  <option key={g.id} value={g.id}>
                    Team: {g.name}
                  </option>
                ))}
              </select>
            )}

            <div className="grid grid-cols-1 gap-2 min-[430px]:grid-cols-[1fr_auto_1fr] min-[430px]:items-center min-[430px]:gap-1.5 sm:flex sm:items-center sm:gap-2">
              <label className="flex min-w-0 items-center gap-2 sm:block">
                <span className="w-10 shrink-0 text-[11px] font-semibold text-slate-500 min-[430px]:hidden">
                  From
                </span>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => {
                    const next = e.target.value || today;
                    setStartDate(next);
                    if (next > endDate) setEndDate(next);
                  }}
                  className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-800 shadow-sm shadow-slate-900/[0.02] focus:border-[#16A34A] focus:outline-none min-[430px]:w-full sm:w-auto sm:px-3 sm:py-1.5"
                />
              </label>
              <span className="hidden text-center text-xs font-medium text-slate-400 min-[430px]:inline">
                to
              </span>
              <label className="flex min-w-0 items-center gap-2 sm:block">
                <span className="w-10 shrink-0 text-[11px] font-semibold text-slate-500 min-[430px]:hidden">
                  To
                </span>
                <input
                  type="date"
                  value={endDate}
                  min={startDate}
                  onChange={(e) => setEndDate(e.target.value || startDate)}
                  className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-800 shadow-sm shadow-slate-900/[0.02] focus:border-[#16A34A] focus:outline-none min-[430px]:w-full sm:w-auto sm:px-3 sm:py-1.5"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
              <button
                type="button"
                onClick={() => handleExport('xlsx')}
                disabled={Boolean(exporting)}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#16A34A] px-3.5 py-2 text-xs font-bold text-white shadow-sm shadow-emerald-600/20 transition hover:bg-[#15803D] disabled:opacity-60"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                {exporting === 'xlsx' ? 'Generating...' : 'Export Excel'}
              </button>

              <button
                type="button"
                onClick={() => handleExport('csv')}
                disabled={Boolean(exporting)}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 shadow-sm shadow-slate-900/[0.02] transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-60"
              >
                <Download className="h-3.5 w-3.5" />
                {exporting === 'csv' ? 'Generating...' : 'Export CSV'}
              </button>
            </div>
          </div>
        </div>

        {/* Executive KPI Summary Strip (Preview Date) */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
          {[
            { label: `Total Shifts (${startDate})`, value: summaries.length, accent: 'text-slate-900' },
            { label: 'Billable Distance', value: `${totalKm} km`, accent: 'text-[#16A34A]' },
            { label: 'Completed Visits', value: totalVisits, accent: 'text-[#C2571A]' },
            {
              label: 'Territory Breaches',
              value: totalBreaches,
              accent: totalBreaches > 0 ? 'text-red-600' : 'text-slate-600',
            },
          ].map((kpi) => (
            <div
              key={kpi.label}
              className="rounded-2xl border border-slate-200/90 bg-white px-3.5 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:px-4 sm:py-3.5"
            >
              <div className="truncate text-[11px] font-semibold text-slate-500">{kpi.label}</div>
              <div className={`mt-1 tabular-nums text-xl font-extrabold sm:text-2xl ${kpi.accent}`}>
                {kpi.value}
              </div>
            </div>
          ))}
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
            {error}
          </div>
        )}

        <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 bg-[#FAFBF9] px-3.5 py-3 sm:px-4">
            <span className="truncate text-xs font-bold text-slate-800">
              Daily Attendance — {startDate} (IST)
            </span>
            <button
              type="button"
              onClick={() => loadPreview(startDate)}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
            >
              <RefreshCw className="h-3 w-3" /> Refresh
            </button>
          </div>

          {/* Mobile Card List (< md) */}
          <div className="divide-y divide-slate-100 md:hidden">
            {loading ? (
              <div className="px-4 py-8 text-center text-xs text-slate-500">
                Loading daily summary...
              </div>
            ) : summaries.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-slate-500">
                No attendance records for {startDate}.
              </div>
            ) : (
              summaries.map((s) => (
                <div key={s._id} className="space-y-2.5 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                        <span className="truncate">{s.agentId?.name || 'Agent'}</span>
                        {s.agentId?.role === 'guider' && (
                          <span className="shrink-0 rounded-md border border-orange-200 bg-orange-50 px-1.5 py-0.5 text-[9px] font-bold uppercase text-[#C2571A]">
                            Guider
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] font-medium text-slate-400">
                        {s.agentId?.employeeCode || s.agentId?.phone || '—'}
                      </div>
                    </div>
                    {s.punchOut?.time ? (
                      <span className="shrink-0 rounded-lg border border-slate-200 bg-[#F6F8F6] px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                        {formatTimeIST(s.punchIn?.time)} – {formatTimeIST(s.punchOut.time)}
                      </span>
                    ) : (
                      <span className="shrink-0 rounded-lg bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200/80">
                        On Shift · {formatTimeIST(s.punchIn?.time)}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    <div className="rounded-xl border border-slate-200/70 bg-[#F6F8F6] px-2.5 py-1.5">
                      <div className="text-[10px] font-medium text-slate-500">Live Distance</div>
                      <div className="font-mono font-bold text-slate-800">
                        {((s.liveDistanceMeters || 0) / 1000).toFixed(2)} km
                      </div>
                    </div>
                    <div className="rounded-xl border border-emerald-200/70 bg-[#F3FAF2] px-2.5 py-1.5">
                      <div className="text-[10px] font-medium text-emerald-700">Road-Snapped</div>
                      <div className="truncate font-mono font-bold text-emerald-800">
                        {s.roadSnappedKm !== null && s.roadSnappedKm !== undefined
                          ? `${s.roadSnappedKm} km`
                          : '—'}
                        {s.mileageSource && s.mileageSource !== 'live' ? ` (${s.mileageSource})` : ''}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200/70 bg-[#F6F8F6] px-2.5 py-1.5">
                      <div className="text-[10px] font-medium text-slate-500">Visits</div>
                      <div className="font-bold text-slate-900">{s.visitsCompleted || 0}</div>
                    </div>
                    <div className="rounded-xl border border-slate-200/70 bg-[#F6F8F6] px-2.5 py-1.5">
                      <div className="text-[10px] font-medium text-slate-500">Breaches</div>
                      <div
                        className={`font-bold ${
                          s.geofenceBreaches > 0 ? 'text-red-600' : 'text-slate-500'
                        }`}
                      >
                        {s.geofenceBreaches || 0}
                      </div>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Desktop Table (>= md) */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200/80 bg-[#F6F8F6] text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Agent</th>
                  <th className="px-4 py-3">Punch-In (IST)</th>
                  <th className="px-4 py-3">Punch-Out (IST)</th>
                  <th className="px-4 py-3">Live KM</th>
                  <th className="px-4 py-3">Road-Snapped KM</th>
                  <th className="px-4 py-3">Visits</th>
                  <th className="px-4 py-3">Breaches</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      Loading daily summary...
                    </td>
                  </tr>
                ) : summaries.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      No attendance records for {startDate}.
                    </td>
                  </tr>
                ) : (
                  summaries.map((s) => (
                    <tr key={s._id} className="transition hover:bg-[#F3FAF2]/50">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5 font-bold text-slate-900">
                          <span>{s.agentId?.name || 'Agent'}</span>
                          {s.agentId?.role === 'guider' && (
                            <span className="rounded-md border border-orange-200 bg-orange-50 px-1.5 py-0.5 text-[9px] font-bold uppercase text-[#C2571A]">
                              Guider
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-medium text-slate-400">
                          {s.agentId?.employeeCode || s.agentId?.phone || '—'}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-700">
                        {formatTimeIST(s.punchIn?.time)}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-700">
                        {s.punchOut?.time ? (
                          formatTimeIST(s.punchOut.time)
                        ) : (
                          <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                            On Shift
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono font-medium text-slate-700">
                        {((s.liveDistanceMeters || 0) / 1000).toFixed(2)} km
                      </td>
                      <td className="px-4 py-3 font-mono font-bold text-emerald-700">
                        {s.roadSnappedKm !== null && s.roadSnappedKm !== undefined
                          ? `${s.roadSnappedKm} km`
                          : '—'}
                        {s.mileageSource && s.mileageSource !== 'live' && (
                          <span className="ml-1.5 rounded-md border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-slate-500">
                            {s.mileageSource}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-bold text-slate-900">
                        {s.visitsCompleted || 0}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={
                            s.geofenceBreaches > 0
                              ? 'rounded-md bg-red-50 px-2 py-0.5 font-bold text-red-600'
                              : 'font-medium text-slate-400'
                          }
                        >
                          {s.geofenceBreaches || 0}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
