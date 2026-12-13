import React, { useEffect, useState } from 'react';
import {
  Headphones,
  HeadphoneOff,
  Mic,
  MicOff,
  PhoneOff,
  Radio,
  Shield,
  Users,
  Volume2,
  VolumeX,
  X,
  Maximize2,
  RefreshCw,
} from 'lucide-react';
import { getInitials } from '../../utils/formatters';

function roleBadgeClass(role) {
  if (role === 'admin') return 'border-orange-200 bg-orange-50 text-[#C2571A]';
  if (role === 'guider') return 'border-sky-200 bg-sky-50 text-sky-700';
  return 'border-emerald-200 bg-emerald-50 text-emerald-700';
}

function formatCallDuration(connectedAt) {
  if (!connectedAt) return '00:00';
  const totalSec = Math.max(0, Math.floor((Date.now() - connectedAt) / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function LiveVoicePanel({
  isOpen,
  onClose,
  onOpen,
  rooms,
  voiceState,
  currentUserId,
  socketConnected,
  onRefreshRooms,
  onJoinRoom,
  onLeaveRoom,
  onToggleMute,
  onToggleDeafen,
  onTogglePttMode,
  onSetPttActive,
  onTogglePeerLocalMute,
  onResumeAudio,
  onClearError,
}) {
  const isConnected = voiceState.status === 'connected' && Boolean(voiceState.roomId);
  const isConnecting = voiceState.status === 'connecting';
  const activeSpeakers = (voiceState.participants || []).filter(
    (p) => p.speaking && !p.muted && !p.deafened
  );
  const [durationText, setDurationText] = useState('00:00');

  useEffect(() => {
    if (!isConnected || !voiceState.connectedAt) {
      setDurationText('00:00');
      return undefined;
    }
    setDurationText(formatCallDuration(voiceState.connectedAt));
    const timer = setInterval(() => {
      setDurationText(formatCallDuration(voiceState.connectedAt));
    }, 1000);
    return () => clearInterval(timer);
  }, [isConnected, voiceState.connectedAt]);

  // Spacebar Push-to-Talk shortcut when connected in PTT mode (ignored when typing in inputs)
  useEffect(() => {
    if (!isConnected || !voiceState.pttMode) return undefined;

    const isEditable = (target) => {
      if (!target) return false;
      const tag = (target.tagName || '').toUpperCase();
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };

    const handleKeyDown = (e) => {
      if (e.code === 'Space' && !e.repeat && !isEditable(e.target)) {
        e.preventDefault();
        onSetPttActive(true);
      }
    };
    const handleKeyUp = (e) => {
      if (e.code === 'Space') {
        if (!isEditable(e.target)) {
          e.preventDefault();
        }
        onSetPttActive(false);
      }
    };
    const handleBlur = () => onSetPttActive(false);

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [isConnected, voiceState.pttMode, onSetPttActive]);

  const effectiveMuted =
    voiceState.deafened || voiceState.muted || (voiceState.pttMode && !voiceState.pttActive);
  const locallyMutedSet = new Set(voiceState.locallyMutedPeers || []);

  // Minimized floating voice HUD when connected and drawer is closed
  if (!isOpen) {
    if (!isConnected && !isConnecting) return null;

    return (
      <div
        className="fixed bottom-16 left-3 right-3 z-[960] flex items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-white/95 px-3 py-2 shadow-xl shadow-slate-900/10 backdrop-blur sm:bottom-4 sm:left-auto sm:right-4 sm:max-w-[calc(100vw-2rem)]"
        style={{ marginBottom: 'env(safe-area-inset-bottom)' }}
      >
        <button
          type="button"
          onClick={onOpen}
          className="flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden text-left"
          title="Expand Live Voice Panel"
        >
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#16A34A] opacity-75" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#16A34A]" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-bold text-slate-900">
              {isConnecting ? 'Connecting Live Voice...' : voiceState.roomName}
            </div>
            <div className="truncate text-[10px] font-semibold text-emerald-700">
              {activeSpeakers.length > 0
                ? `${activeSpeakers.map((s) => String(s?.name || 'User').split(' ')[0]).join(', ')} speaking`
                : `${voiceState.participants.length} live · ${durationText}`}
            </div>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          {voiceState.autoplayBlocked && (
            <button
              type="button"
              onClick={onResumeAudio}
              className="rounded-xl border border-amber-300 bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-800 hover:bg-amber-100"
              title="Browser paused remote voice audio"
            >
              Enable Audio
            </button>
          )}
          <div className="h-6 w-px bg-slate-200" />

          {voiceState.pttMode ? (
            <button
              type="button"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture?.(e.pointerId);
                onSetPttActive(true);
              }}
              onPointerUp={() => onSetPttActive(false)}
              onPointerCancel={() => onSetPttActive(false)}
              onContextMenu={(e) => e.preventDefault()}
              className={`inline-flex touch-none items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-bold transition select-none ${
                voiceState.pttActive
                  ? 'bg-[#16A34A] text-white shadow-md shadow-emerald-600/25'
                  : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
              title="Hold to Talk (or hold Spacebar)"
            >
              <Mic className="h-3.5 w-3.5" />
              PTT
            </button>
          ) : (
            <button
              type="button"
              onClick={onToggleMute}
              className={`rounded-xl p-2 transition ${
                effectiveMuted
                  ? 'bg-red-50 text-red-600 ring-1 ring-red-200 hover:bg-red-100'
                  : 'bg-emerald-50 text-[#16A34A] ring-1 ring-emerald-200 hover:bg-emerald-100'
              }`}
              title={effectiveMuted ? 'Unmute Mic' : 'Mute Mic'}
            >
              {effectiveMuted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleDeafen}
            className={`rounded-xl p-2 transition ${
              voiceState.deafened
                ? 'bg-red-50 text-red-600 ring-1 ring-red-200 hover:bg-red-100'
                : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
            title={voiceState.deafened ? 'Undeafen' : 'Deafen (mute all audio)'}
          >
            {voiceState.deafened ? (
              <HeadphoneOff className="h-3.5 w-3.5" />
            ) : (
              <Headphones className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={onOpen}
            className="rounded-xl border border-slate-200 bg-slate-50 p-2 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
            title="Open Live Voice Panel"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onLeaveRoom}
            className="rounded-xl bg-red-600 p-2 text-white transition hover:bg-red-500"
            title="Disconnect Voice"
          >
            <PhoneOff className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-y-0 right-0 z-[1050] flex w-full flex-col border-l border-slate-200 bg-[#F6F8F6] shadow-2xl shadow-slate-900/15 sm:max-w-md">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-200/90 bg-white px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-[#16A34A]">
            <Headphones className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold text-slate-900">Live Voice Channels</h2>
            <p className="truncate text-[11px] font-medium text-slate-500">
              Real-time full-duplex team &amp; operations audio
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onRefreshRooms}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-800"
            title="Refresh Voice Channels"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-800"
            title={isConnected ? 'Minimize to Floating HUD' : 'Close'}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Error Banner */}
      {voiceState.error && (
        <div className="flex items-center justify-between gap-2 border-b border-red-200 bg-red-50 px-4 py-2 text-xs font-medium text-red-700">
          <span className="flex-1">{voiceState.error}</span>
          <div className="flex items-center gap-1.5">
            {!isConnected && voiceState.lastRoomId && socketConnected && (
              <button
                type="button"
                onClick={() => onJoinRoom(voiceState.lastRoomId)}
                className="rounded-lg bg-[#16A34A] px-2.5 py-0.5 text-[11px] font-bold text-white hover:bg-[#15803D]"
              >
                Rejoin
              </button>
            )}
            <button
              type="button"
              onClick={onClearError}
              className="rounded p-0.5 text-red-500 hover:bg-red-100 hover:text-red-800"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Browser Autoplay Recovery Banner */}
      {isConnected && voiceState.autoplayBlocked && (
        <div className="flex items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-800">
          <span>Browser paused remote voice playback.</span>
          <button
            type="button"
            onClick={onResumeAudio}
            className="rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-amber-600"
          >
            Enable Audio
          </button>
        </div>
      )}

      {/* Body */}
      <div className="safe-pb flex-1 space-y-4 overflow-y-auto p-3.5 sm:p-4">
        {/* Active Connected Voice Stage */}
        {(isConnected || isConnecting) && (
          <div className="rounded-2xl border border-emerald-200 bg-[#F3FAF2] p-3.5 shadow-sm">
            <div className="flex items-center justify-between gap-2 border-b border-emerald-200/80 pb-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-[#16A34A]" />
                  {isConnecting ? 'Connecting Live Audio...' : `Voice Connected · ${durationText}`}
                </div>
                <div className="mt-0.5 truncate text-sm font-extrabold text-slate-900">
                  {voiceState.roomName || 'Voice Channel'}
                </div>
              </div>
              <span className="rounded-full border border-emerald-200 bg-white px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                {voiceState.participants.length} live
              </span>
            </div>

            {/* Live Participants Grid */}
            <div className="mt-3 grid grid-cols-2 gap-2.5">
              {(voiceState.participants || []).map((p) => {
                const isSelf = p.socketId === voiceState.selfSocketId || p.userId === currentUserId;
                const peerConn = voiceState.peerStates?.[p.socketId];
                const isLocallyMuted = locallyMutedSet.has(p.socketId);
                const isSpeaking = Boolean(p.speaking) && !p.muted && !p.deafened && !isLocallyMuted;

                return (
                  <div
                    key={p.socketId}
                    className={`relative flex flex-col items-center rounded-xl border p-3 transition ${
                      isSpeaking
                        ? 'border-[#16A34A] bg-white shadow-md shadow-emerald-600/15'
                        : 'border-slate-200/90 bg-white/90'
                    }`}
                  >
                    {!isSelf && (
                      <button
                        type="button"
                        onClick={() => onTogglePeerLocalMute(p.socketId)}
                        className={`absolute right-2 top-2 rounded-lg p-1 transition ${
                          isLocallyMuted
                            ? 'bg-red-50 text-red-600'
                            : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                        }`}
                        title={
                          isLocallyMuted
                            ? `Unmute ${p.name} locally`
                            : `Mute ${p.name} for yourself`
                        }
                      >
                        {isLocallyMuted ? (
                          <VolumeX className="h-3 w-3" />
                        ) : (
                          <Volume2 className="h-3 w-3" />
                        )}
                      </button>
                    )}

                    <div
                      className={`relative flex h-12 w-12 items-center justify-center rounded-full text-sm font-extrabold transition ${
                        isSpeaking
                          ? 'bg-[#16A34A] text-white ring-4 ring-emerald-400/35'
                          : 'bg-emerald-50 text-emerald-800 ring-2 ring-slate-200'
                      }`}
                    >
                      <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-full">
                        {p.avatarUrl ? (
                          <img
                            src={p.avatarUrl}
                            alt={p.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          getInitials(p.name)
                        )}
                      </div>
                      {isSpeaking && (
                        <span className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[#16A34A] text-white ring-2 ring-white">
                          <Volume2 className="h-2.5 w-2.5" />
                        </span>
                      )}
                      {!isSpeaking && (p.deafened || p.muted) && (
                        <span className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-white ring-2 ring-white">
                          {p.deafened ? (
                            <HeadphoneOff className="h-2.5 w-2.5" />
                          ) : (
                            <MicOff className="h-2.5 w-2.5" />
                          )}
                        </span>
                      )}
                    </div>

                    <div className="mt-2 max-w-full truncate text-xs font-bold text-slate-900">
                      {p.name} {isSelf ? '(You)' : ''}
                    </div>
                    {isSpeaking && (
                      <div className="mt-1 inline-flex items-center gap-1.5 text-[10px] font-bold text-emerald-700">
                        <span className="inline-flex items-center gap-[2px]">
                          <span className="voice-wave-bar" />
                          <span className="voice-wave-bar" />
                          <span className="voice-wave-bar" />
                        </span>
                        Speaking
                      </div>
                    )}
                    <div className="mt-1 flex items-center gap-1">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase ${roleBadgeClass(
                          p.role
                        )}`}
                      >
                        {p.role}
                      </span>
                      {!isSelf && peerConn && peerConn !== 'connected' && (
                        <span className="text-[9px] font-semibold text-amber-600">
                          {peerConn === 'failed' ? 'retrying' : 'linking'}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Mic Mode Toggle: Open Mic vs Push-to-Talk */}
            <div className="mt-3 flex items-center justify-between rounded-xl border border-emerald-200/80 bg-white p-1">
              <button
                type="button"
                onClick={() => onTogglePttMode(false)}
                className={`flex-1 rounded-lg py-1.5 text-[11px] font-bold transition ${
                  !voiceState.pttMode
                    ? 'bg-[#16A34A] text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Open Mic
              </button>
              <button
                type="button"
                onClick={() => onTogglePttMode(true)}
                className={`flex-1 rounded-lg py-1.5 text-[11px] font-bold transition ${
                  voiceState.pttMode
                    ? 'bg-[#C2571A] text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Push-to-Talk<span className="hidden sm:inline"> (Space)</span>
              </button>
            </div>

            {/* Hold-to-Talk Big Button when PTT mode enabled */}
            {voiceState.pttMode && (
              <button
                type="button"
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture?.(e.pointerId);
                  onSetPttActive(true);
                }}
                onPointerUp={() => onSetPttActive(false)}
                onPointerCancel={() => onSetPttActive(false)}
                onContextMenu={(e) => e.preventDefault()}
                className={`mt-2.5 flex w-full touch-none items-center justify-center gap-2 rounded-xl py-3 text-xs font-extrabold uppercase tracking-wide transition select-none ${
                  voiceState.pttActive
                    ? 'bg-[#16A34A] text-white shadow-lg shadow-emerald-600/25'
                    : 'border border-orange-200 bg-orange-50 text-[#C2571A] hover:bg-orange-100'
                }`}
              >
                <Mic className="h-4 w-4" />
                {voiceState.pttActive ? 'Transmitting Live...' : 'Hold to Talk (or Hold Spacebar)'}
              </button>
            )}

            {/* Primary Controls */}
            <div className={`mt-3 grid gap-2 ${voiceState.pttMode ? 'grid-cols-2' : 'grid-cols-3'}`}>
              {!voiceState.pttMode && (
                <button
                  type="button"
                  onClick={onToggleMute}
                  className={`flex items-center justify-center gap-1 rounded-xl border px-1.5 py-2.5 text-[11px] font-bold transition sm:gap-1.5 sm:text-xs ${
                    effectiveMuted
                      ? 'border-red-200 bg-red-50 text-red-600 hover:bg-red-100'
                      : 'border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50'
                  }`}
                >
                  {effectiveMuted ? <MicOff className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" /> : <Mic className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />}
                  <span className="truncate">{effectiveMuted ? 'Muted' : 'Mic On'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={onToggleDeafen}
                className={`flex items-center justify-center gap-1 rounded-xl border px-1.5 py-2.5 text-[11px] font-bold transition sm:gap-1.5 sm:text-xs ${
                  voiceState.deafened
                    ? 'border-red-200 bg-red-50 text-red-600 hover:bg-red-100'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {voiceState.deafened ? (
                  <HeadphoneOff className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
                ) : (
                  <Headphones className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
                )}
                <span className="truncate">{voiceState.deafened ? 'Deafened' : 'Audio On'}</span>
              </button>

              <button
                type="button"
                onClick={onLeaveRoom}
                className="flex items-center justify-center gap-1 rounded-xl bg-red-600 px-1.5 py-2.5 text-[11px] font-bold text-white shadow-sm transition hover:bg-red-500 sm:gap-1.5 sm:text-xs"
              >
                <PhoneOff className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
                <span className="truncate">Leave</span>
              </button>
            </div>
          </div>
        )}

        {/* Voice Channels Directory */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Voice Channels
            </span>
            <span className="text-[10px] font-semibold text-slate-400">
              {socketConnected ? 'Low-latency Live Audio' : 'Socket Offline'}
            </span>
          </div>

          <div className="space-y-2.5">
            {(rooms || []).map((room) => {
              const joinedThis = voiceState.roomId === room.roomId;
              const members = room.participants || [];
              const isLobby = room.type === 'lobby';

              return (
                <div
                  key={room.roomId}
                  className={`rounded-2xl border p-3.5 transition ${
                    joinedThis
                      ? 'border-[#16A34A] bg-[#F3FAF2] shadow-sm'
                      : 'border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-emerald-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                          isLobby
                            ? 'bg-orange-50 text-[#C2571A] ring-1 ring-orange-200/80'
                            : 'bg-sky-50 text-sky-600 ring-1 ring-sky-200/80'
                        }`}
                      >
                        {isLobby ? <Radio className="h-4 w-4" /> : <Shield className="h-4 w-4" />}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-slate-900">{room.name}</div>
                        <div className="truncate text-[11px] text-slate-500">{room.subtitle}</div>
                      </div>
                    </div>

                    {joinedThis ? (
                      <span className="shrink-0 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700">
                        Joined
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!socketConnected || isConnecting}
                        onClick={() => onJoinRoom(room.roomId)}
                        className="shrink-0 rounded-xl bg-[#16A34A] px-3.5 py-1.5 text-xs font-bold text-white shadow-sm shadow-emerald-600/20 transition hover:bg-[#15803D] disabled:opacity-50"
                      >
                        Join
                      </button>
                    )}
                  </div>

                  {/* Live members preview inside this voice channel */}
                  {members.length > 0 ? (
                    <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2">
                      {members.map((m) => (
                        <span
                          key={m.socketId}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                            m.speaking
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                              : 'border-slate-200 bg-slate-50 text-slate-700'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              m.speaking
                                ? 'bg-[#16A34A] animate-ping'
                                : m.muted
                                  ? 'bg-red-500'
                                  : 'bg-[#16A34A]'
                            }`}
                          />
                          {m.name}
                          {m.muted && <MicOff className="h-2.5 w-2.5 text-red-500" />}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-400">
                      <Users className="h-3 w-3" />
                      Empty channel — click Join to start live voice
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
