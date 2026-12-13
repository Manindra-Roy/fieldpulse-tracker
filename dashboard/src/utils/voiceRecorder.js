/**
 * Browser Walkie-Talkie & Voice Note recorder + radio chirp + auto-play helper.
 */

let sharedAudioEl = null;
const extraStopCallbacks = new Set();

export function registerVoiceStopHandler(fn) {
  if (typeof fn !== 'function') return () => {};
  extraStopCallbacks.add(fn);
  return () => extraStopCallbacks.delete(fn);
}

export function pickSupportedAudioMimeType() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

export function playWalkieChirp(kind = 'in') {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    const now = ctx.currentTime;
    if (kind === 'in') {
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.setValueAtTime(1174, now + 0.055);
    } else {
      osc.frequency.setValueAtTime(740, now);
      osc.frequency.setValueAtTime(520, now + 0.055);
    }

    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.15);
    setTimeout(() => ctx.close().catch(() => {}), 250);
  } catch {
    // Ignore Web Audio restrictions before user gesture
  }
}

export async function startWebVoiceRecording({ onError } = {}) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error(
      'Microphone requires HTTPS or localhost. Open the dashboard via localhost or https://track.jgmindustries.in.'
    );
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const cleanupTracks = () => {
    stream.getTracks().forEach((track) => track.stop());
  };

  let recorder;
  const mimeType = pickSupportedAudioMimeType();
  const chunks = [];
  const startedAt = Date.now();
  let streamError = null;

  try {
    if (typeof MediaRecorder === 'undefined') {
      throw new Error('Voice recording is not supported in this browser.');
    }
    recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    recorder.ondataavailable = (evt) => {
      if (evt.data && evt.data.size > 0) {
        chunks.push(evt.data);
      }
    };
    recorder.onerror = (evt) => {
      streamError = evt?.error || new Error('Voice recording failed');
      cleanupTracks();
      if (typeof onError === 'function') onError(streamError);
    };
    recorder.start(200);
  } catch (err) {
    cleanupTracks();
    throw err;
  }

  return {
    stop() {
      return new Promise((resolve, reject) => {
        if (streamError) {
          cleanupTracks();
          reject(streamError);
          return;
        }
        if (recorder.state === 'inactive') {
          cleanupTracks();
          resolve(null);
          return;
        }
        recorder.onstop = () => {
          cleanupTracks();
          const finalMime = recorder.mimeType || mimeType || 'audio/webm';
          const blob = new Blob(chunks, { type: finalMime });
          const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
          resolve({ blob, mimeType: finalMime, durationSec });
        };
        recorder.onerror = (evt) => {
          cleanupTracks();
          reject(evt.error || new Error('Voice recording failed'));
        };
        recorder.stop();
      });
    },
    cancel() {
      try {
        if (recorder.state !== 'inactive') {
          recorder.onstop = null;
          recorder.stop();
        }
      } finally {
        cleanupTracks();
      }
    },
  };
}

export function stopAutoPlayingVoice() {
  if (sharedAudioEl) {
    try {
      sharedAudioEl.onended = null;
      sharedAudioEl.onerror = null;
      sharedAudioEl.pause();
      sharedAudioEl.currentTime = 0;
    } catch {
      // ignore
    }
    sharedAudioEl = null;
  }
  for (const fn of extraStopCallbacks) {
    try {
      fn();
    } catch {
      // ignore
    }
  }
}

export async function autoPlayVoiceUrl(url, onEnded) {
  stopAutoPlayingVoice();
  if (!url) return { ok: false };

  const audio = new Audio(url);
  sharedAudioEl = audio;
  audio.onended = () => {
    if (sharedAudioEl === audio) sharedAudioEl = null;
    if (onEnded) onEnded();
  };
  audio.onerror = () => {
    if (sharedAudioEl === audio) sharedAudioEl = null;
    if (onEnded) onEnded();
  };

  try {
    await audio.play();
    return { ok: true };
  } catch (err) {
    if (sharedAudioEl !== audio || err?.name === 'AbortError') {
      return { ok: false, blocked: false, aborted: true };
    }
    return { ok: false, blocked: err?.name === 'NotAllowedError' };
  }
}

export function formatVoiceDuration(sec) {
  const total = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
