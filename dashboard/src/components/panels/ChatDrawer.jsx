import React, { useEffect, useRef, useState } from 'react';
import {
  Megaphone,
  MessageSquare,
  Mic,
  Pause,
  Play,
  Send,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { apiRequest } from '../../api/client';
import { getSocket } from '../../api/socket';
import { formatTimeIST } from '../../utils/formatters';
import {
  formatVoiceDuration,
  playWalkieChirp,
  registerVoiceStopHandler,
  startWebVoiceRecording,
  stopAutoPlayingVoice,
} from '../../utils/voiceRecorder';

let activeBubbleAudioEl = null;

function stopActiveBubbleAudio() {
  if (activeBubbleAudioEl) {
    try {
      activeBubbleAudioEl.pause();
    } catch {
      // ignore
    }
    activeBubbleAudioEl = null;
  }
}

registerVoiceStopHandler(stopActiveBubbleAudio);

function VoiceBubblePlayer({ msg, isMine }) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    return () => {
      const el = audioRef.current;
      if (el) {
        try {
          el.pause();
        } catch {
          // ignore
        }
        if (activeBubbleAudioEl === el) {
          activeBubbleAudioEl = null;
        }
      }
    };
  }, []);

  function togglePlay() {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      if (activeBubbleAudioEl === el) activeBubbleAudioEl = null;
    } else {
      stopAutoPlayingVoice();
      if (activeBubbleAudioEl && activeBubbleAudioEl !== el) {
        activeBubbleAudioEl.pause();
      }
      activeBubbleAudioEl = el;
      el.play().catch(() => {
        if (activeBubbleAudioEl === el) activeBubbleAudioEl = null;
      });
    }
  }

  return (
    <div className="min-w-[190px]">
      {msg.isBroadcast && (
        <div
          className={`mb-1 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider ${
            isMine ? 'bg-white/20 text-white' : 'bg-orange-50 text-[#C2571A] ring-1 ring-orange-200'
          }`}
        >
          <Megaphone className="h-2.5 w-2.5" />
          Team Broadcast
        </div>
      )}

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={togglePlay}
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition ${
            isMine
              ? 'bg-white/20 text-white hover:bg-white/30'
              : 'bg-[#16A34A] text-white hover:bg-[#15803D]'
          }`}
          title={playing ? 'Pause voice note' : 'Play voice note'}
        >
          {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 ml-0.5" />}
        </button>

        <div className="flex-1">
          <div
            className={`h-1.5 w-full overflow-hidden rounded-full ${
              isMine ? 'bg-white/25' : 'bg-slate-200'
            }`}
          >
            <div
              className={`h-full rounded-full transition-all ${
                isMine ? 'bg-white' : 'bg-[#16A34A]'
              }`}
              style={{ width: `${Math.min(100, progress)}%` }}
            />
          </div>
          <div
            className={`mt-1 flex items-center justify-between text-[10px] ${
              isMine ? 'text-emerald-100' : 'text-slate-500'
            }`}
          >
            <span>Voice Note</span>
            <span className="font-mono">{formatVoiceDuration(msg.audioDurationSec)}</span>
          </div>
        </div>
      </div>

      <audio
        ref={audioRef}
        src={msg.audioUrl}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setProgress(0);
          if (activeBubbleAudioEl === audioRef.current) {
            activeBubbleAudioEl = null;
          }
        }}
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          if (el.duration && Number.isFinite(el.duration)) {
            setProgress((el.currentTime / el.duration) * 100);
          }
        }}
        className="hidden"
      />
    </div>
  );
}

export default function ChatDrawer({
  isOpen,
  peerAgent,
  currentUser,
  socketConnected = true,
  peerIsTalking,
  walkieAutoPlay,
  onToggleAutoPlay,
  onClose,
}) {
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [sendingVoice, setSendingVoice] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [voiceError, setVoiceError] = useState('');

  const bottomRef = useRef(null);
  const recorderRef = useRef(null);
  const timerRef = useRef(null);
  const sessionTokenRef = useRef(0);
  const isStartingVoiceRef = useRef(false);
  const isSendingVoiceRef = useRef(false);
  const talkingPeerRef = useRef(null);

  useEffect(() => {
    if (!isOpen || !peerAgent?.agentId) return undefined;
    let cancelled = false;
    setMessages([]);
    setLoading(true);
    setVoiceError('');
    apiRequest(`/api/messages/${peerAgent.agentId}`)
      .then((data) => {
        if (cancelled) return;
        const fetched = Array.isArray(data.messages) ? data.messages : [];
        setMessages((prev) => {
          if (prev.length === 0) return fetched;
          const byId = new Map();
          for (const m of fetched) byId.set(m._id, m);
          for (const m of prev) byId.set(m._id, m);
          return Array.from(byId.values()).sort(
            (a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()
          );
        });
      })
      .catch(() => {
        if (!cancelled) setMessages((prev) => prev);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, peerAgent?.agentId]);

  // Direct Socket.io chat:message subscription avoids React batching drops during Team Broadcasts
  useEffect(() => {
    if (!isOpen || !peerAgent?.agentId) return undefined;
    const socket = getSocket();
    if (!socket) return undefined;
    const targetId = peerAgent.agentId;

    const handleSocketMsg = (msg) => {
      if (!msg?._id) return;
      if (msg.senderId !== targetId && msg.recipientId !== targetId) return;
      setMessages((prev) => {
        if (prev.some((m) => m._id === msg._id)) return prev;
        return [...prev, msg];
      });
      if (msg.senderId === targetId) {
        apiRequest(`/api/messages/${targetId}/read`, { method: 'PATCH' }).catch(() => {});
      }
    };

    socket.on('chat:message', handleSocketMsg);
    return () => {
      socket.off('chat:message', handleSocketMsg);
    };
  }, [isOpen, peerAgent?.agentId, socketConnected]);

  useEffect(() => {
    sessionTokenRef.current += 1;
    setText('');
    return () => {
      sessionTokenRef.current += 1;
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = null;
      if (recorderRef.current) {
        recorderRef.current.cancel();
        recorderRef.current = null;
      }
      if (talkingPeerRef.current) {
        getSocket()?.emit('voice:talking_stop', { peerId: talkingPeerRef.current });
        talkingPeerRef.current = null;
      }
      setRecording(false);
      setSendingVoice(false);
      setElapsedSec(0);
      stopActiveBubbleAudio();
    };
  }, [peerAgent?.agentId, isOpen]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, peerIsTalking]);

  async function handleStartVoice() {
    if (!peerAgent?.agentId || recording || sendingVoice || isStartingVoiceRef.current || isSendingVoiceRef.current) {
      return;
    }
    const startToken = sessionTokenRef.current;
    const targetPeerId = peerAgent.agentId;
    isStartingVoiceRef.current = true;
    setVoiceError('');

    try {
      const rec = await startWebVoiceRecording();
      if (sessionTokenRef.current !== startToken) {
        rec.cancel();
        return;
      }
      recorderRef.current = rec;
      talkingPeerRef.current = targetPeerId;
      setRecording(true);
      setElapsedSec(0);
      playWalkieChirp('out');
      getSocket()?.emit('voice:talking_start', { peerId: targetPeerId });

      timerRef.current = setInterval(() => {
        setElapsedSec((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      if (sessionTokenRef.current === startToken) {
        setVoiceError(err.message || 'Could not access microphone');
      }
    } finally {
      isStartingVoiceRef.current = false;
    }
  }

  function handleCancelVoice() {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    if (recorderRef.current) {
      recorderRef.current.cancel();
      recorderRef.current = null;
    }
    if (talkingPeerRef.current) {
      getSocket()?.emit('voice:talking_stop', { peerId: talkingPeerRef.current });
      talkingPeerRef.current = null;
    }
    setRecording(false);
    setElapsedSec(0);
  }

  async function handleStopAndSendVoice() {
    const rec = recorderRef.current;
    if (!rec || !peerAgent?.agentId || isSendingVoiceRef.current) return;
    recorderRef.current = null;
    isSendingVoiceRef.current = true;
    const startToken = sessionTokenRef.current;
    const targetPeerId = peerAgent.agentId;

    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    if (talkingPeerRef.current) {
      getSocket()?.emit('voice:talking_stop', { peerId: talkingPeerRef.current });
      talkingPeerRef.current = null;
    }

    setRecording(false);
    setSendingVoice(true);
    setVoiceError('');

    try {
      const result = await rec.stop();
      if (!result || !result.blob || result.blob.size < 200) {
        if (sessionTokenRef.current === startToken) {
          setVoiceError('Recording too short. Try speaking for at least 1 second.');
        }
        return;
      }

      const ext = result.mimeType.includes('mp4')
        ? 'm4a'
        : result.mimeType.includes('ogg')
          ? 'ogg'
          : 'webm';
      const formData = new FormData();
      formData.append('audio', result.blob, `voice.${ext}`);
      formData.append('recipientId', targetPeerId);
      formData.append('durationSec', String(result.durationSec));

      const data = await apiRequest('/api/messages/voice', {
        method: 'POST',
        body: formData,
      });

      if (sessionTokenRef.current === startToken) {
        setMessages((prev) => {
          if (prev.some((m) => m._id === data.message._id)) return prev;
          return [...prev, data.message];
        });
      }
    } catch (err) {
      if (sessionTokenRef.current === startToken) {
        setVoiceError(err.message || 'Failed to send voice message');
      }
    } finally {
      isSendingVoiceRef.current = false;
      setSendingVoice(false);
      if (sessionTokenRef.current === startToken) {
        setElapsedSec(0);
      }
    }
  }

  useEffect(() => {
    if (recording && elapsedSec >= 120) {
      handleStopAndSendVoice();
    }
  }, [recording, elapsedSec]);

  if (!isOpen || !peerAgent) return null;

  async function handleSend(e) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    const startToken = sessionTokenRef.current;
    const targetPeerId = peerAgent.agentId;
    setSending(true);
    setVoiceError('');
    setText('');
    try {
      const data = await apiRequest('/api/messages', {
        method: 'POST',
        body: { recipientId: targetPeerId, text: trimmed },
      });
      if (sessionTokenRef.current === startToken) {
        setMessages((prev) => {
          if (prev.some((m) => m._id === data.message._id)) return prev;
          return [...prev, data.message];
        });
      }
    } catch (err) {
      if (sessionTokenRef.current === startToken) {
        setText(trimmed);
        setVoiceError(err.message || 'Failed to send message');
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="fixed inset-y-0 right-0 z-[1100] flex w-full flex-col border-l border-slate-200 bg-white shadow-2xl shadow-slate-900/15 sm:max-w-sm">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200/90 bg-white px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-emerald-200 bg-emerald-50 text-[#16A34A]">
            {peerAgent.avatarUrl ? (
              <img
                src={peerAgent.avatarUrl}
                alt={peerAgent.name}
                className="h-full w-full object-cover"
              />
            ) : (
              <MessageSquare className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
              <span className="truncate">{peerAgent.name}</span>
              {peerAgent.role === 'guider' && (
                <span className="shrink-0 rounded-md border border-orange-200 bg-orange-50 px-1.5 py-0.5 text-[9px] font-bold uppercase text-[#C2571A]">
                  Guider
                </span>
              )}
              {peerAgent.role === 'admin' && (
                <span className="shrink-0 rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[9px] font-bold uppercase text-sky-700">
                  Admin
                </span>
              )}
            </h3>
            <p className="truncate text-[11px] font-medium text-slate-500">
              {peerAgent.phone ||
                peerAgent.employeeCode ||
                (peerAgent.role === 'admin'
                  ? 'Operations Admin'
                  : peerAgent.role === 'guider'
                    ? 'Team Guider'
                    : 'Field Agent')}{' '}
              · Chat &amp; Radio
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onToggleAutoPlay}
            className={`rounded-lg p-1.5 transition ${
              walkieAutoPlay
                ? 'bg-emerald-50 text-[#16A34A] hover:bg-emerald-100'
                : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
            }`}
            title={walkieAutoPlay ? 'Walkie-Talkie Auto-Play ON' : 'Walkie-Talkie Auto-Play Muted'}
          >
            {walkieAutoPlay ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => {
              handleCancelVoice();
              onClose();
            }}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Live "Agent is talking" bar inside chat */}
      {peerIsTalking && (
        <div className="flex items-center gap-2 border-b border-emerald-200 bg-[#F3FAF2] px-4 py-2 text-xs font-semibold text-emerald-800">
          <span className="h-2 w-2 animate-ping rounded-full bg-[#16A34A]" />
          {peerAgent.name} is speaking live...
        </div>
      )}

      <div className="flex-1 space-y-2.5 overflow-y-auto bg-[#F6F8F6] p-4">
        {loading ? (
          <div className="py-8 text-center text-xs text-slate-500">Loading chat history...</div>
        ) : messages.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
            No messages yet. Type a message or tap the mic to send live voice to {peerAgent.name}.
          </div>
        ) : (
          messages.map((msg) => {
            const isMine = msg.senderId === currentUser.id;
            const isVoice = msg.type === 'voice' && Boolean(msg.audioUrl);
            const senderLabel = isMine
              ? `You${currentUser.name ? ` (${currentUser.name})` : ''}`
              : msg.senderName ||
                (msg.senderId === peerAgent.agentId ? peerAgent.name : 'Admin');
            return (
              <div key={msg._id} className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed shadow-sm ${
                    isMine
                      ? 'rounded-br-sm bg-[#16A34A] text-white font-medium shadow-emerald-600/15'
                      : 'rounded-bl-sm border border-slate-200/90 bg-white text-slate-800'
                  }`}
                >
                  <div
                    className={`mb-0.5 text-[10px] font-bold ${
                      isMine ? 'text-emerald-100' : 'text-[#16A34A]'
                    }`}
                  >
                    {senderLabel}
                  </div>
                  {isVoice ? (
                    <VoiceBubblePlayer msg={msg} isMine={isMine} />
                  ) : (
                    <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                  )}
                  <div
                    className={`mt-1 text-[10px] ${
                      isMine ? 'text-emerald-100' : 'text-slate-400'
                    }`}
                  >
                    {formatTimeIST(msg.createdAt)}
                  </div>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {voiceError && (
        <div className="mx-3 my-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-1.5 text-[11px] font-medium text-red-700">
          {voiceError}
        </div>
      )}

      <form onSubmit={handleSend} className="safe-pb border-t border-slate-200/90 bg-white p-3">
        {recording ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-1.5">
            <div className="flex min-w-0 items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-500" />
              <span className="shrink-0 font-mono text-xs font-bold text-red-600">
                {formatVoiceDuration(elapsedSec)}
              </span>
              <span className="truncate text-[11px] font-medium text-slate-600">
                <span className="hidden min-[380px]:inline">Recording voice...</span>
                <span className="min-[380px]:hidden">Recording...</span>
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={handleCancelVoice}
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white hover:text-red-600"
                title="Cancel recording"
              >
                <Trash2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleStopAndSendVoice}
                className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-red-500"
              >
                <Square className="h-3 w-3 fill-current" />
                Send Voice
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleStartVoice}
              disabled={sendingVoice}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-[#16A34A] transition hover:bg-emerald-100 disabled:opacity-50"
              title="Record live Walkie-Talkie voice message"
            >
              <Mic className={`h-4 w-4 ${sendingVoice ? 'animate-pulse' : ''}`} />
            </button>
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={sendingVoice ? 'Sending voice note...' : 'Message or tap mic to talk...'}
              disabled={sendingVoice}
              className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-[#F6F8F6] px-3.5 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-[#16A34A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/15 disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={sending || sendingVoice || !text.trim()}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#16A34A] text-white shadow-sm shadow-emerald-600/20 transition hover:bg-[#15803D] disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
