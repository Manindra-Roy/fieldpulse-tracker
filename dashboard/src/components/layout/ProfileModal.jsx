import React, { useEffect, useRef, useState } from 'react';
import { Camera, Check, KeyRound, Loader2, Phone, Shield, Smartphone, Trash2, User, X } from 'lucide-react';
import { apiRequest, setAuthToken } from '../../api/client';
import { connectSocket } from '../../api/socket';
import { getInitials } from '../../utils/formatters';

export default function ProfileModal({ isOpen, user, onClose, onProfileUpdated }) {
  const [tab, setTab] = useState('profile'); // profile | password
  const [name, setName] = useState(user?.name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const avatarInputRef = useRef(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      setName(user?.name || '');
      setPhone(user?.phone || '');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setMessage('');
      setError('');
    }
    // Only reset modal form & status banners when opening or switching account
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, user?.id]);

  if (!isOpen || !user) return null;

  async function handleAvatarChange(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please select a valid image file (JPG, PNG, or WebP).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Profile photo must be smaller than 5 MB.');
      return;
    }

    setUploadingAvatar(true);
    setError('');
    setMessage('');
    try {
      const formData = new FormData();
      formData.append('avatar', file);
      const res = await apiRequest('/api/auth/avatar', {
        method: 'POST',
        body: formData,
      });
      if (res?.user && onProfileUpdated) {
        onProfileUpdated(res.user);
      }
      setMessage('Profile picture updated.');
    } catch (err) {
      setError(err.message || 'Could not upload profile picture');
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handleRemoveAvatar() {
    setUploadingAvatar(true);
    setError('');
    setMessage('');
    try {
      const res = await apiRequest('/api/auth/avatar', { method: 'DELETE' });
      if (res?.user && onProfileUpdated) {
        onProfileUpdated(res.user);
      }
      setMessage('Profile picture removed.');
    } catch (err) {
      setError(err.message || 'Could not remove profile picture');
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handleSaveProfile(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const res = await apiRequest('/api/auth/profile', {
        method: 'PATCH',
        body: { name: name.trim(), phone: phone.trim() },
      });
      if (res.user && onProfileUpdated) {
        onProfileUpdated(res.user);
      }
      setMessage('Profile updated successfully.');
    } catch (err) {
      setError(err.message || 'Could not update profile');
    } finally {
      setSaving(false);
    }
  }

  async function handleChangePassword(e) {
    e.preventDefault();
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match');
      return;
    }
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const res = await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      if (!isMountedRef.current) return;
      if (res?.token) {
        setAuthToken(res.token);
        connectSocket({ forceReconnect: true });
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setMessage(res?.message || 'Password changed successfully.');
    } catch (err) {
      if (isMountedRef.current) {
        setError(err.message || 'Could not change password');
      }
    } finally {
      if (isMountedRef.current) setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[1300] flex items-center justify-center bg-slate-900/40 p-3 backdrop-blur-sm sm:p-4">
      <div className="flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/15">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/90 bg-[#FAFBF9] px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => avatarInputRef.current?.click()}
              disabled={uploadingAvatar}
              title="Change Profile Picture"
              className="group relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-emerald-200 bg-emerald-50 text-sm font-extrabold text-emerald-700 transition hover:border-[#16A34A]"
            >
              {user.avatarUrl ? (
                <img src={user.avatarUrl} alt={user.name} className="h-full w-full object-cover" />
              ) : (
                getInitials(user.name) || 'U'
              )}
              <div className="absolute inset-0 flex items-center justify-center bg-slate-900/50 opacity-0 transition group-hover:opacity-100">
                {uploadingAvatar ? (
                  <Loader2 className="h-4 w-4 animate-spin text-white" />
                ) : (
                  <Camera className="h-4 w-4 text-white" />
                )}
              </div>
            </button>
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/*"
              onChange={handleAvatarChange}
              className="hidden"
            />
            <div className="min-w-0">
              <h3 className="truncate text-sm font-bold text-slate-900">{user.name}</h3>
              <p className="truncate text-[11px] font-medium text-slate-500">
                {user.email} • <span className="capitalize font-semibold text-[#16A34A]">{user.role}</span>
              </p>
              <div className="mt-1 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={uploadingAvatar}
                  className="inline-flex items-center gap-1 text-[10px] font-bold text-[#16A34A] hover:text-[#15803D] disabled:opacity-50"
                >
                  <Camera className="h-3 w-3" />
                  {uploadingAvatar
                    ? 'Uploading...'
                    : user.avatarUrl
                      ? 'Change photo'
                      : 'Upload photo'}
                </button>
                {user.avatarUrl && (
                  <button
                    type="button"
                    onClick={handleRemoveAvatar}
                    disabled={uploadingAvatar}
                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-400 hover:text-red-600 disabled:opacity-50"
                  >
                    <Trash2 className="h-3 w-3" />
                    Remove
                  </button>
                )}
              </div>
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

        <div className="flex shrink-0 border-b border-slate-200/80 bg-white px-4 pt-2.5 sm:px-5">
          {[
            { key: 'profile', label: 'Account Details', icon: User },
            { key: 'password', label: 'Security', icon: KeyRound },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setTab(item.key);
                  setError('');
                  setMessage('');
                }}
                className={`mr-5 inline-flex items-center gap-1.5 border-b-2 pb-2.5 text-xs font-bold transition ${
                  active
                    ? 'border-[#16A34A] text-slate-900'
                    : 'border-transparent text-slate-400 hover:text-slate-700'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? 'text-[#16A34A]' : ''}`} />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="overflow-y-auto p-4 sm:p-5">
          {tab === 'profile' ? (
            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div className="grid grid-cols-2 gap-3 rounded-2xl border border-emerald-100 bg-[#F3FAF2] p-3 text-xs">
                <div className="min-w-0">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Employee Code
                  </div>
                  <div className="mt-0.5 truncate font-mono font-bold text-slate-900">
                    {user.employeeCode || '—'}
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Access Role
                  </div>
                  <div className="mt-0.5 inline-flex items-center gap-1 font-bold capitalize text-emerald-700">
                    <Shield className="h-3 w-3" /> {user.role}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">Full Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-[#F6F8F6] px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">Phone Number</label>
                <div className="relative mt-1.5">
                  <Phone className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91-98..."
                    className="w-full rounded-xl border border-slate-200 bg-[#F6F8F6] py-2.5 pl-9 pr-3.5 text-sm text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
                  />
                </div>
              </div>

              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                  {error}
                </div>
              )}
              {message && (
                <div className="flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
                  <Check className="h-3.5 w-3.5" /> {message}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-[#16A34A] px-4 py-2 text-xs font-bold text-white shadow-sm shadow-emerald-600/20 transition hover:bg-[#15803D] disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>

              <a
                href="/download"
                download="jgm-agent.apk"
                className="flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-[#F3FAF2] px-3.5 py-2.5 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100/70 lg:hidden"
              >
                <Smartphone className="h-4 w-4 text-[#16A34A]" />
                Download Signed Android App (.apk)
              </a>
            </form>
          ) : (
            <form onSubmit={handleChangePassword} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700">Current Password</label>
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-[#F6F8F6] px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  New Password (min 8 chars)
                </label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  minLength={8}
                  maxLength={72}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-[#F6F8F6] px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Confirm New Password</label>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  minLength={8}
                  maxLength={72}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-[#F6F8F6] px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
                  required
                />
              </div>

              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                  {error}
                </div>
              )}
              {message && (
                <div className="flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
                  <Check className="h-3.5 w-3.5" /> {message}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-[#16A34A] px-4 py-2 text-xs font-bold text-white shadow-sm shadow-emerald-600/20 transition hover:bg-[#15803D] disabled:opacity-60"
                >
                  {saving ? 'Updating...' : 'Update Password'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
