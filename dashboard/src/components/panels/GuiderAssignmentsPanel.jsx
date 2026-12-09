import React, { useMemo } from 'react';
import {
  ArrowRight,
  Crosshair,
  Eye,
  MapPin,
  MessageSquare,
  Shield,
  Users,
  X,
} from 'lucide-react';
import { formatTimeIST } from '../../utils/formatters';
import { formatDistance, haversineMeters } from '../../utils/geo';

function extractId(ref) {
  if (!ref) return null;
  if (typeof ref === 'object') return ref._id || ref.id || null;
  return String(ref);
}

const STATUS_STYLES = {
  assigned: 'bg-blue-50 text-blue-700 border-blue-200',
  arrived: 'bg-purple-50 text-purple-700 border-purple-200',
  completed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  cancelled: 'bg-slate-100 text-slate-500 border-slate-200',
};

export default function GuiderAssignmentsPanel({
  isOpen,
  agents,
  pins,
  geofences,
  selectedGuiderId,
  unreadByAgent,
  onSelectGuider,
  onOpenChat,
  onFocusPin,
  onClose,
}) {
  const { guiders, agentById, guiderStats } = useMemo(() => {
    const gList = [];
    const byId = new Map();
    for (const member of agents || []) {
      byId.set(member.agentId, member);
      if (member.role === 'guider') {
        gList.push(member);
      }
    }

    const stats = new Map();
    for (const g of gList) {
      stats.set(g.agentId, {
        teamTotal: 0,
        teamOnShift: 0,
        assignedPins: 0,
        arrivedPins: 0,
        completedPins: 0,
        geofencesCount: 0,
      });
    }

    for (const member of agents || []) {
      if (member.role !== 'guider' && member.guiderId && stats.has(member.guiderId)) {
        const s = stats.get(member.guiderId);
        s.teamTotal += 1;
        if (member.punchedIn) s.teamOnShift += 1;
      }
    }

    for (const p of pins || []) {
      const gId = extractId(p.guiderId);
      if (gId && stats.has(gId)) {
        const s = stats.get(gId);
        if (p.status === 'assigned') s.assignedPins += 1;
        else if (p.status === 'arrived') s.arrivedPins += 1;
        else if (p.status === 'completed') s.completedPins += 1;
      }
    }

    for (const f of geofences || []) {
      const gId = extractId(f.guiderId);
      if (gId && stats.has(gId)) {
        stats.get(gId).geofencesCount += 1;
      }
    }

    return { guiders: gList, agentById: byId, guiderStats: stats };
  }, [agents, pins, geofences]);

  const filteredPins = useMemo(() => {
    const list = (pins || []).filter((p) => {
      if (!selectedGuiderId) return true;
      const pGuiderId = extractId(p.guiderId);
      const pAgentId = extractId(p.agentId);
      const ag = pAgentId ? agentById.get(pAgentId) : null;
      return (
        pGuiderId === selectedGuiderId ||
        pAgentId === selectedGuiderId ||
        ag?.guiderId === selectedGuiderId
      );
    });
    return [...list].sort(
      (a, b) =>
        new Date(b.dispatchedAt || b.createdAt || 0).getTime() -
        new Date(a.dispatchedAt || a.createdAt || 0).getTime()
    );
  }, [pins, selectedGuiderId, agentById]);

  if (!isOpen) return null;

  return (
    <div className="absolute inset-2.5 z-[990] flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white/95 shadow-2xl shadow-slate-900/12 backdrop-blur-md sm:inset-auto sm:bottom-4 sm:right-4 sm:top-16 sm:z-[940] sm:w-[340px]">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200/90 bg-[#FAFBF9] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-orange-200 bg-orange-50 text-[#C2571A]">
            <Users className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-xs font-bold text-slate-900">Guider Assignments &amp; Comms</h3>
            <p className="text-[10px] font-medium text-slate-500">
              Monitor guider dispatches &amp; message guiders directly
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          title="Close Panel"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Guiders Section */}
      <div className="border-b border-slate-200/80 bg-white p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Team Guiders ({guiders.length})
          </span>
          {selectedGuiderId && (
            <button
              type="button"
              onClick={() => onSelectGuider(null)}
              className="text-[10px] font-bold text-[#C2571A] hover:underline"
            >
              Show All Teams
            </button>
          )}
        </div>

        {guiders.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-[#F6F8F6] p-3 text-center text-[11px] text-slate-500">
            No active guiders found.
          </div>
        ) : (
          <div className="max-h-48 space-y-2 overflow-y-auto pr-0.5">
            {guiders.map((g) => {
              const s = guiderStats.get(g.agentId) || {
                teamTotal: 0,
                teamOnShift: 0,
                assignedPins: 0,
                arrivedPins: 0,
                completedPins: 0,
                geofencesCount: 0,
              };
              const isSelected = selectedGuiderId === g.agentId;
              const unread = unreadByAgent[g.agentId] || 0;
              const activePins = s.assignedPins + s.arrivedPins;

              return (
                <div
                  key={g.agentId}
                  className={`rounded-xl border p-2.5 transition ${
                    isSelected
                      ? 'border-orange-300 bg-orange-50/70 shadow-sm'
                      : 'border-slate-200/90 bg-[#FAFBF9] hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-bold text-slate-900">{g.name}</span>
                        <span className="shrink-0 rounded-md border border-orange-200 bg-orange-50 px-1.5 py-0.5 text-[9px] font-bold uppercase text-[#C2571A]">
                          Guider
                        </span>
                      </div>
                      <div className="mt-0.5 text-[10px] font-medium text-slate-500">
                        {s.teamOnShift}/{s.teamTotal} agents on shift · {s.geofencesCount} zones
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onSelectGuider(isSelected ? null : g.agentId)}
                        className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-bold transition ${
                          isSelected
                            ? 'bg-[#C2571A] text-white shadow-sm'
                            : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                        title={isSelected ? 'Show all teams' : `Inspect ${g.name}'s team on map`}
                      >
                        <Eye className="h-3 w-3" />
                        {isSelected ? 'Viewing' : 'Track'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenChat(g)}
                        className="relative rounded-lg border border-emerald-200 bg-emerald-50 p-1.5 text-emerald-700 transition hover:bg-[#16A34A] hover:text-white"
                        title={`Chat / Radio with ${g.name}`}
                      >
                        <MessageSquare className="h-3 w-3" />
                        {unread > 0 && (
                          <span className="absolute -right-1 -top-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-red-500 px-0.5 text-[9px] font-bold text-white ring-1 ring-white">
                            {unread}
                          </span>
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="mt-2 grid grid-cols-3 gap-1 text-center text-[10px]">
                    <div className="rounded-lg border border-slate-200/70 bg-white px-1.5 py-1">
                      <span className="font-bold text-blue-600">{activePins}</span>{' '}
                      <span className="text-slate-500">active</span>
                    </div>
                    <div className="rounded-lg border border-slate-200/70 bg-white px-1.5 py-1">
                      <span className="font-bold text-[#16A34A]">{s.completedPins}</span>{' '}
                      <span className="text-slate-500">done</span>
                    </div>
                    <div className="rounded-lg border border-slate-200/70 bg-white px-1.5 py-1">
                      <span className="font-bold text-slate-900">{s.teamTotal}</span>{' '}
                      <span className="text-slate-500">team</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Assignment Feed */}
      <div className="flex flex-1 flex-col overflow-hidden bg-[#F6F8F6] p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Today&apos;s Pin Assignments ({filteredPins.length})
          </span>
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
            <Shield className="h-3 w-3 text-[#16A34A]" /> Live
          </span>
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto pr-0.5">
          {filteredPins.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-center text-[11px] text-slate-500">
              No pins assigned today{selectedGuiderId ? ' for this guider' : ''}.
            </div>
          ) : (
            filteredPins.map((pin) => {
              const assignedAgentId = extractId(pin.agentId);
              const liveAgent = assignedAgentId ? agentById.get(assignedAgentId) : null;
              const distMeters =
                liveAgent &&
                Number.isFinite(liveAgent.lat) &&
                Number.isFinite(liveAgent.lng) &&
                Number.isFinite(pin.lat) &&
                Number.isFinite(pin.lng)
                  ? haversineMeters(liveAgent.lat, liveAgent.lng, pin.lat, pin.lng)
                  : null;

              const guiderName = pin.guiderId?.name || 'Operations';
              const agentName = pin.agentId?.name || liveAgent?.name || 'Agent';

              return (
                <button
                  key={pin._id}
                  type="button"
                  onClick={() => onFocusPin(pin)}
                  className="w-full rounded-xl border border-slate-200/90 bg-white p-2.5 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-emerald-300 hover:bg-[#F3FAF2]/50"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-[#16A34A]" />
                      <span className="truncate text-xs font-bold text-slate-900">{pin.title}</span>
                    </div>
                    <span
                      className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                        STATUS_STYLES[pin.status] || STATUS_STYLES.assigned
                      }`}
                    >
                      {pin.status}
                    </span>
                  </div>

                  <div className="mt-1.5 flex items-center gap-1 text-[11px] text-slate-600">
                    <span className="truncate font-semibold text-[#C2571A]">{guiderName}</span>
                    <ArrowRight className="h-3 w-3 shrink-0 text-slate-400" />
                    <span className="truncate font-semibold text-slate-900">{agentName}</span>
                  </div>

                  <div className="mt-1 flex items-center justify-between text-[10px] font-medium text-slate-400">
                    <span>Dispatched {formatTimeIST(pin.dispatchedAt || pin.createdAt)}</span>
                    {distMeters !== null && (pin.status === 'assigned' || pin.status === 'arrived') ? (
                      <span className="inline-flex items-center gap-0.5 font-mono font-semibold text-sky-600">
                        <Crosshair className="h-2.5 w-2.5" />
                        {formatDistance(distMeters)}
                      </span>
                    ) : null}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
