// Real-time full-duplex WebRTC Mesh Live Voice Engine for Web Dashboard

const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

let toneCtx = null;

export function playVoiceTone(kind = 'join') {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!toneCtx) toneCtx = new AudioCtx();
    if (toneCtx.state === 'suspended') {
      toneCtx.resume().catch(() => {});
    }

    const now = toneCtx.currentTime;
    const playBeep = (freq, startOffset, duration, gainVal = 0.055) => {
      const osc = toneCtx.createOscillator();
      const gain = toneCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(gainVal, now + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(toneCtx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    if (kind === 'join') {
      playBeep(520, 0, 0.09);
      playBeep(780, 0.08, 0.12);
    } else if (kind === 'leave') {
      playBeep(640, 0, 0.09);
      playBeep(400, 0.08, 0.13);
    } else if (kind === 'mute') {
      playBeep(440, 0, 0.07, 0.04);
    } else if (kind === 'unmute') {
      playBeep(660, 0, 0.07, 0.04);
    } else if (kind === 'peer_join') {
      playBeep(620, 0, 0.07, 0.035);
      playBeep(820, 0.06, 0.08, 0.035);
    }
  } catch {
    // ignore audio synthesis errors
  }
}

export class WebLiveVoiceClient {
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
    this.peers = new Map(); // socketId -> { pc, audioEl, pendingCandidates, connState }
    this.participants = new Map(); // socketId -> participant
    this.locallyMutedPeers = new Set();

    this.status = 'idle'; // idle | connecting | connected
    this.muted = false;
    this.deafened = false;
    this.pttMode = false;
    this.pttActive = false;
    this.speaking = false;
    this.audioLevel = 0;
    this.autoplayBlocked = false;
    this.error = '';

    // Local VAD
    this.vadCtx = null;
    this.vadSource = null;
    this.vadAnalyser = null;
    this.vadTimer = null;
    this.lastVoiceTs = 0;
    this.boundHandlers = null;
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
      pttMode: this.pttMode,
      pttActive: this.pttActive,
      speaking: this.speaking,
      audioLevel: this.audioLevel,
      autoplayBlocked: this.autoplayBlocked,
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
      if (participant.socketId !== this.selfSocketId) {
        playVoiceTone('peer_join');
      }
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
        console.warn('[LiveVoice] Signal error:', err?.message || err);
      });
    };

    const onEvicted = ({ reason }) => {
      this.error = reason || 'Voice session moved to another tab or device.';
      this.cleanupLocalAndPeers();
      this.emitSnapshot();
    };

    const onDisconnect = () => {
      if (this.roomId) {
        this.lastRoomId = this.roomId;
        this.error = 'Connection lost. Rejoin the voice channel once back online.';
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
      if (entry.audioEl) {
        entry.audioEl.muted = this.deafened || this.locallyMutedPeers.has(sid);
      }
    }
    if (muteMic && this.speaking) {
      this.speaking = false;
      this.audioLevel = 0;
    }
    if (this.selfSocketId && this.participants.has(this.selfSocketId)) {
      const selfEntry = this.participants.get(this.selfSocketId);
      this.participants.set(this.selfSocketId, {
        ...selfEntry,
        muted: muteMic,
        deafened: this.deafened,
        speaking: this.speaking,
      });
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
    if (entry?.audioEl) {
      entry.audioEl.muted = this.deafened || this.locallyMutedPeers.has(socketId);
    }
    this.emitSnapshot();
  }

  async resumeAllAudio() {
    let anyBlocked = false;
    for (const entry of this.peers.values()) {
      if (entry.audioEl) {
        try {
          await entry.audioEl.play();
        } catch {
          anyBlocked = true;
        }
      }
    }
    this.autoplayBlocked = anyBlocked;
    this.emitSnapshot();
  }

  async ensureLocalStream(expectedSeq = null) {
    if (this.localStream) return this.localStream;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error(
        'Microphone access requires HTTPS or http://localhost. Open https://track.jgmindustries.in to use live voice.'
      );
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });

    if (
      this.destroyed ||
      (expectedSeq !== null && this.joinSeq !== expectedSeq) ||
      this.localStream
    ) {
      stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      return this.localStream || null;
    }

    this.localStream = stream;
    this.startLocalVad(stream);
    return stream;
  }

  startLocalVad(stream) {
    this.stopLocalVad();
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.vadCtx = new AudioCtx();
      if (this.vadCtx.state === 'suspended') {
        this.vadCtx.resume().catch(() => {});
      }
      this.vadSource = this.vadCtx.createMediaStreamSource(stream);
      this.vadAnalyser = this.vadCtx.createAnalyser();
      this.vadAnalyser.fftSize = 512;
      this.vadAnalyser.smoothingTimeConstant = 0.5;
      this.vadSource.connect(this.vadAnalyser);

      const data = new Uint8Array(this.vadAnalyser.fftSize);
      this.vadTimer = setInterval(() => {
        if (!this.vadAnalyser || !this.roomId) return;
        if (this.isEffectivelyMuted()) {
          if (this.speaking || this.audioLevel > 0) {
            this.speaking = false;
            this.audioLevel = 0;
            this.syncSpeakingState(false);
          }
          return;
        }

        this.vadAnalyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i += 1) {
          const norm = (data[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / data.length);
        this.audioLevel = Math.min(1, rms * 5.5);

        const now = Date.now();
        if (rms > 0.022) {
          this.lastVoiceTs = now;
        }
        const nextSpeaking = now - this.lastVoiceTs < 360;
        if (nextSpeaking !== this.speaking) {
          this.speaking = nextSpeaking;
          this.syncSpeakingState(nextSpeaking);
        }
      }, 110);
    } catch {
      // VAD is optional enhancement
    }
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

  stopLocalVad() {
    if (this.vadTimer) {
      clearInterval(this.vadTimer);
      this.vadTimer = null;
    }
    try {
      this.vadSource?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.vadCtx?.close();
    } catch {
      // ignore
    }
    this.vadSource = null;
    this.vadAnalyser = null;
    this.vadCtx = null;
    this.speaking = false;
    this.audioLevel = 0;
  }

  async joinRoom(socket, roomId) {
    if (this.destroyed) return false;
    if (!socket || !socket.connected) {
      this.error = 'Realtime socket is offline. Please wait for reconnect.';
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
    this.autoplayBlocked = false;
    this.emitSnapshot();

    try {
      const stream = await this.ensureLocalStream(mySeq);
      if (!stream || this.destroyed || this.joinSeq !== mySeq) {
        return false;
      }
      this.applyTrackStates();

      let timedOut = false;
      const res = await new Promise((resolve) => {
        const timeout = setTimeout(() => {
          timedOut = true;
          resolve({ ok: false, error: 'Timed out joining voice channel' });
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
              if (ack?.ok && !previousRoomId) {
                socket.emit('voice_room:leave');
              }
              return;
            }
            if (ack?.ok) {
              // Close previous room peer connections before applying new room state synchronously
              // so same-frame peer_joined / signal packets aren't dropped across microtask boundary.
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
        if (res?.ok && !previousRoomId) {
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
      playVoiceTone('join');
      this.emitSnapshot();

      for (const p of res.participants || []) {
        if (p.socketId && p.socketId !== this.selfSocketId) {
          this.createOfferForPeer(p.socketId).catch((err) => {
            console.warn('[LiveVoice] Offer failed for', p.socketId, err?.message);
          });
        }
      }

      return true;
    } catch (err) {
      if (this.destroyed || this.joinSeq !== mySeq) {
        return false;
      }
      this.error = err?.message || 'Failed to join live voice channel';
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

    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const entry = {
      pc,
      audioEl: null,
      pendingCandidates: [],
      connState: 'connecting',
    };
    this.peers.set(remoteSocketId, entry);

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    pc.onicecandidate = (evt) => {
      if (evt.candidate && this.socket && this.roomId) {
        this.socket.emit('voice_room:signal', {
          targetSocketId: remoteSocketId,
          type: 'ice-candidate',
          candidate: evt.candidate.toJSON ? evt.candidate.toJSON() : evt.candidate,
        });
      }
    };

    pc.ontrack = (evt) => {
      const stream = evt.streams?.[0] || new MediaStream([evt.track]);
      let audioEl = entry.audioEl;
      if (!audioEl) {
        audioEl = document.createElement('audio');
        audioEl.autoplay = true;
        audioEl.playsInline = true;
        audioEl.style.display = 'none';
        document.body.appendChild(audioEl);
        entry.audioEl = audioEl;
      }
      audioEl.srcObject = stream;
      audioEl.muted = this.deafened || this.locallyMutedPeers.has(remoteSocketId);
      audioEl.play().catch(() => {
        this.autoplayBlocked = true;
        this.emitSnapshot();
      });
    };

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

    pc.onconnectionstatechange = () => {
      if (this.destroyed || this.peers.get(remoteSocketId) !== entry) return;
      entry.connState = pc.connectionState;
      if (pc.connectionState === 'connected') {
        entry.iceRestartAttempts = 0;
        if (entry.iceRestartTimer) {
          clearTimeout(entry.iceRestartTimer);
          entry.iceRestartTimer = null;
        }
      } else if (pc.connectionState === 'failed') {
        triggerIceRestart();
      }
      this.emitSnapshot();
    };

    pc.oniceconnectionstatechange = () => {
      if (this.destroyed || this.peers.get(remoteSocketId) !== entry) return;
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        entry.connState = 'connected';
        entry.iceRestartAttempts = 0;
        if (entry.iceRestartTimer) {
          clearTimeout(entry.iceRestartTimer);
          entry.iceRestartTimer = null;
        }
      } else if (pc.iceConnectionState === 'failed') {
        entry.connState = 'failed';
        triggerIceRestart();
      }
      this.emitSnapshot();
    };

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
        ...(iceRestart ? { iceRestart: true } : {}),
      });
      if (!isAlive()) return;
      await entry.pc.setLocalDescription(offer);
      if (!isAlive() || !entry.pc.localDescription) return;
      this.socket?.emit('voice_room:signal', {
        targetSocketId: remoteSocketId,
        type: 'offer',
        sdp: entry.pc.localDescription,
      });
    });
  }

  async handleSignal({ fromSocketId, roomId, type, sdp, candidate }) {
    if (!fromSocketId || !this.roomId || (roomId && roomId !== this.roomId)) return;
    const entry = this.getOrCreatePeer(fromSocketId);
    const { pc } = entry;

    return this.enqueuePeerSignal(fromSocketId, entry, async (isAlive) => {
      if (type === 'offer' && sdp) {
        const polite = String(this.selfSocketId || '') < String(fromSocketId);
        if (pc.signalingState !== 'stable') {
          if (!polite) {
            return;
          }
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
        if (!isAlive() || !pc.localDescription) return;
        this.socket?.emit('voice_room:signal', {
          targetSocketId: fromSocketId,
          type: 'answer',
          sdp: pc.localDescription,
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
      entry.pc.onicecandidate = null;
      entry.pc.ontrack = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.oniceconnectionstatechange = null;
      entry.pc.close();
    } catch {
      // ignore
    }
    if (entry.audioEl) {
      try {
        entry.audioEl.pause();
        entry.audioEl.srcObject = null;
        entry.audioEl.remove();
      } catch {
        // ignore
      }
    }
  }

  cleanupLocalAndPeers() {
    for (const sid of Array.from(this.peers.keys())) {
      this.closePeer(sid);
    }
    this.stopLocalVad();
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.localStream = null;
    }
    this.roomId = null;
    this.roomName = '';
    this.selfSocketId = null;
    this.connectedAt = null;
    this.autoplayBlocked = false;
    this.participants.clear();
    this.locallyMutedPeers.clear();
    this.status = 'idle';
    this.pttActive = false;
  }

  leaveRoom(silent = false) {
    this.joinSeq += 1;
    const wasConnected = Boolean(this.roomId);
    if (this.socket && this.roomId) {
      this.socket.emit('voice_room:leave');
    }
    this.cleanupLocalAndPeers();
    if (wasConnected && !silent) {
      playVoiceTone('leave');
    }
    this.emitSnapshot();
  }

  toggleMute() {
    if (this.deafened) {
      this.deafened = false;
      this.muted = false;
    } else {
      this.muted = !this.muted;
    }
    playVoiceTone(this.muted ? 'mute' : 'unmute');
    this.applyTrackStates();
    this.emitSnapshot();
  }

  toggleDeafen() {
    this.deafened = !this.deafened;
    this.muted = this.deafened;
    playVoiceTone(this.deafened ? 'mute' : 'unmute');
    this.applyTrackStates();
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
    this.leaveRoom(true);
    this.detachSocket();
  }
}
