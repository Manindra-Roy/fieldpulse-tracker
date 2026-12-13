import React, { useEffect, useState } from 'react';
import { X, MapPin, Send } from 'lucide-react';
import { findNearestAgents, formatDistance } from '../../utils/geo';

export default function DispatchPinModal({
  isOpen,
  coords,
  agents,
  preselectedAgentId,
  onClose,
  onSubmit,
}) {
  const [agentId, setAgentId] = useState('');
  const [title, setTitle] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [priority, setPriority] = useState('normal');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const selectableAgents = (agents || []).filter((a) => !a.role || a.role === 'agent');
  const nearest = coords ? findNearestAgents(selectableAgents, coords.lat, coords.lng, 3) : [];

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setTitle('');
    setAddress('');
    setNotes('');
    setPriority('normal');
    if (preselectedAgentId && selectableAgents.some((a) => a.agentId === preselectedAgentId)) {
      setAgentId(preselectedAgentId);
    } else if (nearest.length > 0) {
      setAgentId(nearest[0].agentId);
    } else if (selectableAgents.length > 0) {
      setAgentId(selectableAgents[0].agentId);
    } else {
      setAgentId('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, preselectedAgentId, coords?.lat, coords?.lng]);

  if (!isOpen || !coords) return null;

  async function handleSubmit(e) {
    e.preventDefault();
    if (!agentId || !title.trim()) {
      setError('Select an agent and enter a pin title.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await onSubmit({
        agentId,
        title: title.trim(),
        address: address.trim(),
        notes: notes.trim(),
        priority,
        lat: coords.lat,
        lng: coords.lng,
      });
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to dispatch pin');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-900/40 p-3 backdrop-blur-sm sm:p-4">
      <div className="flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/15">
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200/90 bg-[#FAFBF9] px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-[#16A34A]">
              <MapPin className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Dispatch Field Pin</h3>
              <p className="font-mono text-[11px] text-slate-500">
                {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 overflow-y-auto p-4 sm:p-5">
          {nearest.length > 0 && (
            <div className="rounded-2xl border border-emerald-200 bg-[#F3FAF2] p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">
                Recommended Nearest Agents
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {nearest.map((ag) => (
                  <button
                    key={ag.agentId}
                    type="button"
                    onClick={() => setAgentId(ag.agentId)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                      agentId === ag.agentId
                        ? 'bg-[#16A34A] text-white shadow-sm'
                        : 'border border-emerald-200 bg-white text-slate-700 hover:bg-emerald-50'
                    }`}
                  >
                    {ag.name}
                    {ag.role === 'guider' ? ' [Guider]' : ''} ({formatDistance(ag.distanceMeters)})
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700">Assign to Member</label>
            <select
              value={agentId}
              onChange={(e) => setAgentId(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-200 bg-[#F6F8F6] px-3 py-2 text-sm text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
              required
            >
              <option value="">Select field agent...</option>
              {selectableAgents.map((ag) => (
                <option key={ag.agentId} value={ag.agentId}>
                  {ag.name} ({(ag.status || 'offline').toUpperCase()})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Shop / Dealer / Lead Title *
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Sharma Hardware & Electricals"
              className="mt-1 w-full rounded-xl border border-slate-200 bg-[#F6F8F6] px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
              required
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700">Address / Landmark</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Sector 18 Main Market"
                className="mt-1 w-full rounded-xl border border-slate-200 bg-[#F6F8F6] px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-[#F6F8F6] px-2.5 py-2 text-sm text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">Instructions / Notes</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Carry product brochure & price list, collect dealer card..."
              className="mt-1 w-full rounded-xl border border-slate-200 bg-[#F6F8F6] px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
            />
          </div>

          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#16A34A] px-4 py-2 text-xs font-bold text-white shadow-sm shadow-emerald-600/20 transition hover:bg-[#15803D] disabled:opacity-60"
            >
              <Send className="h-3.5 w-3.5" />
              {submitting ? 'Dispatching...' : 'Dispatch & Notify Agent'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
