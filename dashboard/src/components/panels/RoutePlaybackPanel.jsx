import React, { useEffect, useState } from 'react';
import { Pause, Play, RotateCcw, X, Calendar, Route } from 'lucide-react';
import { formatTimeIST, getTodayIST } from '../../utils/formatters';

export default function RoutePlaybackPanel({
  agents,
  selectedAgentId,
  date,
  playbackData,
  loading,
  error = '',
  currentIndex,
  onChangeAgent,
  onChangeDate,
  onChangeIndex,
  onClose,
}) {
  const [playing, setPlaying] = useState(false);
  const [speedMultiplier, setSpeedMultiplier] = useState(2);

  const points = (playbackData?.points || []).filter(
    (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng)
  );
  const activePoint = points[currentIndex] || null;

  useEffect(() => {
    setPlaying(false);
  }, [playbackData]);

  useEffect(() => {
    if (playing && points.length > 0 && currentIndex >= points.length - 1) {
      setPlaying(false);
    }
  }, [playing, currentIndex, points.length]);

  useEffect(() => {
    if (!playing || points.length === 0) return undefined;
    const intervalMs = Math.max(80, Math.round(700 / speedMultiplier));
    const timer = setInterval(() => {
      onChangeIndex((prev) => (prev >= points.length - 1 ? prev : prev + 1));
    }, intervalMs);

    return () => clearInterval(timer);
  }, [playing, speedMultiplier, points.length, onChangeIndex]);

  const summary = playbackData?.summary;

  return (
    <div className="absolute bottom-2.5 left-2.5 right-2.5 z-[950] mx-auto max-h-[58dvh] max-w-4xl overflow-y-auto rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-2xl shadow-slate-900/12 backdrop-blur-md sm:bottom-4 sm:left-4 sm:right-4 sm:p-4">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-[#16A34A] sm:h-9 sm:w-9">
              <Route className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3 className="truncate text-xs font-bold text-slate-900 sm:text-sm">
                Daily Route Playback (IST)
              </h3>
              <p className={`truncate text-[11px] font-medium ${error ? 'text-red-600' : 'text-slate-500'}`}>
                {error
                  ? error
                  : loading
                    ? 'Loading GPS trail...'
                    : points.length > 0
                      ? `${points.length} GPS points${playbackData?.pins?.length ? ` · ${playbackData.pins.length} pins` : ''}`
                      : selectedAgentId
                        ? `No GPS breadcrumbs recorded for ${date}`
                        : 'Select a member and date to replay trail'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-xl border border-slate-200 bg-white p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 sm:hidden"
            title="Exit Playback"
            aria-label="Exit Playback"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 sm:flex sm:flex-wrap sm:items-center">
          <select
            value={selectedAgentId || ''}
            onChange={(e) => onChangeAgent(e.target.value)}
            className="min-w-0 w-full rounded-xl border border-slate-200 bg-[#F6F8F6] px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none sm:w-auto"
          >
            <option value="">Select member...</option>
            {agents.map((ag) => (
              <option key={ag.agentId} value={ag.agentId}>
                {ag.name}
                {ag.role === 'guider' ? ' [Guider]' : ''}
              </option>
            ))}
          </select>

          <div className="relative flex min-w-0 items-center">
            <Calendar className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="date"
              value={date}
              onChange={(e) => onChangeDate(e.target.value || getTodayIST())}
              className="min-w-0 w-full rounded-xl border border-slate-200 bg-[#F6F8F6] py-1.5 pl-8 pr-2.5 text-xs font-medium text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none sm:w-auto"
            />
          </div>

          <button
            type="button"
            onClick={onClose}
            className="hidden rounded-xl border border-slate-200 bg-white p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 sm:inline-flex"
            title="Exit Playback"
            aria-label="Exit Playback"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {summary && (
        <div className="mt-2.5 grid grid-cols-2 gap-1.5 text-xs sm:mt-3 sm:grid-cols-4 sm:gap-2">
          <div className="rounded-xl border border-slate-200/80 bg-[#F6F8F6] px-2.5 py-1.5 sm:px-3">
            <div className="text-[10px] font-semibold text-slate-500">Punch-In / Out</div>
            <div className="truncate font-bold text-slate-900">
              {formatTimeIST(summary.punchIn?.time)} – {formatTimeIST(summary.punchOut?.time)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-[#F6F8F6] px-2.5 py-1.5 sm:px-3">
            <div className="text-[10px] font-semibold text-slate-500">Live Haversine</div>
            <div className="font-bold text-slate-900">
              {((summary.liveDistanceMeters || 0) / 1000).toFixed(2)} km
            </div>
          </div>
          <div className="rounded-xl border border-emerald-200/80 bg-[#F3FAF2] px-2.5 py-1.5 sm:px-3">
            <div className="text-[10px] font-semibold text-emerald-700">Road-Snapped (OSRM)</div>
            <div className="truncate font-bold text-emerald-800">
              {summary.roadSnappedKm !== null && summary.roadSnappedKm !== undefined
                ? `${summary.roadSnappedKm} km (${summary.mileageSource})`
                : 'Active Shift'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-[#F6F8F6] px-2.5 py-1.5 sm:px-3">
            <div className="text-[10px] font-semibold text-slate-500">Visits Completed</div>
            <div className="font-bold text-slate-900">{summary.visitsCompleted || 0}</div>
          </div>
        </div>
      )}

      {points.length > 0 && (
        <div className="mt-2.5 flex flex-col gap-2 sm:mt-3">
          <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap sm:gap-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={points.length < 2}
                onClick={() => {
                  if (currentIndex >= points.length - 1) onChangeIndex(0);
                  setPlaying((p) => !p);
                }}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#16A34A] text-white shadow-sm shadow-emerald-600/20 transition hover:bg-[#15803D] disabled:opacity-40"
                aria-label={playing ? 'Pause playback' : 'Play route'}
              >
                {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              </button>

              <button
                type="button"
                disabled={points.length < 2}
                onClick={() => {
                  setPlaying(false);
                  onChangeIndex(0);
                }}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40"
                title="Restart"
                aria-label="Restart playback"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>

            <input
              type="range"
              min={0}
              max={Math.max(1, points.length - 1)}
              disabled={points.length < 2}
              value={currentIndex}
              onChange={(e) => {
                setPlaying(false);
                onChangeIndex(Number(e.target.value));
              }}
              className="min-w-[140px] flex-1 accent-[#16A34A]"
            />

            <div className="flex w-full items-center justify-end gap-1 sm:w-auto">
              {[1, 2, 5, 10].map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => setSpeedMultiplier(spd)}
                  className={`flex-1 rounded-lg px-2 py-1 text-[11px] font-bold transition sm:flex-none ${
                    speedMultiplier === spd
                      ? 'bg-[#16A34A] text-white shadow-sm'
                      : 'border border-slate-200 bg-[#F6F8F6] text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {spd}x
                </button>
              ))}
            </div>
          </div>

          {activePoint && (
            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-medium text-slate-500">
              <span>
                Frame {currentIndex + 1}/{points.length} •{' '}
                <strong className="font-bold text-[#16A34A]">
                  {formatTimeIST(activePoint.recordedAt)}
                </strong>
              </span>
              <span>
                Speed: <strong className="font-bold text-slate-900">{activePoint.speed ?? 0} km/h</strong> •
                Battery:{' '}
                <strong className="font-bold text-slate-900">
                  {activePoint.battery !== null && activePoint.battery !== undefined
                    ? `${activePoint.battery}%`
                    : '—'}
                </strong>{' '}
                • GPS ±
                {activePoint.accuracy !== null && activePoint.accuracy !== undefined
                  ? Math.round(activePoint.accuracy)
                  : '—'}
                m
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
