import React, { useEffect, useMemo, useState } from 'react';
import { Check, ClipboardCheck, KeyRound, Pencil, Plus, RefreshCw, Search, UserCheck, UserX, X } from 'lucide-react';
import { apiRequest } from '../../api/client';
import { getSocket } from '../../api/socket';
import { useAuth } from '../../context/AuthContext';
import { getInitials } from '../../utils/formatters';

export default function UserManagement({ onUsersChanged }) {
  const { user: currentUser, updateUser } = useAuth();
  const [users, setUsers] = useState([]);
  const [activeOtps, setActiveOtps] = useState([]);
  const [otpViewerEnabled, setOtpViewerEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [busyUserId, setBusyUserId] = useState(null);
  const [editingUser, setEditingUser] = useState(null);
  const [editForm, setEditForm] = useState({ name: '', phone: '', employeeCode: '', password: '' });
  const [editError, setEditError] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    phone: '',
    employeeCode: '',
    role: 'agent',
    guiderId: '',
  });
  const [creating, setCreating] = useState(false);
  const [requireOutcomeForm, setRequireOutcomeForm] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [settingsError, setSettingsError] = useState('');
  const [savingSetting, setSavingSetting] = useState(false);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        (u.name || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        (u.phone || '').toLowerCase().includes(q) ||
        (u.employeeCode || '').toLowerCase().includes(q) ||
        (u.role || '').toLowerCase().includes(q)
    );
  }, [users, search]);

  async function loadActiveOtps() {
    if (typeof document !== 'undefined' && document.hidden) return;
    try {
      const data = await apiRequest('/api/auth/active-otps');
      if (data.enabled === false) {
        setOtpViewerEnabled(false);
        setActiveOtps([]);
        return;
      }
      setActiveOtps(data.otps || []);
    } catch (err) {
      if (err?.status === 429) {
        // Pause auto-polling on rate-limit response
        setOtpViewerEnabled(false);
      }
    }
  }

  async function loadUsers() {
    setLoading(true);
    setError('');
    try {
      setSettingsError('');
      const [usersData, otpData, settingsResult] = await Promise.all([
        apiRequest('/api/users?includeInactive=true'),
        apiRequest('/api/auth/active-otps').catch(() => ({ otps: [], enabled: false })),
        apiRequest('/api/settings')
          .then((data) => ({ ok: true, data }))
          .catch((err) => ({ ok: false, error: err?.message || 'Failed to load settings' })),
      ]);
      setUsers(usersData.users || []);
      setActiveOtps(otpData.otps || []);
      setOtpViewerEnabled(Boolean(otpData.enabled));
      if (settingsResult.ok) {
        setRequireOutcomeForm(Boolean(settingsResult.data?.settings?.requireVisitOutcomeForm));
        setSettingsLoaded(true);
      } else {
        setSettingsLoaded(false);
        setSettingsError(settingsResult.error);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadUsers();
  }, []);

  useEffect(() => {
    const sock = getSocket();
    if (!sock) return undefined;
    const handleSettingsUpdated = (next) => {
      if (next && typeof next === 'object') {
        setRequireOutcomeForm(Boolean(next.requireVisitOutcomeForm));
        setSettingsLoaded(true);
        setSettingsError('');
      }
    };
    sock.on('app:settings_updated', handleSettingsUpdated);
    return () => sock.off('app:settings_updated', handleSettingsUpdated);
  }, []);

  useEffect(() => {
    if (!otpViewerEnabled) return undefined;
    const timer = setInterval(loadActiveOtps, 30000);
    return () => clearInterval(timer);
  }, [otpViewerEnabled]);

  const guiders = users.filter((u) => u.role === 'guider' && u.isActive);

  async function handleToggleOutcomeForm() {
    if (savingSetting || loading || !settingsLoaded) return;
    const nextValue = !requireOutcomeForm;
    setSavingSetting(true);
    setError('');
    setNotice('');
    setSettingsError('');
    try {
      const res = await apiRequest('/api/settings', {
        method: 'PATCH',
        body: { requireVisitOutcomeForm: nextValue },
      });
      const saved = Boolean(res?.settings?.requireVisitOutcomeForm);
      setRequireOutcomeForm(saved);
      setNotice(
        saved
          ? 'Visit Outcome Form enabled — agents will fill out lead details after photo verification.'
          : 'Fast 1-Step Verification enabled — live photo + GPS completes visits immediately.'
      );
    } catch (err) {
      setError(err.message || 'Could not update field verification setting');
    } finally {
      setSavingSetting(false);
    }
  }

  async function handleCreate(e) {
    e.preventDefault();
    setCreating(true);
    setError('');
    try {
      await apiRequest('/api/users', {
        method: 'POST',
        body: {
          ...form,
          guiderId: form.role === 'agent' ? form.guiderId || null : null,
        },
      });
      setForm({
        name: '',
        email: '',
        password: '',
        phone: '',
        employeeCode: '',
        role: 'agent',
        guiderId: '',
      });
      await loadUsers();
      if (onUsersChanged) onUsersChanged();
      setNotice(`Account created for ${form.name.trim()}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setCreating(false);
    }
  }

  async function toggleActive(user) {
    if (user.id === currentUser?.id || busyUserId) return;
    if (user.isActive && !window.confirm(`Deactivate ${user.name}'s account?`)) {
      return;
    }
    setBusyUserId(user.id);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/users/${user.id}`, {
        method: 'PATCH',
        body: { isActive: !user.isActive },
      });
      await loadUsers();
      if (onUsersChanged) onUsersChanged();
      setNotice(`${user.name} ${user.isActive ? 'deactivated' : 'activated'}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyUserId(null);
    }
  }

  async function updateGuider(userId, newGuiderId) {
    if (busyUserId) return;
    setBusyUserId(userId);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/users/${userId}`, {
        method: 'PATCH',
        body: { guiderId: newGuiderId || null },
      });
      await loadUsers();
      if (onUsersChanged) onUsersChanged();
      setNotice('Guider assignment updated.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyUserId(null);
    }
  }

  function openEditModal(u) {
    setEditingUser(u);
    setEditError('');
    setEditForm({
      name: u.name || '',
      phone: u.phone || '',
      employeeCode: u.employeeCode || '',
      password: '',
    });
  }

  async function handleSaveEdit(e) {
    e.preventDefault();
    if (!editingUser) return;
    setSavingEdit(true);
    setEditError('');
    setNotice('');
    try {
      const payload = {
        name: editForm.name.trim(),
        phone: editForm.phone.trim(),
        employeeCode: editForm.employeeCode.trim(),
      };
      if (editForm.password.trim()) {
        payload.password = editForm.password.trim();
      }
      const res = await apiRequest(`/api/users/${editingUser.id}`, {
        method: 'PATCH',
        body: payload,
      });
      if (editingUser.id === currentUser?.id && res?.user) {
        updateUser(res.user);
      }
      setEditingUser(null);
      setEditError('');
      await loadUsers();
      if (onUsersChanged) onUsersChanged();
      setNotice(`Updated details for ${payload.name}.`);
    } catch (err) {
      setEditError(err.message || 'Could not update account');
    } finally {
      setSavingEdit(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto bg-[#F6F8F6] p-3.5 pb-20 sm:p-6">
      <div className="mx-auto max-w-6xl space-y-4 sm:space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold tracking-tight text-slate-900 sm:text-lg">
              Personnel &amp; Team Directory
            </h2>
            <p className="mt-0.5 text-xs font-medium text-slate-500">
              Provision admins, guiders, and field agents and manage reporting hierarchies.
            </p>
          </div>
          <button
            type="button"
            onClick={loadUsers}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm shadow-slate-900/[0.02] transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
            {error}
          </div>
        )}
        {notice && (
          <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-700">
            <span className="inline-flex items-center gap-1.5">
              <Check className="h-3.5 w-3.5" /> {notice}
            </span>
            <button type="button" onClick={() => setNotice('')} className="hover:text-emerald-900">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Admin-Controlled Field Verification Settings */}
        <div className="rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-sm shadow-slate-900/[0.02] sm:p-4">
          <div className="flex items-start justify-between gap-3 sm:items-center sm:gap-4">
            <div className="flex min-w-0 items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#16A34A]">
                <ClipboardCheck className="h-4 w-4" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    Visit Outcome Form After Photo Verification
                  </h3>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                      !settingsLoaded
                        ? 'bg-slate-100 text-slate-500'
                        : requireOutcomeForm
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-emerald-100 text-emerald-700'
                    }`}
                  >
                    {!settingsLoaded
                      ? settingsError
                        ? 'Unavailable'
                        : 'Loading...'
                      : requireOutcomeForm
                        ? 'ON · 2-Step Form'
                        : 'OFF · Fast 1-Step'}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  {settingsError
                    ? `Could not load current setting (${settingsError}). Click Refresh to retry.`
                    : requireOutcomeForm
                      ? 'Agents must fill Lead Name, Outcome, and Remarks after taking a geo-verified photo.'
                      : 'Fast verification: Live camera photo + 100m GPS lock completes the visit immediately without a second form.'}
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={requireOutcomeForm}
              disabled={savingSetting || loading || !settingsLoaded}
              onClick={handleToggleOutcomeForm}
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${
                requireOutcomeForm ? 'bg-[#16A34A]' : 'bg-slate-300'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                  requireOutcomeForm ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Active Mobile Login OTPs (Admin view when staff sign in via phone) */}
        {activeOtps.length > 0 && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4 shadow-sm">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.12em] text-amber-800">
                <KeyRound className="h-3.5 w-3.5 text-amber-600" />
                Active Mobile Login OTPs ({activeOtps.length})
              </h3>
              <button
                type="button"
                onClick={loadActiveOtps}
                className="text-[11px] font-bold text-amber-700 hover:text-amber-900"
              >
                Refresh Codes
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {activeOtps.map((item) => (
                <div
                  key={`${item.phone}-${item.createdAt}`}
                  className="flex items-center justify-between rounded-xl border border-amber-200 bg-white px-3 py-2.5 shadow-sm"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-slate-900">{item.name}</div>
                    <div className="text-[11px] font-medium text-slate-500">
                      {item.phone ? `+91 ${item.phone}` : 'Email OTP'} · {Math.ceil(item.expiresInSec / 60)}m left
                    </div>
                  </div>
                  <span className="ml-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 font-mono text-sm font-extrabold tracking-widest text-amber-800">
                    {item.otp}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Create User Form */}
        <form
          onSubmit={handleCreate}
          className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5"
        >
          <h3 className="mb-3.5 flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.14em] text-[#16A34A]">
            <Plus className="h-3.5 w-3.5" />
            Provision Team Member
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <input
              type="text"
              placeholder="Full Name *"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="rounded-xl border border-slate-200 bg-[#F6F8F6] px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
              required
            />
            <input
              type="email"
              placeholder="Email Address *"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="rounded-xl border border-slate-200 bg-[#F6F8F6] px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
              required
            />
            <input
              type="password"
              placeholder="Password (min 8 chars) *"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              className="rounded-xl border border-slate-200 bg-[#F6F8F6] px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
              minLength={8}
              maxLength={72}
              required
            />
            <input
              type="text"
              placeholder="Phone (+91-...)"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="rounded-xl border border-slate-200 bg-[#F6F8F6] px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
            />
            <input
              type="text"
              placeholder="Employee Code (e.g. JGM-AGT-06)"
              value={form.employeeCode}
              onChange={(e) => setForm({ ...form, employeeCode: e.target.value })}
              className="rounded-xl border border-slate-200 bg-[#F6F8F6] px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
            />
            <select
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value })}
              className="rounded-xl border border-slate-200 bg-[#F6F8F6] px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none"
            >
              <option value="agent">Field Agent</option>
              <option value="guider">Guider (Team Lead)</option>
              <option value="admin">Admin</option>
            </select>
            {form.role === 'agent' ? (
              <select
                value={form.guiderId}
                onChange={(e) => setForm({ ...form, guiderId: e.target.value })}
                className="rounded-xl border border-slate-200 bg-[#F6F8F6] px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none"
              >
                <option value="">Assign Guider...</option>
                {guiders.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            ) : (
              <div className="flex items-center text-[11px] font-medium text-slate-400">
                Guider assignment applies to Agents
              </div>
            )}
            <button
              type="submit"
              disabled={creating}
              className="rounded-xl bg-[#16A34A] px-4 py-2 text-xs font-bold text-white shadow-sm shadow-emerald-600/20 transition hover:bg-[#15803D] disabled:opacity-60"
            >
              {creating ? 'Creating...' : 'Create Account'}
            </button>
          </div>
        </form>

        {/* Users Table */}
        <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-[#FAFBF9] px-4 py-3">
            <span className="text-xs font-bold text-slate-800">
              Team Directory ({filteredUsers.length})
            </span>
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, email, role..."
                className="w-full rounded-xl border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder-slate-400 focus:border-[#16A34A] focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
              />
            </div>
          </div>
          {/* Mobile Card Directory (< md) */}
          <div className="divide-y divide-slate-100 md:hidden">
            {loading ? (
              <div className="px-4 py-10 text-center text-xs text-slate-500">
                Loading directory...
              </div>
            ) : filteredUsers.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-slate-500">
                No matching team members found.
              </div>
            ) : (
              filteredUsers.map((u) => (
                <div key={u.id} className="space-y-3 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-emerald-200/80 bg-emerald-50 text-[11px] font-bold text-emerald-800">
                        {u.avatarUrl ? (
                          <img
                            src={u.avatarUrl}
                            alt={u.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          getInitials(u.name)
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-bold text-slate-900">{u.name}</span>
                          <span
                            className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider ${
                              u.role === 'admin'
                                ? 'border-orange-200 bg-orange-50 text-[#C2571A]'
                                : u.role === 'guider'
                                  ? 'border-sky-200 bg-sky-50 text-sky-700'
                                  : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {u.role}
                          </span>
                        </div>
                        <div className="truncate text-[11px] font-medium text-slate-500">
                          {u.email}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[10.5px] font-mono text-slate-400">
                          <span>{u.employeeCode || '—'}</span>
                          <span>•</span>
                          <span>{u.phone || 'No phone'}</span>
                        </div>
                      </div>
                    </div>

                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        u.isActive
                          ? 'bg-emerald-50 text-[#16A34A]'
                          : 'bg-red-50 text-red-600'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          u.isActive ? 'bg-[#16A34A]' : 'bg-red-500'
                        }`}
                      />
                      {u.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </div>

                  {u.role === 'agent' && (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/70 bg-[#FAFBF9] px-2.5 py-1.5">
                      <span className="text-[10.5px] font-semibold text-slate-500">
                        Assigned Guider
                      </span>
                      <select
                        value={u.guiderId || ''}
                        disabled={busyUserId === u.id}
                        onChange={(e) => updateGuider(u.id, e.target.value)}
                        className="max-w-[58%] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-800 focus:border-[#16A34A] focus:outline-none disabled:opacity-50"
                      >
                        <option value="">Unassigned</option>
                        {u.guiderId && !guiders.some((g) => g.id === u.guiderId) && (
                          <option value={u.guiderId}>
                            {u.guiderName || 'Inactive Guider'} (Inactive)
                          </option>
                        )}
                        {guiders.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEditModal(u)}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                    >
                      <Pencil className="h-3.5 w-3.5" /> Edit
                    </button>
                    {u.id === currentUser?.id ? (
                      <span className="flex-1 text-center text-xs font-semibold text-slate-400">
                        Current Account
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={busyUserId === u.id}
                        onClick={() => toggleActive(u)}
                        className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition disabled:opacity-50 ${
                          u.isActive
                            ? 'border-slate-200 bg-white text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-red-600'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-[#16A34A] hover:text-white'
                        }`}
                      >
                        {u.isActive ? (
                          <>
                            <UserX className="h-3.5 w-3.5" /> Deactivate
                          </>
                        ) : (
                          <>
                            <UserCheck className="h-3.5 w-3.5" /> Activate
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Desktop Table (>= md) */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200/80 bg-[#F6F8F6] text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500">
                <tr>
                  <th className="px-4 py-3">Name &amp; Code</th>
                  <th className="px-4 py-3">Email &amp; Phone</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Assigned Guider</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                      Loading directory...
                    </td>
                  </tr>
                ) : filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                      No matching team members found.
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u) => (
                    <tr key={u.id} className="transition hover:bg-[#F3FAF2]/50">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-emerald-200/80 bg-emerald-50 text-[11px] font-bold text-emerald-800">
                            {u.avatarUrl ? (
                              <img
                                src={u.avatarUrl}
                                alt={u.name}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              getInitials(u.name)
                            )}
                          </div>
                          <div>
                            <div className="font-bold text-slate-900">{u.name}</div>
                            <div className="font-mono text-[11px] text-slate-400">
                              {u.employeeCode || '—'}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-700">{u.email}</div>
                        <div className="font-mono text-[11px] text-slate-400">{u.phone || '—'}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                            u.role === 'admin'
                              ? 'border-orange-200 bg-orange-50 text-[#C2571A]'
                              : u.role === 'guider'
                                ? 'border-sky-200 bg-sky-50 text-sky-700'
                                : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {u.role}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {u.role === 'agent' ? (
                          <select
                            value={u.guiderId || ''}
                            disabled={busyUserId === u.id}
                            onChange={(e) => updateGuider(u.id, e.target.value)}
                            className="rounded-lg border border-slate-200 bg-[#F6F8F6] px-2.5 py-1 text-xs font-medium text-slate-800 focus:border-[#16A34A] focus:bg-white focus:outline-none disabled:opacity-50"
                          >
                            <option value="">Unassigned</option>
                            {u.guiderId && !guiders.some((g) => g.id === u.guiderId) && (
                              <option value={u.guiderId}>
                                {u.guiderName || 'Inactive Guider'} (Inactive)
                              </option>
                            )}
                            {guiders.map((g) => (
                              <option key={g.id} value={g.id}>
                                {g.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${
                            u.isActive ? 'text-[#16A34A]' : 'text-red-600'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              u.isActive ? 'bg-[#16A34A]' : 'bg-red-500'
                            }`}
                          />
                          {u.isActive ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(u)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
                            title="Edit details or reset password"
                          >
                            <Pencil className="h-3 w-3" /> Edit
                          </button>
                          {u.id === currentUser?.id ? (
                            <span className="px-1.5 text-[11px] font-semibold text-slate-400">
                              You
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={busyUserId === u.id}
                              onClick={() => toggleActive(u)}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-50 ${
                                u.isActive
                                  ? 'border-slate-200 bg-white text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-red-600'
                                  : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-[#16A34A] hover:text-white'
                              }`}
                            >
                              {u.isActive ? (
                                <>
                                  <UserX className="h-3 w-3" /> Deactivate
                                </>
                              ) : (
                                <>
                                  <UserCheck className="h-3 w-3" /> Activate
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Edit / Password Reset Modal */}
        {editingUser && (
          <div className="fixed inset-0 z-[1300] flex items-center justify-center bg-slate-900/40 p-3 backdrop-blur-sm sm:p-4">
            <form
              onSubmit={handleSaveEdit}
              className="max-h-[92dvh] w-full max-w-md space-y-3.5 overflow-y-auto rounded-3xl border border-slate-200 bg-white p-4 shadow-2xl shadow-slate-900/15 sm:p-5"
            >
              <div className="flex items-center justify-between border-b border-slate-200/80 pb-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Edit Account</h3>
                  <p className="text-[11px] font-medium text-slate-500">{editingUser.email}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="rounded-xl p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Full Name</label>
                <input
                  type="text"
                  required
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-[#F6F8F6] px-3 py-2 text-xs text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Phone</label>
                  <input
                    type="text"
                    value={editForm.phone}
                    onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-[#F6F8F6] px-3 py-2 text-xs text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Employee Code</label>
                  <input
                    type="text"
                    value={editForm.employeeCode}
                    onChange={(e) => setEditForm({ ...editForm, employeeCode: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-[#F6F8F6] px-3 py-2 text-xs text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Reset Password (optional, min 8 chars)
                </label>
                <input
                  type="password"
                  minLength={8}
                  maxLength={72}
                  placeholder="Leave blank to keep current password"
                  value={editForm.password}
                  onChange={(e) => setEditForm({ ...editForm, password: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-[#F6F8F6] px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
                />
              </div>
              {editError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                  {editError}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="rounded-xl bg-[#16A34A] px-4 py-2 text-xs font-bold text-white shadow-sm shadow-emerald-600/20 transition hover:bg-[#15803D] disabled:opacity-60"
                >
                  {savingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
