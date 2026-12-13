import React, { useEffect, useMemo, useState } from 'react';
import {
  Battery,
  Eye,
  Gauge,
  MapPin,
  MessageSquare,
  Navigation,
  Route,
  Search,
  AlertTriangle,
  CheckCircle2,
  Users,
  X,
} from 'lucide-react';
import { formatRelativeTime, getInitials } from '../../utils/formatters';

function extractId(ref) {
  if (!ref) return null;
  if (typeof ref === 'object') return ref._id || ref.id || null;
  return String(ref);
}

export default function AgentCards({
  agents,
  pins = [],
  geofences = [],
  guiderNameById,
  isAdmin = false,
  selectedAgentId,
  selectedGuiderId,
  unreadByAgent,
  onSelectAgent,
  onInspectGuiderTeam,
  onOpenChat,
  onOpenPlayback,
  onCloseMobile,
}) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [roleFilter, setRoleFilter] = useState('all');

  const scopedAgents = useMemo(() => {
    if (!selectedGuiderId) return agents || [];
    return (agents || []).filter(
      (ag) => ag.agentId === selectedGuiderId || ag.guiderId === selectedGuiderId
    );
  }, [agents, selectedGuiderId]);

  const roleCounts = useMemo(() => {
    const c = { all: scopedAgents.length, guider: 0, agent: 0 };
    for (const a of scopedAgents) {
      if (a.role === 'guider') c.guider += 1;
      else c.agent += 1;
    }
    return c;
  }, [scopedAgents]);

  useEffect(() => {
    if (roleFilter === 'guider' && roleCounts.guider === 0) {
      setRoleFilter('all');
    }
  }, [roleFilter, roleCounts.guider]);

  const { teamStatsByGuider, activePinsByAgent } = useMemo(() => {
    const gStats = new Map();
    const aPins = new Map();

    for (const a of agents || []) {
      if (a.role === 'guider') {
        gStats.set(a.agentId, { teamTotal: 0, teamOnShift: 0, activePins: 0, completedPins: 0, zones: 0 });
      }
    }
    for (const a of agents || []) {
      if (a.role !== 'guider' && a.guiderId && gStats.has(a.guiderId)) {
        const s = gStats.get(a.guiderId);
        s.teamTotal += 1;
        if (a.punchedIn) s.teamOnShift += 1;
      }
    }
    for (const p of pins || []) {
      const pGuiderId = extractId(p.guiderId);
      const pAgentId = extractId(p.agentId);
      if (p.status === 'assigned' || p.status === 'arrived') {
        if (pAgentId) aPins.set(pAgentId, (aPins.get(pAgentId) || 0) + 1);
        if (pGuiderId && gStats.has(pGuiderId)) gStats.get(pGuiderId).activePins += 1;
      } else if (p.status === 'completed') {
        if (pGuiderId && gStats.has(pGuiderId)) gStats.get(pGuiderId).completedPins += 1;
      }
    }
    for (const f of geofences || []) {
      const fGuiderId = extractId(f.guiderId);
      if (fGuiderId && gStats.has(fGuiderId)) {
        gStats.get(fGuiderId).zones += 1;
      }
    }
    return { teamStatsByGuider: gStats, activePinsByAgent: aPins };
  }, [agents, pins, geofences]);

  const roleFiltered = useMemo(() => {
    return scopedAgents.filter((ag) => {
      if (roleFilter === 'guider') return ag.role === 'guider';
      if (roleFilter === 'agent') return ag.role !== 'guider';
      return true;
    });
  }, [scopedAgents, roleFilter]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return roleFiltered.filter((ag) => {
      if (
        q &&
        !(ag.name || '').toLowerCase().includes(q) &&
        !(ag.employeeCode || '').toLowerCase().includes(q) &&
        !(ag.role || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      if (statusFilter === 'active') return ag.status === 'active' || ag.status === 'online';
      if (statusFilter === 'idle') return ag.status === 'idle';
      if (statusFilter === 'offline') return ag.status === 'offline' || ag.status === 'punched_out';
      if (statusFilter === 'breached') return (ag.breachedGeofenceIds || []).length > 0;
      return true;
    });
  }, [roleFiltered, search, statusFilter]);

  const counts = useMemo(() => {
    const c = { all: roleFiltered.length, active: 0, idle: 0, offline: 0, breached: 0 };
    for (const a of roleFiltered) {
      if (a.status === 'active' || a.status === 'online') c.active += 1;
      else if (a.status === 'idle') c.idle += 1;
      else c.offline += 1;
      if ((a.breachedGeofenceIds || []).length > 0) c.breached += 1;
    }
    return c;
  }, [roleFiltered]);

  useEffect(() => {
    if (statusFilter === 'breached' && counts.breached === 0) {
      setStatusFilter('all');
    }
  }, [statusFilter, counts.breached]);

  return (
    <div className="flex h-full w-full flex-col border-r border-slate-200/90 bg-white">
      {onCloseMobile && (
        <div className="flex items-center justify-between border-b border-slate-200/80 bg-white px-3.5 py-2.5 md:hidden">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#16A34A]" />
            <span className="text-xs font-extrabold tracking-tight text-slate-900">
              Team Roster ({scopedAgents.length})
            </span>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
            aria-label="Close Team Roster"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      <div className="border-b border-slate-200/80 bg-[#FAFBF9] p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search representative or code..."
            className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-8 pr-3 text-xs text-slate-900 placeholder-slate-400 shadow-sm shadow-slate-900/[0.02] focus:border-[#16A34A] focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
          />
        </div>

        {roleCounts.guider > 0 && (
          <div className="mt-2 grid grid-cols-3 gap-1 rounded-xl border border-slate-200/80 bg-[#F2F5F2] p-1">
            {[
              { key: 'all', label: `All ${roleCounts.all}` },
              { key: 'guider', label: `Guiders ${roleCounts.guider}` },
              { key: 'agent', label: `Agents ${roleCounts.agent}` },
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setRoleFilter(tab.key)}
                className={`tabular-nums rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                  roleFilter === tab.key
                    ? tab.key === 'guider'
                      ? 'bg-[#C2571A] text-white shadow-sm'
                      : 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/80'
                    : 'text-slate-500 hover:bg-white/60 hover:text-slate-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        {/* Compact Team Activity Health Strip */}
        {counts.all > 0 && (
          <div className="mt-2.5 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80">
            {counts.active > 0 && (
              <div
                style={{ width: `${(counts.active / counts.all) * 100}%` }}
                className="bg-[#16A34A] transition-all duration-300"
                title={`Moving: ${counts.active}`}
              />
            )}
            {counts.idle > 0 && (
              <div
                style={{ width: `${(counts.idle / counts.all) * 100}%` }}
                className="bg-amber-400 transition-all duration-300"
                title={`Idle: ${counts.idle}`}
              />
            )}
            {counts.offline > 0 && (
              <div
                style={{ width: `${(counts.offline / counts.all) * 100}%` }}
                className="bg-slate-300 transition-all duration-300"
                title={`Offline / Punched Out: ${counts.offline}`}
              />
            )}
          </div>
        )}

        <div className="mt-2.5 flex flex-wrap gap-1">
          {[
            { key: 'all', label: `All ${counts.all}` },
            { key: 'active', label: `Moving ${counts.active}` },
            { key: 'idle', label: `Idle ${counts.idle}` },
            { key: 'offline', label: `Off ${counts.offline}` },
            ...(counts.breached > 0 ? [{ key: 'breached', label: `Alert ${counts.breached}` }] : []),
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setStatusFilter(tab.key)}
              className={`tabular-nums rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                statusFilter === tab.key
                  ? tab.key === 'breached'
                    ? 'bg-red-500 text-white shadow-sm'
                    : 'bg-[#16A34A] text-white shadow-sm shadow-emerald-600/20'
                  : 'border border-slate-200/80 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto bg-[#F6F8F6] p-2.5 pb-20 md:pb-2.5">
        {filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
            No matching field representatives.
          </div>
        ) : (
          filtered.map((ag) => {
            const isGuider = ag.role === 'guider';
            const isInspectingThisTeam = isGuider && selectedGuiderId === ag.agentId;
            const gStats = isGuider ? teamStatsByGuider.get(ag.agentId) : null;
            const agentActivePins = !isGuider ? activePinsByAgent.get(ag.agentId) || 0 : 0;
            const reportingGuiderName =
              !isGuider && ag.guiderId ? guiderNameById?.get(ag.guiderId) : null;
            const isBreached = (ag.breachedGeofenceIds || []).length > 0;
            const isSelected = selectedAgentId === ag.agentId;
            const unread = unreadByAgent[ag.agentId] || 0;
            const batteryColor =
              ag.battery === null || ag.battery === undefined
                ? 'text-slate-400'
                : ag.battery <= 20
                  ? 'text-red-600'
                  : ag.battery <= 50
                    ? 'text-amber-600'
                    : 'text-[#16A34A]';

            return (
              <div
                key={ag.agentId}
                onClick={() => onSelectAgent(ag)}
                className={`cursor-pointer rounded-2xl border p-3 transition ${
                  isBreached
                    ? 'border-red-300 bg-red-50/70 shadow-sm'
                    : isInspectingThisTeam
                      ? 'border-orange-300 bg-orange-50/60 shadow-sm ring-1 ring-orange-200'
                      : isSelected
                        ? 'border-[#16A34A] bg-[#F3FAF2] shadow-sm ring-1 ring-emerald-500/20'
                        : 'border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-emerald-300 hover:shadow-sm'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div
                      className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border text-[11px] font-bold ${
                        isGuider
                          ? 'border-orange-200 bg-orange-50 text-[#C2571A]'
                          : 'border-emerald-200/80 bg-emerald-50/70 text-emerald-800'
                      }`}
                    >
                      <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-[10px]">
                        {ag.avatarUrl ? (
                          <img
                            src={ag.avatarUrl}
                            alt={ag.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          getInitials(ag.name)
                        )}
                      </div>
                      <span
                        className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white ${
                          isBreached
                            ? 'bg-red-500 animate-pulse'
                            : ag.status === 'active' || ag.status === 'online'
                              ? 'bg-[#16A34A]'
                              : ag.status === 'idle'
                                ? 'bg-amber-400'
                                : 'bg-slate-400'
                        }`}
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-bold text-slate-900">{ag.name}</span>
                        {ag.role === 'guider' && (
                          <span className="shrink-0 rounded-md border border-orange-200 bg-orange-50 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-[#C2571A]">
                            Guider
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[10px] font-medium text-slate-500">
                        {ag.employeeCode || ag.phone || (isGuider ? 'Team Guider' : 'Field Agent')} •{' '}
                        {formatRelativeTime(ag.lastSeen)}
                      </div>
                      {isAdmin && reportingGuiderName && (
                        <div className="mt-0.5 flex items-center gap-1.5 text-[10px] font-medium text-[#C2571A]">
                          <span className="truncate">Guider: {reportingGuiderName}</span>
                          {agentActivePins > 0 && (
                            <span className="shrink-0 rounded-md bg-blue-50 px-1.5 py-0.5 text-[9px] font-bold text-blue-700 ring-1 ring-blue-200/80">
                              {agentActivePins} pin{agentActivePins === 1 ? '' : 's'}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                      ag.status === 'active' || ag.status === 'online'
                        ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80'
                        : ag.status === 'idle'
                          ? 'bg-amber-50 text-amber-700 ring-1 ring-amber-200/80'
                          : ag.status === 'punched_out'
                            ? 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200/80'
                            : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {(ag.status || 'offline').replace('_', ' ')}
                  </span>
                </div>

                {isBreached && (
                  <div className="mt-2 flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-100/80 px-2.5 py-1 text-[10px] font-semibold text-red-700">
                    <AlertTriangle className="h-3 w-3 shrink-0" />
                    Geofence territory breach active
                  </div>
                )}

                {isGuider && gStats ? (
                  <div className="mt-2.5 grid grid-cols-3 gap-1.5 text-[10.5px] font-medium sm:text-[11px]">
                    <div className="flex min-w-0 items-center gap-1 rounded-lg bg-[#F6F8F6] px-1.5 py-1 text-slate-700 sm:px-2">
                      <Users className="h-3 w-3 shrink-0 text-[#C2571A]" />
                      <span className="truncate">
                        {gStats.teamOnShift}/{gStats.teamTotal}
                      </span>
                    </div>
                    <div className="flex min-w-0 items-center gap-1 rounded-lg bg-blue-50/70 px-1.5 py-1 text-blue-700 sm:px-2">
                      <MapPin className="h-3 w-3 shrink-0 text-blue-600" />
                      <span className="truncate">{gStats.activePins} act</span>
                    </div>
                    <div className="flex min-w-0 items-center gap-1 rounded-lg bg-emerald-50/70 px-1.5 py-1 text-emerald-700 sm:px-2">
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-[#16A34A]" />
                      <span className="truncate">{gStats.completedPins} done</span>
                    </div>
                  </div>
                ) : (
                  <div className="mt-2.5 grid grid-cols-3 gap-1.5 text-[10.5px] font-medium sm:text-[11px]">
                    <div className="flex min-w-0 items-center gap-1 rounded-lg bg-[#F6F8F6] px-1.5 py-1 text-slate-700 sm:px-2">
                      <Gauge className="h-3 w-3 shrink-0 text-sky-600" />
                      <span className="truncate">{ag.speedKmh || 0} km/h</span>
                    </div>
                    <div className={`flex min-w-0 items-center gap-1 rounded-lg bg-[#F6F8F6] px-1.5 py-1 sm:px-2 ${batteryColor}`}>
                      <Battery className="h-3 w-3 shrink-0" />
                      <span className="truncate">
                        {ag.battery !== null && ag.battery !== undefined ? `${ag.battery}%` : '—'}
                      </span>
                    </div>
                    <div className="flex min-w-0 items-center gap-1 rounded-lg bg-[#F6F8F6] px-1.5 py-1 text-slate-700 sm:px-2">
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-[#16A34A]" />
                      <span className="truncate">{ag.visitsCompleted || 0} vis</span>
                    </div>
                  </div>
                )}

                <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500">
                  {isGuider && isAdmin && onInspectGuiderTeam ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onInspectGuiderTeam(isInspectingThisTeam ? null : ag.agentId);
                      }}
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[10px] font-bold transition ${
                        isInspectingThisTeam
                          ? 'bg-[#C2571A] text-white shadow-sm'
                          : 'bg-orange-50 text-[#C2571A] ring-1 ring-orange-200 hover:bg-orange-100'
                      }`}
                      title="Inspect this guider's team & pin assignments on the map"
                    >
                      <Eye className="h-3 w-3" />
                      {isInspectingThisTeam ? 'Viewing Team' : 'Track Team'}
                    </button>
                  ) : (
                    <span>
                      Distance:{' '}
                      <strong className="font-bold text-slate-900">
                        {ag.roadSnappedKm ?? ag.liveDistanceKm ?? 0} km
                      </strong>
                    </span>
                  )}
                  <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      disabled={!Number.isFinite(ag.lat) || !Number.isFinite(ag.lng)}
                      title={
                        Number.isFinite(ag.lat) && Number.isFinite(ag.lng)
                          ? 'Locate on Map'
                          : 'No GPS fix yet'
                      }
                      onClick={() => onSelectAgent(ag)}
                      className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <Navigation className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      title="Route Playback"
                      onClick={() => onOpenPlayback(ag)}
                      className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
                    >
                      <Route className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      title={isGuider ? `Chat & Radio with Guider ${ag.name}` : `Chat with ${ag.name}`}
                      onClick={() => onOpenChat(ag)}
                      className="relative rounded-lg border border-emerald-200 bg-emerald-50 p-1.5 text-emerald-700 transition hover:bg-[#16A34A] hover:text-white"
                    >
                      <MessageSquare className="h-3 w-3" />
                      {unread > 0 && (
                        <span className="absolute -right-1 -top-1 flex h-3.5 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-bold text-white ring-1 ring-white">
                          {unread > 9 ? '9+' : unread}
                        </span>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
