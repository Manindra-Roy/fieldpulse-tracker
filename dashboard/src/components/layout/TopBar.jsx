import React from 'react';
import {
  FileSpreadsheet,
  Headphones,
  LogOut,
  Map,
  Menu,
  MessageSquare,
  Smartphone,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import BrandMark from './BrandMark';
import { getInitials } from '../../utils/formatters';

export default function TopBar({
  user,
  activeView,
  socketConnected,
  activeCount,
  adminUnreadCount = 0,
  adminIsTalking = false,
  voiceConnected = false,
  voiceOnlineCount = 0,
  onOpenLiveVoice,
  onOpenAdminChat,
  onToggleMobileRoster,
  onChangeView,
  onOpenProfile,
  onLogout,
}) {
  const initials = getInitials(user.name) || 'U';
  const navItems = [
    { key: 'map', label: 'Operations', mobileLabel: 'Map', icon: Map },
    { key: 'reports', label: 'Reports', mobileLabel: 'Reports', icon: FileSpreadsheet },
    ...(user.role === 'admin' ? [{ key: 'users', label: 'Team', mobileLabel: 'Team', icon: Users }] : []),
  ];

  return (
    <header className="shrink-0 border-b border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <div className="flex h-14 items-center justify-between gap-1.5 px-2 sm:gap-2 sm:px-4">
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-4">
          {activeView === 'map' && onToggleMobileRoster && (
            <button
              type="button"
              onClick={onToggleMobileRoster}
              className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 md:hidden"
              title="Open Team Roster"
              aria-label="Open Team Roster"
            >
              <Menu className="h-4 w-4" />
              {activeCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#16A34A] px-1 text-[9px] font-extrabold text-white ring-2 ring-white">
                  {activeCount > 99 ? '99+' : activeCount}
                </span>
              )}
            </button>
          )}

          <div className="flex min-w-0 shrink-0 items-center gap-1.5 sm:gap-2.5">
            <BrandMark size={28} />
            <div className="min-w-0 leading-tight">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-xs font-extrabold tracking-tight text-slate-900 sm:text-[13.5px]">
                  <span className="hidden sm:inline">JGM FieldForce</span>
                  <span className="hidden min-[360px]:inline sm:hidden">JGM</span>
                </span>
                <span className="hidden rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-emerald-700 lg:inline">
                  {user.role}
                </span>
              </div>
              <div className="hidden text-[10px] font-medium text-slate-400 sm:block">
                track.jgmindustries.in
              </div>
            </div>
          </div>

          <div className="hidden h-5 w-px bg-slate-200 sm:block" />

          <nav className="hidden items-center gap-0.5 rounded-xl border border-slate-200/80 bg-[#F4F7F4] p-1 sm:flex">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeView === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onChangeView(item.key)}
                  title={item.label}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition md:px-3 ${
                    active
                      ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/80'
                      : 'text-slate-500 hover:bg-white/60 hover:text-slate-800'
                  }`}
                >
                  <Icon className={`h-3.5 w-3.5 ${active ? 'text-[#16A34A]' : 'text-slate-400'}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          {onOpenLiveVoice && (
            <button
              type="button"
              onClick={onOpenLiveVoice}
              className={`relative inline-flex h-9 items-center gap-1 rounded-xl border px-2 text-xs font-semibold transition sm:h-auto sm:gap-1.5 sm:px-3 sm:py-1.5 ${
                voiceConnected
                  ? 'border-[#16A34A] bg-[#16A34A] text-white shadow-sm shadow-emerald-600/20'
                  : voiceOnlineCount > 0
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100/80'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/50 hover:text-emerald-800'
              }`}
              title="Open Live Voice Channels"
              aria-label="Open Live Voice Channels"
            >
              {voiceConnected ? (
                <span className="h-2 w-2 animate-ping rounded-full bg-white" />
              ) : (
                <Headphones className="h-3.5 w-3.5 text-[#16A34A]" />
              )}
              <span className="hidden md:inline">
                {voiceConnected ? 'Voice Live' : 'Live Voice'}
              </span>
              {voiceOnlineCount > 0 && (
                <span
                  className={`flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-extrabold ${
                    voiceConnected ? 'bg-white text-[#15803D]' : 'bg-[#16A34A] text-white'
                  }`}
                >
                  {voiceOnlineCount}
                </span>
              )}
            </button>
          )}

          {user.role === 'guider' && user.adminContact && onOpenAdminChat && (
            <button
              type="button"
              onClick={onOpenAdminChat}
              className={`relative inline-flex h-9 items-center gap-1 rounded-xl border px-2 text-xs font-semibold transition sm:h-auto sm:gap-1.5 sm:px-3 sm:py-1.5 ${
                adminIsTalking
                  ? 'border-[#16A34A] bg-emerald-50 text-emerald-700'
                  : 'border-orange-200 bg-orange-50 text-[#C2571A] hover:bg-orange-100/80'
              }`}
              title={`Direct chat & walkie-talkie with ${user.adminContact.name}`}
              aria-label="Admin Chat"
            >
              {adminIsTalking ? (
                <span className="h-2 w-2 animate-ping rounded-full bg-[#16A34A]" />
              ) : (
                <MessageSquare className="h-3.5 w-3.5" />
              )}
              <span className="hidden md:inline">
                {adminIsTalking ? 'Admin Talking...' : 'Admin Chat'}
              </span>
              {adminUnreadCount > 0 && (
                <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
                  {adminUnreadCount > 9 ? '9+' : adminUnreadCount}
                </span>
              )}
            </button>
          )}

          <div className="hidden items-center gap-2 rounded-xl border border-slate-200/80 bg-[#F6F8F6] px-2.5 py-1.5 text-xs md:flex">
            <span className="h-2 w-2 rounded-full bg-[#16A34A]" />
            <span className="tabular-nums text-slate-500">
              <strong className="font-bold text-slate-900">{activeCount}</strong> on shift
            </span>
          </div>

          <div
            className={`flex h-9 items-center gap-1.5 rounded-xl border px-2 text-[11px] font-semibold sm:h-auto sm:px-2.5 sm:py-1.5 ${
              socketConnected
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-red-200 bg-red-50 text-red-600'
            }`}
            title={socketConnected ? 'Real-time telemetry connected' : 'Reconnecting...'}
          >
            {socketConnected ? <Wifi className="h-3.5 w-3.5 sm:h-3 sm:w-3" /> : <WifiOff className="h-3.5 w-3.5 sm:h-3 sm:w-3" />}
            <span className="hidden sm:inline">{socketConnected ? 'Live' : 'Offline'}</span>
          </div>

          <a
            href="/download"
            download="jgm-agent.apk"
            className="hidden items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50/60 hover:text-emerald-800 lg:inline-flex"
            title="Download Signed Android Agent APK"
          >
            <Smartphone className="h-3.5 w-3.5 text-[#16A34A]" />
            APK
          </a>

          <button
            type="button"
            onClick={onOpenProfile}
            className="flex h-9 items-center gap-2 rounded-xl border border-slate-200 bg-white p-1 text-left transition hover:border-emerald-300 hover:bg-[#F3FAF2] sm:h-auto sm:py-1 sm:pl-1.5 sm:pr-2.5"
            title="Open Account Profile"
            aria-label="Open Account Profile"
          >
            <div className="flex h-7 w-7 items-center justify-center overflow-hidden rounded-lg bg-emerald-50 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-200/80">
              {user.avatarUrl ? (
                <img src={user.avatarUrl} alt={user.name} className="h-full w-full object-cover" />
              ) : (
                initials
              )}
            </div>
            <div className="hidden sm:block">
              <div className="max-w-[120px] truncate text-xs font-bold leading-tight text-slate-900">
                {user.name}
              </div>
              <div className="text-[10px] font-medium leading-tight text-slate-400">Profile</div>
            </div>
          </button>

          <button
            type="button"
            onClick={onLogout}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 sm:h-auto sm:w-auto sm:p-2"
            title="Sign Out"
            aria-label="Sign Out"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Compact Mobile Navigation Row (< sm) */}
      <div className="flex items-center justify-between gap-2 border-t border-slate-100 bg-[#FAFBF9] px-2.5 py-1.5 sm:hidden">
        <nav className="flex flex-1 items-center gap-1 rounded-xl border border-slate-200/80 bg-[#F2F5F2] p-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onChangeView(item.key)}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-bold transition ${
                  active
                    ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/80'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? 'text-[#16A34A]' : 'text-slate-400'}`} />
                <span>{item.mobileLabel}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200/80 bg-white px-2.5 py-1.5 text-[11px]">
          <span className="h-1.5 w-1.5 rounded-full bg-[#16A34A]" />
          <span className="tabular-nums font-bold text-slate-900">{activeCount}</span>
          <span className="text-slate-500">live</span>
        </div>
      </div>
    </header>
  );
}
