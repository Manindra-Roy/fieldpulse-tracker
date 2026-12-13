import { Audio } from 'expo-av';
import * as FileSystem from 'expo-file-system';
import { apiRequest } from './api';

let activeSound = null;
let activePlaybackId = null;
let activeStatusCallback = null;
let playbackToken = 0;
let activeRecordingInstance = null;

export function isMobileVoiceRecording() {
  return Boolean(activeRecordingInstance);
}

export async function cleanupVoiceTempFile(uri) {
  if (!uri || typeof uri !== 'string') return;
  try {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  } catch {
    // ignore cleanup failures
  }
}

export function formatVoiceDuration(sec) {
  const total = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export async function stopMobileVoicePlayback() {
  playbackToken += 1;
  activePlaybackId = null;

  const prevCallback = activeStatusCallback;
  activeStatusCallback = null;
  if (prevCallback) {
    try {
      prevCallback({ playing: false, progress: 0, finished: true });
    } catch {
      // ignore callback error
    }
  }

  if (activeSound) {
    const soundToStop = activeSound;
    activeSound = null;
    try {
      await soundToStop.stopAsync();
    } catch {
      // ignore
    }
    try {
      await soundToStop.unloadAsync();
    } catch {
      // ignore
    }
  }
}

export async function playMobileVoiceUrl(url, playbackId, onStatusChange) {
  if (!url) return false;
  await stopMobileVoicePlayback();

  const myToken = ++playbackToken;
  activeStatusCallback = onStatusChange || null;
  activePlaybackId = playbackId || url;

  try {
    await Audio.setAudioModeAsync({
      allowsRecordingIOS: false,
      playsInSilentModeIOS: true,
      staysActiveInBackground: true,
      shouldDuckAndroid: true,
      playThroughEarpieceAndroid: false,
    });

    if (myToken !== playbackToken) {
      return false;
    }

    const { sound } = await Audio.Sound.createAsync(
      { uri: url },
      { shouldPlay: false },
      (status) => {
        if (myToken !== playbackToken) return;
        if (!status.isLoaded) {
          if (status.error) {
            console.warn('[Voice] Stream playback error:', status.error);
            const cb = activeStatusCallback;
            if (activeSound === sound) {
              activeSound = null;
              activePlaybackId = null;
              activeStatusCallback = null;
            }
            if (cb) cb({ playing: false, progress: 0, finished: true, error: status.error });
            sound.unloadAsync().catch(() => {});
          }
          return;
        }
        const progress =
          status.durationMillis && status.durationMillis > 0
            ? (status.positionMillis / status.durationMillis) * 100
            : 0;

        if (status.didJustFinish) {
          const cb = activeStatusCallback;
          if (activeSound === sound) {
            activeSound = null;
            activePlaybackId = null;
            activeStatusCallback = null;
          }
          if (cb) {
            cb({ playing: false, progress: 0, finished: true });
          }
          sound.unloadAsync().catch(() => {});
        } else if (activeStatusCallback) {
          activeStatusCallback({
            playing: status.isPlaying,
            progress,
            finished: false,
          });
        }
      }
    );

    // If another playback or stop happened while buffering, immediately unload this stale sound
    if (myToken !== playbackToken) {
      await sound.stopAsync().catch(() => {});
      await sound.unloadAsync().catch(() => {});
      return false;
    }

    activeSound = sound;
    await sound.playAsync();
    return true;
  } catch (err) {
    console.warn('[Voice] Playback error:', err.message);
    if (activeSound && myToken === playbackToken) {
      const failedSound = activeSound;
      activeSound = null;
      failedSound.unloadAsync().catch(() => {});
    }
    if (myToken === playbackToken) {
      const cb = activeStatusCallback;
      activeStatusCallback = null;
      activePlaybackId = null;
      if (cb) {
        cb({ playing: false, progress: 0, finished: true, error: err.message });
      }
    }
    return false;
  }
}

export function getActivePlaybackId() {
  return activePlaybackId;
}

export async function startMobileVoiceRecording() {
  await stopMobileVoicePlayback();

  const perm = await Audio.requestPermissionsAsync();
  if (!perm.granted) {
    throw new Error('Microphone permission is required for Walkie-Talkie voice messages.');
  }

  await Audio.setAudioModeAsync({
    allowsRecordingIOS: true,
    playsInSilentModeIOS: true,
    staysActiveInBackground: false,
    shouldDuckAndroid: true,
    playThroughEarpieceAndroid: false,
  });

  const recording = new Audio.Recording();
  activeRecordingInstance = recording;
  let startedAt = Date.now();
  try {
    await recording.prepareToRecordAsync(Audio.RecordingOptionsPresets.HIGH_QUALITY);
    startedAt = Date.now();
    await recording.startAsync();
  } catch (err) {
    if (activeRecordingInstance === recording) activeRecordingInstance = null;
    await recording.stopAndUnloadAsync().catch(() => {});
    await Audio.setAudioModeAsync({
      allowsRecordingIOS: false,
      playsInSilentModeIOS: true,
      shouldDuckAndroid: true,
      playThroughEarpieceAndroid: false,
    }).catch(() => {});
    throw err;
  }

  let finished = false;

  return {
    async stop() {
      if (finished) return null;
      finished = true;
      if (activeRecordingInstance === recording) activeRecordingInstance = null;
      try {
        await recording.stopAndUnloadAsync();
        const uri = recording.getURI();
        const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
        return { uri, durationSec, mimeType: 'audio/mp4' };
      } catch (err) {
        console.warn('[Voice] Stop recording failed:', err.message);
        return null;
      } finally {
        await Audio.setAudioModeAsync({
          allowsRecordingIOS: false,
          playsInSilentModeIOS: true,
          shouldDuckAndroid: true,
          playThroughEarpieceAndroid: false,
        }).catch(() => {});
      }
    },
    async cancel() {
      if (finished) return;
      finished = true;
      if (activeRecordingInstance === recording) activeRecordingInstance = null;
      let uriToDelete = null;
      try {
        await recording.stopAndUnloadAsync();
        uriToDelete = recording.getURI();
      } catch {
        // ignore
      }
      if (uriToDelete) {
        cleanupVoiceTempFile(uriToDelete);
      }
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: false,
        playsInSilentModeIOS: true,
        shouldDuckAndroid: true,
        playThroughEarpieceAndroid: false,
      }).catch(() => {});
    },
  };
}

export async function uploadMobileVoiceMessage({ uri, recipientId, durationSec }) {
  const formData = new FormData();
  formData.append('recipientId', recipientId);
  formData.append('durationSec', String(durationSec || 1));
  formData.append('audio', {
    uri,
    name: `voice_${Date.now()}.m4a`,
    type: 'audio/mp4',
  });

  return apiRequest('/api/messages/voice', {
    method: 'POST',
    body: formData,
  });
}
