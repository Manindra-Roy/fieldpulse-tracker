import React, { useEffect, useState } from 'react';
import { ShieldAlert, X } from 'lucide-react';

const COLORS = ['#2563eb', '#059669', '#7c3aed', '#d97706', '#0891b2', '#db2777'];

export default function SaveGeofenceModal({ geometry, agents, isAdmin = false, onClose, onSave }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState(COLORS[0]);
  const [selectedAgents, setSelectedAgents] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setName('');
    setDescription('');
    setColor(COLORS[0]);
    setSelectedAgents([]);
    setSaving(false);
    setError('');
  }, [geometry]);

  if (!geometry) return null;

  function toggleAgent(agentId) {
    setSelectedAgents((prev) =>
      prev.includes(agentId) ? prev.filter((id) => id !== agentId) : [...prev, agentId]
    );
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!name.trim()) {
      setError('Territory name is required');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave({
        name: name.trim(),
        description: description.trim(),
        color,
        assignedAgentIds: selectedAgents,
        geometry,
      });
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to save territory');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-900/40 p-3 backdrop-blur-sm sm:p-4">
      <div className="flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/15">
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200/90 bg-[#FAFBF9] px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-[#16A34A]">
              <ShieldAlert className="h-4 w-4" />
            </div>
            <h3 className="text-sm font-bold text-slate-900">Save Territory Geofence</h3>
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
          <div>
            <label className="block text-xs font-semibold text-slate-700">Territory Name *</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Noida Sector 62 Industrial Zone"
              className="mt-1 w-full rounded-xl border border-slate-200 bg-[#F6F8F6] px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">Description</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional zone notes"
              className="mt-1 w-full rounded-xl border border-slate-200 bg-[#F6F8F6] px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">Zone Color</label>
            <div className="mt-1.5 flex gap-2.5">
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className={`h-7 w-7 rounded-full border-2 transition sm:h-6 sm:w-6 ${
                    color === c
                      ? 'scale-110 border-slate-900 ring-2 ring-slate-200'
                      : 'border-white shadow-sm'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">
              {isAdmin
                ? 'Assign Members (leave empty to apply organization-wide)'
                : 'Assign Agents (leave empty to apply to entire team)'}
            </label>
            <div className="mt-1.5 max-h-36 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-[#F6F8F6] p-2">
              {agents.map((ag) => (
                <label
                  key={ag.agentId}
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs font-medium text-slate-700 hover:bg-white"
                >
                  <input
                    type="checkbox"
                    checked={selectedAgents.includes(ag.agentId)}
                    onChange={() => toggleAgent(ag.agentId)}
                    className="rounded border-slate-300 text-[#16A34A] accent-[#16A34A]"
                  />
                  <span>{ag.name}</span>
                  {ag.role === 'guider' && (
                    <span className="rounded-md border border-orange-200 bg-orange-50 px-1.5 py-0.5 text-[9px] font-bold uppercase text-[#C2571A]">
                      Guider
                    </span>
                  )}
                </label>
              ))}
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
            >
              Discard
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-[#16A34A] px-4 py-2 text-xs font-bold text-white shadow-sm shadow-emerald-600/20 transition hover:bg-[#15803D] disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Territory'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
