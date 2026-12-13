const mongoose = require('mongoose');
const {
  verifyToken,
  getCachedAuthUser,
  setCachedAuthUser,
  invalidateAuthUserCache,
  USER_AUTH_SELECT,
  getTokenClientError,
} = require('../middleware/auth');
const User = require('../models/User');
const { telemetryEngine } = require('../services/telemetryEngine');
const voiceRooms = require('../services/voiceRooms');

const ALLOWED_SIGNAL_TYPES = new Set(['offer', 'answer', 'ice-candidate']);

// Real-time Socket.io presence: Map<userId, { count: number, lastSeen: string }>
const onlineUserSockets = new Map();
// Last known socket disconnect/activity timestamp: Map<userId, string> (bounded to protect RAM)
const MAX_LAST_ONLINE_SEEN = 2000;
const lastOnlineSeen = new Map();

function recordLastOnlineSeen(key, iso) {
  if (lastOnlineSeen.size >= MAX_LAST_ONLINE_SEEN && !lastOnlineSeen.has(key)) {
    const oldestKey = lastOnlineSeen.keys().next().value;
    if (oldestKey) lastOnlineSeen.delete(oldestKey);
  }
  lastOnlineSeen.set(key, iso);
}

function isUserOnline(userId) {
  if (!userId) return false;
  const entry = onlineUserSockets.get(userId.toString());
  return Boolean(entry && entry.count > 0);
}

function getUserOnlineLastSeen(userId) {
  if (!userId) return null;
  const key = userId.toString();
  return onlineUserSockets.get(key)?.lastSeen || lastOnlineSeen.get(key) || null;
}

function markSocketConnected(io, actor) {
  if (!actor?.id) return;
  const key = actor.id.toString();
  const nowIso = new Date().toISOString();
  const prev = onlineUserSockets.get(key);
  const nextCount = (prev?.count || 0) + 1;
  onlineUserSockets.set(key, { count: nextCount, lastSeen: nowIso });
  recordLastOnlineSeen(key, nowIso);

  if (nextCount === 1 && (actor.role === 'guider' || actor.role === 'agent')) {
    const payload = { agentId: key, role: actor.role, online: true, lastSeen: nowIso };
    io.to('admins').emit('guider:presence_changed', payload);
    if (actor.role === 'agent' && actor.guiderId) {
      io.to(`guider_${actor.guiderId}`).emit('guider:presence_changed', payload);
    }
  }
}

function markSocketDisconnected(io, actor) {
  if (!actor?.id) return;
  const key = actor.id.toString();
  const prev = onlineUserSockets.get(key);
  if (!prev) return;
  const nextCount = Math.max(0, prev.count - 1);
  const nowIso = new Date().toISOString();
  recordLastOnlineSeen(key, nowIso);
  if (nextCount === 0) {
    onlineUserSockets.delete(key);
    if (actor.role === 'guider' || actor.role === 'agent') {
      const payload = { agentId: key, role: actor.role, online: false, lastSeen: nowIso };
      io.to('admins').emit('guider:presence_changed', payload);
      if (actor.role === 'agent' && actor.guiderId) {
        io.to(`guider_${actor.guiderId}`).emit('guider:presence_changed', payload);
      }
    }
  } else {
    onlineUserSockets.set(key, { count: nextCount, lastSeen: nowIso });
  }
}

function buildChatRoomId(userA, userB) {
  return [userA.toString().toLowerCase(), userB.toString().toLowerCase()].sort().join('_');
}

function createSocketRateLimiter() {
  const buckets = new Map();
  return function allow(eventKey, maxEvents, windowMs) {
    const now = Date.now();
    let bucket = buckets.get(eventKey);
    if (!bucket || now - bucket.windowStart >= windowMs) {
      bucket = { count: 1, windowStart: now };
      buckets.set(eventKey, bucket);
      return true;
    }
    bucket.count += 1;
    return bucket.count <= maxEvents;
  };
}

function broadcastVoiceRoomUpdate(io, roomId) {
  if (!io || !roomId) return;
  const summary = voiceRooms.getRoomSummary(roomId);
  if (roomId === voiceRooms.LOBBY_ROOM_ID) {
    io.emit('voice_room:room_update', summary);
  } else if (roomId.startsWith('team_')) {
    const gId = roomId.slice('team_'.length);
    io.to('admins')
      .to(`guider_${gId}`)
      .to(`team_${gId}`)
      .emit('voice_room:room_update', summary);
  }
}

/**
 * Cleanly removes a socket from any active live voice room and notifies peers.
 * Called on disconnect, room switch, or when an admin changes a user's team/role/status.
 */
function evictSocketFromVoiceRoom(io, socket, reason = null) {
  if (!io || !socket) return null;
  const left = voiceRooms.leaveRoom(socket.id);
  if (!left) return null;
  socket.leave(`vroom_${left.roomId}`);
  if (reason) {
    socket.emit('voice_room:evicted', {
      roomId: left.roomId,
      reason,
    });
  }
  io.to(`vroom_${left.roomId}`).emit('voice_room:peer_left', {
    roomId: left.roomId,
    socketId: socket.id,
    userId: left.participant?.userId || socket.user?.id || null,
  });
  broadcastVoiceRoomUpdate(io, left.roomId);
  return left;
}

async function canSignalPeer(actor, peerId) {
  if (!actor || !peerId || typeof peerId !== 'string') return false;
  const normalizedPeerId = peerId.trim().toLowerCase();
  if (normalizedPeerId === actor.id) return false;
  if (!/^[0-9a-f]{24}$/.test(normalizedPeerId)) return false;

  if (actor.role === 'admin') return true;

  if (actor.role === 'agent') {
    if (actor.guiderId && normalizedPeerId === actor.guiderId) return true;
    const peer = await User.findById(normalizedPeerId).select('role isActive').lean();
    return Boolean(peer && peer.isActive && peer.role === 'admin');
  }

  if (actor.role === 'guider') {
    const active = telemetryEngine.activeAgents.get(normalizedPeerId);
    if (active) {
      return active.role === 'agent' && active.guiderId === actor.id;
    }
    const peer = await User.findById(normalizedPeerId).select('role guiderId isActive').lean();
    if (!peer || !peer.isActive) return false;
    if (peer.role === 'admin') return true;
    return peer.role === 'agent' && Boolean(peer.guiderId && peer.guiderId.toString() === actor.id);
  }

  return false;
}

function attachSocketHandlers(io) {
  // Authenticate every Socket.io connection using JWT + tokenVersion revocation check
  io.use(async (socket, next) => {
    try {
      const token =
        socket.handshake.auth?.token ||
        (socket.handshake.headers?.authorization || '').replace(/^Bearer\s+/i, '').trim();

      if (!token) {
        return next(new Error('Authentication token required'));
      }

      let payload;
      try {
        payload = verifyToken(token);
      } catch {
        return next(new Error('Invalid or expired socket token'));
      }

      // Reuse the short-TTL auth cache so reconnect bursts don't each hit MongoDB
      const userKey = String(payload.sub);
      let user = getCachedAuthUser(userKey);
      if (!user || Number(payload.tv ?? 0) > Number(user.tokenVersion || 0)) {
        user = await User.findById(userKey).select(USER_AUTH_SELECT).lean();
        if (user && user.isActive) setCachedAuthUser(userKey, user);
      }
      if (!user || !user.isActive) {
        invalidateAuthUserCache(userKey);
        return next(new Error('Account inactive or not found'));
      }

      if (Number(payload.tv ?? 0) !== Number(user.tokenVersion || 0)) {
        return next(new Error('Session revoked. Please sign in again.'));
      }

      const clientError = getTokenClientError(payload, user.role);
      if (clientError) {
        return next(new Error(clientError));
      }

      socket.user = {
        id: user._id.toString(),
        name: user.name,
        role: user.role,
        avatarUrl: user.avatarUrl || '',
        guiderId: user.guiderId ? user.guiderId.toString() : null,
      };
      socket.data.tokenExpMs = Number.isFinite(payload.exp) ? payload.exp * 1000 : null;
      return next();
    } catch {
      return next(new Error('Socket authentication temporarily unavailable'));
    }
  });

  io.on('connection', (socket) => {
    const getActor = () => socket.user;
    const initial = getActor();
    const allowEvent = createSocketRateLimiter();

    // Personal user room for direct chat & pin dispatch events
    socket.join(`user_${initial.id}`);

    if (initial.role === 'admin') {
      socket.join('admins');
    } else if (initial.role === 'guider') {
      socket.join(`guider_${initial.id}`);
      socket.join('all_guiders');
    } else if (initial.role === 'agent') {
      socket.join(`agent_${initial.id}`);
      socket.join('all_agents');
      if (initial.guiderId) {
        socket.join(`team_${initial.guiderId}`);
      }
    }

    console.log(`[Socket.io] Connected ${initial.role} ${initial.name} (${initial.id})`);
    markSocketConnected(io, initial);

    // Send immediate snapshot of active agents for guiders/admins
    if (initial.role === 'admin' || initial.role === 'guider') {
      const snapshot = telemetryEngine.getLiveAgentsForUser(initial);
      socket.emit('guider:agents_snapshot', snapshot);
    }

    const leaveCurrentVoiceRoom = () => evictSocketFromVoiceRoom(io, socket);

    // Push initial live voice channel roster on connect
    voiceRooms
      .getAvailableRoomsForUser(initial)
      .then((roomsList) => {
        socket.emit('voice_room:presence', { rooms: roomsList });
      })
      .catch(() => {});

    // Track active push-to-talk target, async talk sequence, and voice room join sequence
    let activeTalkTarget = null;
    let talkSeq = 0;
    socket.data.voiceJoinSeq = 0;

    // Enforce JWT expiry on long-lived WebSocket connections
    let tokenExpiryTimer = null;
    if (socket.data.tokenExpMs) {
      const remainingMs = socket.data.tokenExpMs - Date.now();
      if (remainingMs <= 0) {
        socket.emit('auth:expired', { error: 'Session expired. Please sign in again.' });
        socket.disconnect(true);
        return;
      }
      // Clamp setTimeout delay below 2^31-1 ms (~24.8 days)
      const clampedDelay = Math.min(remainingMs, 2147483647);
      tokenExpiryTimer = setTimeout(() => {
        if (Date.now() >= socket.data.tokenExpMs) {
          socket.emit('auth:expired', { error: 'Session expired. Please sign in again.' });
          socket.disconnect(true);
        }
      }, clampedDelay);
      if (tokenExpiryTimer.unref) tokenExpiryTimer.unref();
    }

    const emitTalkState = (target, isTalking) => {
      if (!target) return;
      const actor = getActor();
      const payload = {
        fromUserId: actor.id,
        fromName: actor.name,
        fromRole: actor.role,
        isTalking,
        isBroadcast: Boolean(target.isBroadcast),
      };
      if (target.isBroadcast) {
        if (actor.role === 'guider') {
          io.to(`team_${actor.id}`).emit('voice:talking', payload);
        } else if (actor.role === 'admin') {
          io.to('all_agents').to('all_guiders').emit('voice:talking', payload);
        }
      } else if (target.peerId) {
        io.to(`user_${target.peerId}`).emit('voice:talking', payload);
      }
    };

    socket.on('chat:join', async (data) => {
      // Chat delivery uses personal user_${id} rooms; kept as a validated no-op for legacy clients
      if (!allowEvent('chat:join', 20, 10000)) return;
      try {
        const { peerId } = data && typeof data === 'object' ? data : {};
        await canSignalPeer(getActor(), peerId);
      } catch {
        // ignore transient lookup error
      }
    });

    socket.on('chat:typing', async (data) => {
      if (!allowEvent('chat:typing', 20, 10000)) return;
      try {
        const { peerId, isTyping } = data && typeof data === 'object' ? data : {};
        const actor = getActor();
        if (!(await canSignalPeer(actor, peerId))) return;
        if (!socket.connected) return;
        io.to(`user_${String(peerId).trim().toLowerCase()}`).emit('chat:typing', {
          fromUserId: actor.id,
          fromName: actor.name,
          isTyping: Boolean(isTyping),
        });
      } catch {
        // ignore transient lookup error
      }
    });

    socket.on('voice:talking_start', async (data) => {
      if (!allowEvent('voice:talking', 20, 10000)) return;
      const myTalkSeq = ++talkSeq;
      try {
        const { peerId, isBroadcast } = data && typeof data === 'object' ? data : {};
        const actor = getActor();

        if (isBroadcast && (actor.role === 'admin' || actor.role === 'guider')) {
          if (activeTalkTarget) emitTalkState(activeTalkTarget, false);
          activeTalkTarget = { isBroadcast: true };
          emitTalkState(activeTalkTarget, true);
        } else if (await canSignalPeer(actor, peerId)) {
          if (!socket.connected || myTalkSeq !== talkSeq) return;
          const normalizedPeerId = String(peerId).trim().toLowerCase();
          if (activeTalkTarget) emitTalkState(activeTalkTarget, false);
          activeTalkTarget = { peerId: normalizedPeerId, isBroadcast: false };
          emitTalkState(activeTalkTarget, true);
        }
      } catch {
        // ignore transient lookup error
      }
    });

    socket.on('voice:talking_stop', async (data) => {
      if (!allowEvent('voice:talking', 20, 10000)) return;
      talkSeq += 1;
      try {
        const { peerId, isBroadcast } = data && typeof data === 'object' ? data : {};
        const actor = getActor();
        const prevTarget = activeTalkTarget;
        activeTalkTarget = null;
        if (prevTarget) {
          emitTalkState(prevTarget, false);
        }
        let target = null;
        if (isBroadcast && (actor.role === 'admin' || actor.role === 'guider')) {
          if (!prevTarget?.isBroadcast) target = { isBroadcast: true };
        } else if (peerId && (await canSignalPeer(actor, peerId))) {
          const normalizedPeerId = String(peerId).trim().toLowerCase();
          if (prevTarget?.peerId !== normalizedPeerId) {
            target = { peerId: normalizedPeerId, isBroadcast: false };
          }
        }
        if (target) emitTalkState(target, false);
      } catch {
        if (activeTalkTarget) {
          emitTalkState(activeTalkTarget, false);
          activeTalkTarget = null;
        }
      }
    });

    // --- Live Voice Channels (Full-Duplex WebRTC Mesh Signaling) ---
    socket.on('voice_room:list', async (ack) => {
      if (!allowEvent('voice_room:list', 15, 10000)) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Too many requests' });
        return;
      }
      try {
        const roomsList = await voiceRooms.getAvailableRoomsForUser(getActor());
        socket.emit('voice_room:presence', { rooms: roomsList });
        if (typeof ack === 'function') ack({ ok: true, rooms: roomsList });
      } catch {
        if (typeof ack === 'function') ack({ ok: false, error: 'Failed to load voice channels' });
      }
    });

    socket.on('voice_room:join', async (data, ack) => {
      if (!allowEvent('voice_room:join', 15, 10000)) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Too many voice channel requests' });
        return;
      }
      const myJoinSeq = ++socket.data.voiceJoinSeq;
      try {
        const { roomId, muted = false, deafened = false } = data && typeof data === 'object' ? data : {};
        const actor = { ...getActor() };
        const access = await voiceRooms.canJoinRoom(actor, roomId);
        const latestActor = getActor();
        const actorChanged =
          latestActor.role !== actor.role || latestActor.guiderId !== actor.guiderId;
        // Abort if socket disconnected, actor reassigned, or superseded while awaiting DB room check
        if (!socket.connected || myJoinSeq !== socket.data.voiceJoinSeq || actorChanged) {
          if (typeof ack === 'function') ack({ ok: false, error: 'Join request superseded' });
          return;
        }
        if (!access.ok) {
          socket.emit('voice_room:error', { error: access.error });
          if (typeof ack === 'function') ack({ ok: false, error: access.error });
          return;
        }

        const joined = voiceRooms.joinRoom(socket.id, latestActor, access.roomId, { muted, deafened });
        if (!joined.ok) {
          socket.emit('voice_room:error', { error: joined.error });
          if (typeof ack === 'function') ack({ ok: false, error: joined.error });
          return;
        }

        // Notify previous room only AFTER successfully joining target room
        if (joined.previous?.roomId && joined.previous.roomId !== access.roomId) {
          socket.leave(`vroom_${joined.previous.roomId}`);
          io.to(`vroom_${joined.previous.roomId}`).emit('voice_room:peer_left', {
            roomId: joined.previous.roomId,
            socketId: socket.id,
            userId: latestActor.id,
          });
          broadcastVoiceRoomUpdate(io, joined.previous.roomId);
        }

        // Notify & disconnect any duplicate session of the same user across voice rooms
        const roomsUpdated = new Set();
        for (const evicted of joined.evictedSessions || []) {
          const evictedSock = io.sockets.sockets.get(evicted.socketId);
          if (evictedSock) {
            evictedSock.leave(`vroom_${evicted.roomId}`);
            evictedSock.emit('voice_room:evicted', {
              roomId: evicted.roomId,
              reason: 'You joined a voice channel from another device or tab.',
            });
          }
          io.to(`vroom_${evicted.roomId}`).emit('voice_room:peer_left', {
            roomId: evicted.roomId,
            socketId: evicted.socketId,
            userId: latestActor.id,
          });
          if (evicted.roomId !== access.roomId) {
            roomsUpdated.add(evicted.roomId);
          }
        }
        for (const rId of roomsUpdated) {
          broadcastVoiceRoomUpdate(io, rId);
        }

        socket.join(`vroom_${access.roomId}`);

        // Tell existing peers that a new peer joined (skip duplicate event on idempotent same-room rejoin)
        if (!joined.rejoinedSameRoom) {
          socket.to(`vroom_${access.roomId}`).emit('voice_room:peer_joined', {
            roomId: access.roomId,
            participant: joined.participant,
          });
        }

        const payload = {
          ok: true,
          roomId: access.roomId,
          roomName: access.roomName,
          roomType: access.roomType,
          selfSocketId: socket.id,
          participants: joined.participants,
          iceServers: voiceRooms.buildIceServers(),
        };

        socket.emit('voice_room:joined', payload);
        broadcastVoiceRoomUpdate(io, access.roomId);
        if (typeof ack === 'function') ack(payload);
      } catch (err) {
        const msg = err?.message || 'Could not join voice channel';
        socket.emit('voice_room:error', { error: msg });
        if (typeof ack === 'function') ack({ ok: false, error: msg });
      }
    });

    socket.on('voice_room:leave', (ack) => {
      if (!allowEvent('voice_room:leave', 20, 10000)) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Too many requests' });
        return;
      }
      socket.data.voiceJoinSeq += 1;
      try {
        const left = leaveCurrentVoiceRoom();
        socket.emit('voice_room:left', { roomId: left?.roomId || null });
        if (typeof ack === 'function') ack({ ok: true, roomId: left?.roomId || null });
      } catch {
        if (typeof ack === 'function') ack({ ok: false });
      }
    });

    socket.on('voice_room:signal', (data) => {
      if (!allowEvent('voice_room:signal', 450, 10000)) return;
      try {
        const { targetSocketId, type, sdp, candidate } = data && typeof data === 'object' ? data : {};
        if (typeof targetSocketId !== 'string' || !targetSocketId || !ALLOWED_SIGNAL_TYPES.has(type)) {
          return;
        }
        if (sdp !== undefined && sdp !== null && typeof sdp !== 'object') return;
        if (candidate !== undefined && candidate !== null && typeof candidate !== 'object') return;
        if (!voiceRooms.areInSameRoom(socket.id, targetSocketId)) return;

        const actor = getActor();
        io.to(targetSocketId).emit('voice_room:signal', {
          fromSocketId: socket.id,
          fromUserId: actor.id,
          fromName: actor.name,
          fromRole: actor.role,
          roomId: voiceRooms.getSocketRoomId(socket.id),
          type,
          sdp: sdp || null,
          candidate: candidate || null,
        });
      } catch {
        // ignore transient relay errors
      }
    });

    socket.on('voice_room:state', (data) => {
      if (!allowEvent('voice_room:state', 30, 10000)) return;
      try {
        const patch = data && typeof data === 'object' ? data : {};
        const updated = voiceRooms.updateParticipantState(socket.id, patch);
        if (!updated) return;
        io.to(`vroom_${updated.roomId}`).emit('voice_room:peer_state', {
          roomId: updated.roomId,
          participant: updated.participant,
        });
        // 'speaking' toggles are frequent and already reach room peers via peer_state;
        // skip the wider roster broadcast for them to save bandwidth.
        if (patch.muted !== undefined || patch.deafened !== undefined) {
          broadcastVoiceRoomUpdate(io, updated.roomId);
        }
      } catch {
        // ignore
      }
    });

    socket.on('disconnect', (reason) => {
      if (tokenExpiryTimer) clearTimeout(tokenExpiryTimer);
      const actor = getActor();
      leaveCurrentVoiceRoom();
      markSocketDisconnected(io, actor);
      if (activeTalkTarget) {
        emitTalkState(activeTalkTarget, false);
        activeTalkTarget = null;
      }
      console.log(`[Socket.io] Disconnected ${actor.role} ${actor.name} (${reason})`);
    });
  });
}

module.exports = {
  attachSocketHandlers,
  buildChatRoomId,
  canSignalPeer,
  evictSocketFromVoiceRoom,
  isUserOnline,
  getUserOnlineLastSeen,
};
