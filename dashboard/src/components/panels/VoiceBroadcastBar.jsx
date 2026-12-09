import React, { useEffect, useRef, useState } from 'react';
import {
  Megaphone,
  Mic,
  Play,
  Radio,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { apiRequest } from '../../api/client';
import { getSocket } from '../../api/socket';
import {
  formatVoiceDuration,
  playWalkieChirp,
  startWebVoiceRecording,
  stopAutoPlayingVoice,
  autoPlayVoiceUrl,
} from '../../utils/voiceRecorder';

export default function VoiceBroadcastBar({
  userRole,
  agentCount,
  hasSidebar = true,
  hideBroadcastDock = false,
  topPosition = false,
  walkieAutoPlay,
  onToggleAutoPlay,
  activeSpeaker,
  nowPlayingVoice,
  onClearNowPlaying,
  onManualPlayStarted,
  onOpenSenderChat,
}) {
  const [recording, setRecording] = useState(false);
  const [sending, setSending] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const recorderRef = useRef(null);
  const timerRef = useRef(null);
  const isMountedRef = useRef(true);
  const isStartingRef = useRef(false);
  const isSendingRef = useRef(false);
  const wasTalkingRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = null;
      if (recorderRef.current) {
        recorderRef.current.cancel();
        recorderRef.current = null;
      }
      if (wasTalkingRef.current) {
        wasTalkingRef.current = false;
        getSocket()?.emit('voice:talking_stop', { isBroadcast: true });
      }
    };
  }, []);

  useEffect(() => {
    if (!statusMsg) return undefined;
    const t = setTimeout(() => setStatusMsg(''), 4000);
    return () => clearTimeout(t);
  }, [statusMsg]);

  async function handleStartBroadcast() {
    if (recording || sending || isStartingRef.current || isSendingRef.current) return;
    isStartingRef.current = true;
    setErrorMsg('');
    try {
      const rec = await startWebVoiceRecording();
      if (!isMountedRef.current) {
        rec.cancel();
        return;
      }
      recorderRef.current = rec;
      wasTalkingRef.current = true;
      setRecording(true);
      setElapsedSec(0);
      playWalkieChirp('out');
      getSocket()?.emit('voice:talking_start', { isBroadcast: true });

      timerRef.current = setInterval(() => {
        setElapsedSec((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      if (isMountedRef.current) {
        setErrorMsg(err.message || 'Microphone access failed');
      }
    } finally {
      isStartingRef.current = false;
    }
  }

  function handleCancelBroadcast() {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    if (recorderRef.current) {
      recorderRef.current.cancel();
      recorderRef.current = null;
    }
    if (wasTalkingRef.current) {
      wasTalkingRef.current = false;
      getSocket()?.emit('voice:talking_stop', { isBroadcast: true });
    }
    setRecording(false);
    setElapsedSec(0);
  }

  async function handleStopAndSend() {
    const rec = recorderRef.current;
    if (!rec || isSendingRef.current) return;
    recorderRef.current = null;
    isSendingRef.current = true;

    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    if (wasTalkingRef.current) {
      wasTalkingRef.current = false;
      getSocket()?.emit('voice:talking_stop', { isBroadcast: true });
    }

    setRecording(false);
    setSending(true);
    setErrorMsg('');

    try {
      const result = await rec.stop();
      if (!result || !result.blob || result.blob.size < 200) {
        if (isMountedRef.current) {
          setErrorMsg('Recording too short. Hold/record for at least 1 second.');
        }
        return;
      }

      const ext = result.mimeType.includes('mp4')
        ? 'm4a'
        : result.mimeType.includes('ogg')
          ? 'ogg'
          : 'webm';
      const formData = new FormData();
      formData.append('audio', result.blob, `broadcast.${ext}`);
      formData.append('durationSec', String(result.durationSec));

      const res = await apiRequest('/api/messages/voice-broadcast', {
        method: 'POST',
        body: formData,
      });

      if (isMountedRef.current) {
        const count = res.broadcast?.recipientCount || 0;
        setStatusMsg(`Broadcast sent to ${count} agent${count === 1 ? '' : 's'}`);
      }
    } catch (err) {
      if (isMountedRef.current) {
        setErrorMsg(err.message || 'Voice broadcast failed');
      }
    } finally {
      isSendingRef.current = false;
      if (isMountedRef.current) {
        setSending(false);
        setElapsedSec(0);
      }
    }
  }

  useEffect(() => {
    if (recording && elapsedSec >= 120) {
      handleStopAndSend();
    }
  }, [recording, elapsedSec]);

  return (
    <div
      className={`pointer-events-none fixed z-[950] flex max-w-[calc(100vw-1.5rem)] flex-col gap-2 sm:max-w-sm ${
        topPosition
          ? 'left-3 top-28 sm:left-4 sm:top-16'
          : 'bottom-3 left-3 sm:bottom-4 sm:left-4'
      } ${hasSidebar ? 'md:left-[336px]' : ''}`}
      style={topPosition ? undefined : { paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      {/* Live "Agent is talking..." Indicator */}
      {activeSpeaker && (
        <div className="pointer-events-auto flex items-center gap-2.5 rounded-2xl border border-emerald-200 bg-white/95 px-3.5 py-2.5 shadow-xl shadow-slate-900/10 backdrop-blur">
          <span className="relative flex h-3 w-3 shrink-0">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#16A34A] opacity-75" />
            <span className="relative inline-flex h-3 w-3 rounded-full bg-[#16A34A]" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-bold text-emerald-800">
              {activeSpeaker.fromName} is talking...
            </div>
            <div className="text-[10px] font-medium text-slate-500">
              Live Walkie-Talkie transmission
            </div>
          </div>
          <Radio className="h-4 w-4 shrink-0 text-[#16A34A]" />
        </div>
      )}

      {/* Incoming Auto-Playing Voice Banner */}
      {nowPlayingVoice && (
        <div className="pointer-events-auto flex items-center gap-2.5 rounded-2xl border border-blue-200 bg-white/95 px-3.5 py-2.5 shadow-xl shadow-slate-900/10 backdrop-blur">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-600 ring-1 ring-blue-200">
            <Volume2 className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-bold text-slate-900">
              Voice from {nowPlayingVoice.senderName || 'Field Agent'}
            </div>
            <div className="text-[10px] font-medium text-blue-600">
              {nowPlayingVoice.blocked
                ? 'Browser blocked autoplay — tap Play'
                : `Playing (${formatVoiceDuration(nowPlayingVoice.audioDurationSec)})`}
            </div>
          </div>
          {nowPlayingVoice.blocked && (
            <button
              type="button"
              onClick={async () => {
                const clipId = nowPlayingVoice._id;
                const res = await autoPlayVoiceUrl(nowPlayingVoice.audioUrl, () =>
                  onClearNowPlaying(clipId)
                );
                if (res?.ok && onManualPlayStarted) onManualPlayStarted();
              }}
              className="rounded-lg bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-blue-500"
            >
              <Play className="inline h-3 w-3" /> Play
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenSenderChat(nowPlayingVoice.senderId)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
          >
            Reply
          </button>
          <button
            type="button"
            onClick={() => {
              stopAutoPlayingVoice();
              onClearNowPlaying(nowPlayingVoice._id);
            }}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            title="Dismiss"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Feedback messages */}
      {statusMsg && (
        <div className="pointer-events-auto rounded-xl border border-emerald-200 bg-[#F3FAF2] px-3 py-1.5 text-[11px] font-semibold text-emerald-800 shadow-md">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div className="pointer-events-auto flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-1.5 text-[11px] font-semibold text-red-700 shadow-md">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg('')}>
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Walkie-Talkie Broadcast Dock */}
      {!hideBroadcastDock && (
      <div className="pointer-events-auto flex items-center gap-1.5 rounded-2xl border border-slate-200/90 bg-white/95 p-1.5 shadow-xl shadow-slate-900/10 backdrop-blur-md">
        {recording ? (
          <>
            <div className="flex items-center gap-2 px-2.5">
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" />
              <span className="font-mono text-xs font-bold text-red-600">
                {formatVoiceDuration(elapsedSec)}
              </span>
              <span className="text-[11px] font-medium text-slate-600">Live to Team...</span>
            </div>
            <button
              type="button"
              onClick={handleCancelBroadcast}
              className="rounded-xl p-2 text-slate-400 transition hover:bg-slate-100 hover:text-red-600"
              title="Cancel broadcast"
            >
              <Trash2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleStopAndSend}
              className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-red-500"
            >
              <Square className="h-3 w-3 fill-current" />
              Send
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={sending || agentCount === 0}
              onClick={handleStartBroadcast}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#16A34A] px-3 py-1.5 text-xs font-bold text-white shadow-sm shadow-emerald-600/20 transition hover:bg-[#15803D] disabled:opacity-50"
              title={
                userRole === 'admin'
                  ? 'Record & broadcast live voice to all active agents'
                  : 'Record & broadcast live voice to your assigned team'
              }
            >
              {sending ? (
                <>
                  <Mic className="h-3.5 w-3.5 animate-pulse" />
                  Sending...
                </>
              ) : (
                <>
                  <Megaphone className="h-3.5 w-3.5" />
                  {userRole === 'admin' ? 'Broadcast All' : 'Team Radio'}
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onToggleAutoPlay}
              className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                walkieAutoPlay
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                  : 'border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100 hover:text-slate-800'
              }`}
              title={
                walkieAutoPlay
                  ? 'Walkie-Talkie Auto-Play is ON (incoming voice plays automatically)'
                  : 'Walkie-Talkie Auto-Play is MUTED'
              }
            >
              {walkieAutoPlay ? (
                <Volume2 className="h-3.5 w-3.5" />
              ) : (
                <VolumeX className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">{walkieAutoPlay ? 'Radio ON' : 'Muted'}</span>
            </button>
          </>
        )}
      </div>
      )}
    </div>
  );
}
