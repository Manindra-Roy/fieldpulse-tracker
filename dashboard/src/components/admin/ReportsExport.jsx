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
    <div className="h-full overflow-y-auto bg-[#F6F8F6] p-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-extrabold tracking-tight text-slate-900">
              Attendance, Mileage & Visit Reports
            </h2>
            <p className="mt-0.5 text-xs font-medium text-slate-500">
              All dates locked to Asia/Kolkata (IST). Exports cover the full selected date range;
              preview table shows {startDate}.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && (
              <select
                value={guiderId}
                onChange={(e) => setGuiderId(e.target.value)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 shadow-sm shadow-slate-900/[0.02] focus:border-[#16A34A] focus:outline-none"
              >
                <option value="">All Teams &amp; Guiders</option>
                {guiders.map((g) => (
                  <option key={g.id} value={g.id}>
                    Team: {g.name}
                  </option>
                ))}
              </select>
            )}
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                const next = e.target.value || today;
                setStartDate(next);
                if (next > endDate) setEndDate(next);
              }}
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 shadow-sm shadow-slate-900/[0.02] focus:border-[#16A34A] focus:outline-none"
            />
            <span className="text-xs font-medium text-slate-400">to</span>
            <input
              type="date"
              value={endDate}
              min={startDate}
              onChange={(e) => setEndDate(e.target.value || startDate)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 shadow-sm shadow-slate-900/[0.02] focus:border-[#16A34A] focus:outline-none"
            />

            <button
              type="button"
              onClick={() => handleExport('xlsx')}
              disabled={Boolean(exporting)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#16A34A] px-3.5 py-2 text-xs font-bold text-white shadow-sm shadow-emerald-600/20 transition hover:bg-[#15803D] disabled:opacity-60"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              {exporting === 'xlsx' ? 'Generating...' : 'Export Excel'}
            </button>

            <button
              type="button"
              onClick={() => handleExport('csv')}
              disabled={Boolean(exporting)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 shadow-sm shadow-slate-900/[0.02] transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-60"
            >
              <Download className="h-3.5 w-3.5" />
              {exporting === 'csv' ? 'Generating...' : 'Export CSV'}
            </button>
          </div>
        </div>

        {/* Executive KPI Summary Strip (Preview Date) */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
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
              className="rounded-2xl border border-slate-200/90 bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
            >
              <div className="text-[11px] font-semibold text-slate-500">{kpi.label}</div>
              <div className={`mt-1 tabular-nums text-2xl font-extrabold ${kpi.accent}`}>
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
          <div className="flex items-center justify-between border-b border-slate-200/80 bg-[#FAFBF9] px-4 py-3">
            <span className="text-xs font-bold text-slate-800">
              Daily Attendance Preview — {startDate} (IST)
            </span>
            <button
              type="button"
              onClick={() => loadPreview(startDate)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
            >
              <RefreshCw className="h-3 w-3" /> Refresh
            </button>
          </div>

          <div className="overflow-x-auto">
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
