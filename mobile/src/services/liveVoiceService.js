import { AppState, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { Audio } from 'expo-av';
import { stopMobileVoicePlayback } from './voiceService';

const DEFAULT_ICE_SERVERS = [
  { urls: ['stun:stun.l.google.com:19302'] },
  { urls: ['stun:stun1.l.google.com:19302'] },
];

let cachedWebRTC = null;
function getWebRTC() {
  if (cachedWebRTC) return cachedWebRTC;
  if (!NativeModules.WebRTCModule) {
    throw new Error('Live Voice requires the JGM Android APK build (WebRTC native module unavailable).');
  }
  // Lazy require so JS bundle never crashes if inspected outside native runtime
  // eslint-disable-next-line global-require
  cachedWebRTC = require('react-native-webrtc');
  return cachedWebRTC;
}

async function setNativeAudioRoute(enabled, speakerOn) {
  try {
    if (Platform.OS === 'android' && NativeModules.AudioRouteModule?.setVoiceMode) {
      await NativeModules.AudioRouteModule.setVoiceMode(Boolean(enabled), Boolean(speakerOn));
    }
  } catch {
    // non-fatal fallback
  }
}

async function ensureMicPermission() {
  if (Platform.OS === 'android') {
    const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, {
      title: 'Microphone Permission',
      message: 'JGM ONE needs microphone access for live team voice communication.',
      buttonPositive: 'Allow',
      buttonNegative: 'Deny',
    });
    if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
      throw new Error('Microphone permission denied. Allow Microphone access in Settings to join live voice.');
    }
    if (Number(Platform.Version) >= 31 && PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT) {
      await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT).catch(
        () => {}
      );
    }
    return;
  }

  const perm = await Audio.requestPermissionsAsync();
  if (!perm.granted) {
    throw new Error('Microphone permission is required for live voice channels.');
  }
}

export class MobileLiveVoiceClient {
  constructor({ onStateChange }) {
    this.onStateChange = onStateChange || (() => {});
    this.socket = null;
    this.roomId = null;
    this.roomName = '';
    this.lastRoomId = null;
    this.selfSocketId = null;
    this.connectedAt = null;
    this.iceServers = DEFAULT_ICE_SERVERS;

    this.localStream = null;
    this.peers = new Map(); // socketId -> { pc, remoteTracks, pendingCandidates, connState }
    this.participants = new Map(); // socketId -> participant
    this.locallyMutedPeers = new Set();

    this.status = 'idle'; // idle | connecting | connected
    this.muted = false;
    this.deafened = false;
    this.speakerOn = true; // Default Speakerphone ON for hands-free field communication
    this.pttMode = false;
    this.pttActive = false;
    this.speaking = false;
    this.error = '';

    this.statsTimer = null;
    this.pollingStats = false;
    this.lastVoiceTs = 0;
    this.boundHandlers = null;
    this.appStateSub = null;
    this.joinSeq = 0;
    this.destroyed = false;
  }

  emitSnapshot() {
    const peerStates = {};
    for (const [sid, entry] of this.peers.entries()) {
      peerStates[sid] = entry.connState || 'connecting';
    }
    this.onStateChange({
      status: this.status,
      roomId: this.roomId,
      roomName: this.roomName,
      lastRoomId: this.lastRoomId,
      selfSocketId: this.selfSocketId,
      connectedAt: this.connectedAt,
      muted: this.muted,
      deafened: this.deafened,
      speakerOn: this.speakerOn,
      pttMode: this.pttMode,
      pttActive: this.pttActive,
      speaking: this.speaking,
      locallyMutedPeers: Array.from(this.locallyMutedPeers),
      error: this.error,
      participants: Array.from(this.participants.values()),
      peerStates,
    });
  }

  clearError() {
    this.error = '';
    this.emitSnapshot();
  }

  attachSocket(socket) {
    if (this.socket === socket && this.boundHandlers) return;
    this.detachSocket();
    if (!socket) return;

    this.socket = socket;

    const onPeerJoined = ({ roomId, participant }) => {
      if (!roomId || roomId !== this.roomId || !participant?.socketId) return;
      this.participants.set(participant.socketId, participant);
      this.emitSnapshot();
    };

    const onPeerLeft = ({ roomId, socketId }) => {
      if (!roomId || roomId !== this.roomId || !socketId) return;
      this.participants.delete(socketId);
      this.locallyMutedPeers.delete(socketId);
      this.closePeer(socketId);
      this.emitSnapshot();
    };

    const onPeerState = ({ roomId, participant }) => {
      if (!roomId || roomId !== this.roomId || !participant?.socketId) return;
      this.participants.set(participant.socketId, participant);
      this.emitSnapshot();
    };

    const onSignal = (payload) => {
      this.handleSignal(payload).catch((err) => {
        console.warn('[MobileLiveVoice] Signal error:', err?.message || err);
      });
    };

    const onEvicted = ({ reason }) => {
      this.error = reason || 'Voice session moved to another device.';
      this.cleanupLocalAndPeers();
      this.emitSnapshot();
    };

    const onDisconnect = () => {
      if (this.roomId || this.status === 'connecting') {
        if (this.roomId) this.lastRoomId = this.roomId;
        this.joinSeq += 1;
        this.error = 'Network disconnected. Rejoin the voice channel once back online.';
        this.cleanupLocalAndPeers();
        this.emitSnapshot();
      }
    };

    this.boundHandlers = {
      onPeerJoined,
      onPeerLeft,
      onPeerState,
      onSignal,
      onEvicted,
      onDisconnect,
    };

    socket.on('voice_room:peer_joined', onPeerJoined);
    socket.on('voice_room:peer_left', onPeerLeft);
    socket.on('voice_room:peer_state', onPeerState);
    socket.on('voice_room:signal', onSignal);
    socket.on('voice_room:evicted', onEvicted);
    socket.on('disconnect', onDisconnect);
  }

  detachSocket() {
    if (!this.socket || !this.boundHandlers) return;
    const {
      onPeerJoined,
      onPeerLeft,
      onPeerState,
      onSignal,
      onEvicted,
      onDisconnect,
    } = this.boundHandlers;
    this.socket.off('voice_room:peer_joined', onPeerJoined);
    this.socket.off('voice_room:peer_left', onPeerLeft);
    this.socket.off('voice_room:peer_state', onPeerState);
    this.socket.off('voice_room:signal', onSignal);
    this.socket.off('voice_room:evicted', onEvicted);
    this.socket.off('disconnect', onDisconnect);
    this.boundHandlers = null;
    this.socket = null;
  }

  startAppStateListener() {
    this.stopAppStateListener();
    this.appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && this.roomId) {
        setNativeAudioRoute(true, this.speakerOn);
      } else if (nextState !== 'active' && this.pttActive) {
        this.setPttActive(false);
      }
    });
  }

  stopAppStateListener() {
    try {
      this.appStateSub?.remove?.();
    } catch {
      // ignore
    }
    this.appStateSub = null;
  }

  isEffectivelyMuted() {
    if (this.deafened || this.muted) return true;
    if (this.pttMode && !this.pttActive) return true;
    return false;
  }

  applyTrackStates() {
    const muteMic = this.isEffectivelyMuted();
    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        track.enabled = !muteMic;
      }
    }
    for (const [sid, entry] of this.peers.entries()) {
      const mutePeer = this.deafened || this.locallyMutedPeers.has(sid);
      for (const track of entry.remoteTracks || []) {
        try {
          track.enabled = !mutePeer;
        } catch {
          // ignore
        }
      }
    }
    if (muteMic && this.speaking) {
      this.speaking = false;
    }
    if (this.socket && this.roomId) {
      this.socket.emit('voice_room:state', {
        muted: muteMic,
        deafened: this.deafened,
        speaking: this.speaking,
      });
    }
  }

  togglePeerLocalMute(socketId) {
    if (!socketId || socketId === this.selfSocketId) return;
    if (this.locallyMutedPeers.has(socketId)) {
      this.locallyMutedPeers.delete(socketId);
    } else {
      this.locallyMutedPeers.add(socketId);
    }
    const entry = this.peers.get(socketId);
    const mutePeer = this.deafened || this.locallyMutedPeers.has(socketId);
    if (entry) {
      for (const track of entry.remoteTracks || []) {
        try {
          track.enabled = !mutePeer;
        } catch {
          // ignore
        }
      }
    }
    this.emitSnapshot();
  }

  startStatsPolling() {
    this.stopStatsPolling();
    this.statsTimer = setInterval(async () => {
      if (!this.roomId || this.pollingStats) return;
      if (this.isEffectivelyMuted()) {
        if (this.speaking) {
          this.speaking = false;
          this.syncSpeakingState(false);
        }
        return;
      }

      if (this.pttMode && this.pttActive) {
        if (!this.speaking) {
          this.speaking = true;
          this.syncSpeakingState(true);
        }
        return;
      }

      const firstEntry = this.peers.values().next().value;
      if (!firstEntry?.pc?.getStats) {
        if (this.speaking) {
          this.speaking = false;
          this.syncSpeakingState(false);
        }
        return;
      }

      this.pollingStats = true;
      try {
        const report = await firstEntry.pc.getStats();
        if (!this.roomId || this.isEffectivelyMuted()) return;
        let maxLevel = 0;
        const inspect = (stat) => {
          if (!stat) return;
          if (stat.type === 'media-source' && stat.kind === 'audio' && typeof stat.audioLevel === 'number') {
            if (stat.audioLevel > maxLevel) maxLevel = stat.audioLevel;
          }
        };
        if (typeof report?.forEach === 'function') {
          report.forEach(inspect);
        } else if (report && typeof report === 'object') {
          Object.values(report).forEach(inspect);
        }

        const now = Date.now();
        if (maxLevel > 0.025) {
          this.lastVoiceTs = now;
        }
        const nextSpeaking = now - this.lastVoiceTs < 500;
        if (nextSpeaking !== this.speaking) {
          this.speaking = nextSpeaking;
          this.syncSpeakingState(nextSpeaking);
        }
      } catch {
        // ignore transient stats error
      } finally {
        this.pollingStats = false;
      }
    }, 280);
  }

  stopStatsPolling() {
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    this.speaking = false;
  }

  syncSpeakingState(isSpeaking) {
    if (this.selfSocketId && this.participants.has(this.selfSocketId)) {
      const me = this.participants.get(this.selfSocketId);
      this.participants.set(this.selfSocketId, { ...me, speaking: isSpeaking });
    }
    if (this.socket && this.roomId) {
      this.socket.emit('voice_room:state', { speaking: isSpeaking });
    }
    this.emitSnapshot();
  }

  async joinRoom(socket, roomId) {
    if (this.destroyed) return false;
    if (!socket || !socket.connected) {
      this.error = 'Socket offline. Wait for connection before joining live voice.';
      this.emitSnapshot();
      return false;
    }

    this.attachSocket(socket);
    if (this.roomId === roomId && this.status === 'connected') {
      return true;
    }

    const previousRoomId = this.roomId;
    const mySeq = ++this.joinSeq;
    if (!previousRoomId) {
      this.status = 'connecting';
    }
    this.error = '';
    this.emitSnapshot();

    const releaseStream = (s) => {
      if (!s) return;
      for (const track of s.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      try {
        s.release?.();
      } catch {
        // ignore
      }
    };

    try {
      await stopMobileVoicePlayback().catch(() => {});
      await ensureMicPermission();
      if (this.destroyed || this.joinSeq !== mySeq) return false;

      if (!this.localStream) {
        const { mediaDevices } = getWebRTC();
        const stream = await mediaDevices.getUserMedia({
          audio: true,
          video: false,
        });
        if (this.destroyed || this.joinSeq !== mySeq) {
          releaseStream(stream);
          return false;
        }
        this.localStream = stream;
      }

      await setNativeAudioRoute(true, this.speakerOn);
      if (this.destroyed || this.joinSeq !== mySeq) {
        this.cleanupLocalAndPeers();
        return false;
      }

      let timedOut = false;
      const res = await new Promise((resolve) => {
        const timeout = setTimeout(() => {
          timedOut = true;
          resolve({ ok: false, error: 'Timed out connecting to voice channel' });
        }, 10000);
        socket.emit(
          'voice_room:join',
          {
            roomId,
            muted: this.isEffectivelyMuted(),
            deafened: this.deafened,
          },
          (ack) => {
            clearTimeout(timeout);
            if (timedOut || this.destroyed || this.joinSeq !== mySeq) {
              if (ack?.ok && socket.connected && !previousRoomId) {
                socket.emit('voice_room:leave');
              }
              return;
            }
            if (ack?.ok) {
              if (previousRoomId && previousRoomId !== ack.roomId) {
                for (const sid of Array.from(this.peers.keys())) {
                  this.closePeer(sid);
                }
              }
              this.roomId = ack.roomId;
              this.roomName = ack.roomName || roomId;
              this.lastRoomId = ack.roomId;
              this.selfSocketId = ack.selfSocketId || socket.id;
              this.connectedAt = Date.now();
              this.iceServers =
                Array.isArray(ack.iceServers) && ack.iceServers.length > 0
                  ? ack.iceServers
                  : DEFAULT_ICE_SERVERS;
              this.participants.clear();
              this.locallyMutedPeers.clear();
              for (const p of ack.participants || []) {
                this.participants.set(p.socketId, p);
              }
            }
            resolve(ack || { ok: false, error: 'No response from voice server' });
          }
        );
      });

      if (this.destroyed || this.joinSeq !== mySeq) {
        if (res?.ok && socket.connected && !previousRoomId) {
          socket.emit('voice_room:leave');
        }
        return false;
      }

      if (!res?.ok) {
        if (timedOut && socket.connected && !previousRoomId) {
          socket.emit('voice_room:leave');
        }
        throw new Error(res?.error || 'Could not join voice channel');
      }

      this.status = 'connected';
      this.applyTrackStates();
      this.startStatsPolling();
      this.startAppStateListener();
      this.emitSnapshot();

      for (const p of res.participants || []) {
        if (p.socketId && p.socketId !== this.selfSocketId) {
          this.createOfferForPeer(p.socketId).catch((err) => {
            console.warn('[MobileLiveVoice] Offer failed for', p.socketId, err?.message);
          });
        }
      }

      return true;
    } catch (err) {
      if (this.destroyed || this.joinSeq !== mySeq) {
        return false;
      }
      this.error = err?.message || 'Could not start live voice session';
      if (previousRoomId && this.roomId === previousRoomId) {
        this.status = 'connected';
      } else {
        this.cleanupLocalAndPeers();
      }
      this.emitSnapshot();
      return false;
    }
  }

  getOrCreatePeer(remoteSocketId) {
    if (this.peers.has(remoteSocketId)) {
      return this.peers.get(remoteSocketId);
    }

    const { RTCPeerConnection } = getWebRTC();
    const clonedIce = this.iceServers.map((s) => ({
      ...s,
      urls: Array.isArray(s.urls) ? [...s.urls] : s.urls,
    }));

    const pc = new RTCPeerConnection({ iceServers: clonedIce });
    const entry = {
      pc,
      remoteTracks: [],
      pendingCandidates: [],
      connState: 'connecting',
    };
    this.peers.set(remoteSocketId, entry);

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    const triggerIceRestart = () => {
      const shouldInitiate = !this.selfSocketId || String(this.selfSocketId) < String(remoteSocketId);
      const attempts = entry.iceRestartAttempts || 0;
      if (!shouldInitiate || entry.restartingIce || attempts >= 3) return;
      entry.restartingIce = true;
      entry.iceRestartAttempts = attempts + 1;
      const delayMs = 1500 * Math.pow(2, attempts);
      if (entry.iceRestartTimer) clearTimeout(entry.iceRestartTimer);
      entry.iceRestartTimer = setTimeout(() => {
        entry.iceRestartTimer = null;
        if (this.destroyed || this.peers.get(remoteSocketId) !== entry) {
          entry.restartingIce = false;
          return;
        }
        this.createOfferForPeer(remoteSocketId, { iceRestart: true })
          .catch(() => {})
          .finally(() => {
            entry.restartingIce = false;
          });
      }, delayMs);
    };

    pc.addEventListener('icecandidate', (evt) => {
      if (this.destroyed || this.peers.get(remoteSocketId) !== entry) return;
      if (evt?.candidate && this.socket && this.roomId) {
        const candidateObj =
          typeof evt.candidate.toJSON === 'function' ? evt.candidate.toJSON() : evt.candidate;
        this.socket.emit('voice_room:signal', {
          targetSocketId: remoteSocketId,
          type: 'ice-candidate',
          candidate: candidateObj,
        });
      }
    });

    pc.addEventListener('track', (evt) => {
      if (this.destroyed || this.peers.get(remoteSocketId) !== entry) return;
      const track = evt?.track;
      if (track) {
        track.enabled = !(this.deafened || this.locallyMutedPeers.has(remoteSocketId));
        if (!entry.remoteTracks.includes(track)) {
          entry.remoteTracks.push(track);
        }
      }
      setNativeAudioRoute(true, this.speakerOn);
    });

    pc.addEventListener('connectionstatechange', () => {
      if (this.destroyed || this.peers.get(remoteSocketId) !== entry) return;
      entry.connState = pc.connectionState || 'connecting';
      if (pc.connectionState === 'connected') {
        entry.iceRestartAttempts = 0;
        if (entry.iceRestartTimer) {
          clearTimeout(entry.iceRestartTimer);
          entry.iceRestartTimer = null;
        }
        setNativeAudioRoute(true, this.speakerOn);
      } else if (pc.connectionState === 'failed') {
        triggerIceRestart();
      }
      this.emitSnapshot();
    });

    pc.addEventListener('iceconnectionstatechange', () => {
      if (this.destroyed || this.peers.get(remoteSocketId) !== entry) return;
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        entry.connState = 'connected';
        entry.iceRestartAttempts = 0;
        if (entry.iceRestartTimer) {
          clearTimeout(entry.iceRestartTimer);
          entry.iceRestartTimer = null;
        }
        setNativeAudioRoute(true, this.speakerOn);
      } else if (pc.iceConnectionState === 'failed') {
        entry.connState = 'failed';
        triggerIceRestart();
      }
      this.emitSnapshot();
    });

    return entry;
  }

  enqueuePeerSignal(remoteSocketId, entry, fn) {
    const expectedRoomId = this.roomId;
    const isAlive = () =>
      !this.destroyed &&
      Boolean(expectedRoomId) &&
      this.roomId === expectedRoomId &&
      this.peers.get(remoteSocketId) === entry &&
      entry.pc.signalingState !== 'closed';

    const prev = entry.signalQueue || Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(async () => {
        if (!isAlive()) return;
        await fn(isAlive);
      });
    entry.signalQueue = next;
    return next;
  }

  async createOfferForPeer(remoteSocketId, { iceRestart = false } = {}) {
    const entry = this.getOrCreatePeer(remoteSocketId);
    return this.enqueuePeerSignal(remoteSocketId, entry, async (isAlive) => {
      const offer = await entry.pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: false,
        ...(iceRestart ? { iceRestart: true } : {}),
      });
      if (!isAlive()) return;
      await entry.pc.setLocalDescription(offer);
      const desc = entry.pc.localDescription;
      if (!isAlive() || !desc) return;
      this.socket?.emit('voice_room:signal', {
        targetSocketId: remoteSocketId,
        type: 'offer',
        sdp: { type: desc.type, sdp: desc.sdp },
      });
    });
  }

  async handleSignal({ fromSocketId, roomId, type, sdp, candidate }) {
    if (!fromSocketId || !this.roomId || (roomId && roomId !== this.roomId)) return;
    const { RTCSessionDescription, RTCIceCandidate } = getWebRTC();
    const entry = this.getOrCreatePeer(fromSocketId);
    const { pc } = entry;

    return this.enqueuePeerSignal(fromSocketId, entry, async (isAlive) => {
      if (type === 'offer' && sdp) {
        const polite = String(this.selfSocketId || '') < String(fromSocketId);
        if (pc.signalingState !== 'stable') {
          if (!polite) return;
          await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
          if (!isAlive()) return;
        }
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        if (!isAlive()) return;
        await this.flushCandidates(entry);
        if (!isAlive()) return;
        const answer = await pc.createAnswer();
        if (!isAlive()) return;
        await pc.setLocalDescription(answer);
        const desc = pc.localDescription;
        if (!isAlive() || !desc) return;
        this.socket?.emit('voice_room:signal', {
          targetSocketId: fromSocketId,
          type: 'answer',
          sdp: { type: desc.type, sdp: desc.sdp },
        });
      } else if (type === 'answer' && sdp) {
        if (pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(sdp));
          if (!isAlive()) return;
          await this.flushCandidates(entry);
        }
      } else if (type === 'ice-candidate' && candidate) {
        if (pc.remoteDescription && pc.remoteDescription.type) {
          await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
        } else {
          entry.pendingCandidates.push(candidate);
        }
      }
    });
  }

  async flushCandidates(entry) {
    const { RTCIceCandidate } = getWebRTC();
    const queued = entry.pendingCandidates.splice(0);
    for (const c of queued) {
      await entry.pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
    }
  }

  closePeer(remoteSocketId) {
    const entry = this.peers.get(remoteSocketId);
    if (!entry) return;
    this.peers.delete(remoteSocketId);
    try {
      entry.pc.close();
    } catch {
      // ignore
    }
  }

  cleanupLocalAndPeers() {
    for (const sid of Array.from(this.peers.keys())) {
      this.closePeer(sid);
    }
    this.stopStatsPolling();
    this.stopAppStateListener();
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      try {
        this.localStream.release?.();
      } catch {
        // ignore
      }
      this.localStream = null;
    }
    setNativeAudioRoute(false, false);
    this.roomId = null;
    this.roomName = '';
    this.selfSocketId = null;
    this.connectedAt = null;
    this.participants.clear();
    this.locallyMutedPeers.clear();
    this.status = 'idle';
    this.pttActive = false;
  }

  leaveRoom() {
    this.joinSeq += 1;
    if (this.socket && (this.roomId || this.status === 'connecting')) {
      this.socket.emit('voice_room:leave');
    }
    this.cleanupLocalAndPeers();
    this.emitSnapshot();
  }

  toggleMute() {
    if (this.deafened) {
      this.deafened = false;
      this.muted = false;
    } else {
      this.muted = !this.muted;
    }
    this.applyTrackStates();
    this.emitSnapshot();
  }

  toggleDeafen() {
    this.deafened = !this.deafened;
    this.muted = this.deafened;
    this.applyTrackStates();
    this.emitSnapshot();
  }

  toggleSpeaker() {
    this.speakerOn = !this.speakerOn;
    if (this.roomId) {
      setNativeAudioRoute(true, this.speakerOn);
    }
    this.emitSnapshot();
  }

  setPttMode(enabled) {
    this.pttMode = Boolean(enabled);
    this.pttActive = false;
    if (this.pttMode) {
      this.deafened = false;
      this.muted = false;
    }
    this.applyTrackStates();
    this.emitSnapshot();
  }

  setPttActive(active) {
    if (!this.pttMode || !this.roomId) return;
    const next = Boolean(active);
    if (next === this.pttActive) return;
    if (next) {
      this.deafened = false;
      this.muted = false;
    }
    this.pttActive = next;
    this.applyTrackStates();
    this.emitSnapshot();
  }

  destroy() {
    this.destroyed = true;
    this.leaveRoom();
    this.detachSocket();
  }
}
