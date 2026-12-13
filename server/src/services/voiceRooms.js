const mongoose = require('mongoose');
const User = require('../models/User');

const LOBBY_ROOM_ID = 'hq_lobby';
// Full-mesh WebRTC: each peer uploads one audio stream per other peer, so keep this small.
// Override with VOICE_MAX_PARTICIPANTS (clamped to 2..25).
const MAX_ROOM_PARTICIPANTS = Math.min(
  25,
  Math.max(2, Number(process.env.VOICE_MAX_PARTICIPANTS) || 8)
);

if (!(process.env.TURN_URLS || process.env.TURN_URL || '').trim()) {
  console.warn(
    '[Voice] TURN_URLS is not set: live voice rooms use STUN only and will fail behind symmetric/carrier NAT.'
  );
}

// Map<roomId, Map<socketId, Participant>>
const rooms = new Map();
// Map<socketId, roomId>
const socketToRoom = new Map();
// Cache guider names for room display labels (bounded + short TTL so renames/deactivations propagate)
const GUIDER_NAME_CACHE_TTL_MS = 60 * 1000;
const MAX_GUIDER_NAME_CACHE_SIZE = 500;
const guiderNameCache = new Map();

function setGuiderNameCache(guiderId, name) {
  if (!guiderId || !name) return;
  const key = guiderId.toString();
  if (guiderNameCache.size >= MAX_GUIDER_NAME_CACHE_SIZE && !guiderNameCache.has(key)) {
    const oldestKey = guiderNameCache.keys().next().value;
    if (oldestKey) guiderNameCache.delete(oldestKey);
  }
  guiderNameCache.set(key, { name, expiresAt: Date.now() + GUIDER_NAME_CACHE_TTL_MS });
}

function invalidateGuiderNameCache(guiderId) {
  if (!guiderId) return;
  guiderNameCache.delete(guiderId.toString());
}

function buildIceServers() {
  const iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];

  const rawTurnUrls = (process.env.TURN_URLS || process.env.TURN_URL || '').trim();
  if (rawTurnUrls) {
    const urls = rawTurnUrls
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean);
    if (urls.length > 0) {
      const entry = { urls };
      if (process.env.TURN_USERNAME) entry.username = process.env.TURN_USERNAME.trim();
      if (process.env.TURN_CREDENTIAL) entry.credential = process.env.TURN_CREDENTIAL.trim();
      iceServers.push(entry);
    }
  }

  return iceServers;
}

function getRoomMap(roomId, create = false) {
  let map = rooms.get(roomId);
  if (!map && create) {
    map = new Map();
    rooms.set(roomId, map);
  }
  return map || null;
}

function getRoomParticipants(roomId) {
  const map = rooms.get(roomId);
  if (!map) return [];
  return Array.from(map.values()).map((p) => ({ ...p }));
}

function getSocketRoomId(socketId) {
  return socketToRoom.get(socketId) || null;
}

function areInSameRoom(socketIdA, socketIdB) {
  if (!socketIdA || !socketIdB || socketIdA === socketIdB) return false;
  const roomA = socketToRoom.get(socketIdA);
  const roomB = socketToRoom.get(socketIdB);
  return Boolean(roomA && roomA === roomB);
}

async function resolveGuiderName(guiderId) {
  if (!guiderId || !mongoose.Types.ObjectId.isValid(guiderId)) return null;
  const key = guiderId.toString();
  const cached = guiderNameCache.get(key);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.name;
  }
  if (cached) guiderNameCache.delete(key);

  const guider = await User.findById(key).select('name role isActive').lean();
  if (!guider || !guider.isActive || guider.role !== 'guider') return null;
  setGuiderNameCache(key, guider.name);
  return guider.name;
}

async function canJoinRoom(actor, roomId) {
  if (!actor || typeof roomId !== 'string') return { ok: false, error: 'Invalid room' };

  if (roomId === LOBBY_ROOM_ID) {
    return {
      ok: true,
      roomId: LOBBY_ROOM_ID,
      roomName: 'Operations Voice Room',
      roomType: 'lobby',
    };
  }

  if (roomId.startsWith('team_')) {
    const guiderId = roomId.slice('team_'.length);
    if (!mongoose.Types.ObjectId.isValid(guiderId)) {
      return { ok: false, error: 'Invalid team voice channel ID' };
    }

    if (actor.role === 'admin') {
      const guiderName = await resolveGuiderName(guiderId);
      if (!guiderName) return { ok: false, error: 'Team guider not found or inactive' };
      return {
        ok: true,
        roomId,
        roomName: `${guiderName}'s Team`,
        roomType: 'team',
        guiderId,
      };
    }

    if (actor.role === 'guider' && actor.id === guiderId) {
      setGuiderNameCache(actor.id, actor.name);
      return {
        ok: true,
        roomId,
        roomName: `${actor.name}'s Team`,
        roomType: 'team',
        guiderId,
      };
    }

    if (actor.role === 'agent' && actor.guiderId === guiderId) {
      const guiderName = await resolveGuiderName(guiderId);
      if (!guiderName) {
        return { ok: false, error: 'Your assigned team channel is currently unavailable' };
      }
      return {
        ok: true,
        roomId,
        roomName: `${guiderName}'s Team`,
        roomType: 'team',
        guiderId,
      };
    }

    return { ok: false, error: 'You are not assigned to this team voice channel' };
  }

  return { ok: false, error: 'Unknown voice channel' };
}

async function getAvailableRoomsForUser(actor) {
  if (!actor) return [];

  const list = [
    {
      roomId: LOBBY_ROOM_ID,
      name: 'Operations Voice Room',
      subtitle: 'All-hands live voice channel',
      type: 'lobby',
      participants: getRoomParticipants(LOBBY_ROOM_ID),
    },
  ];

  if (actor.role === 'admin') {
    const guiders = await User.find({ role: 'guider', isActive: true })
      .select('_id name')
      .sort({ name: 1 })
      .lean();
    for (const g of guiders) {
      const gId = g._id.toString();
      setGuiderNameCache(gId, g.name);
      const roomId = `team_${gId}`;
      list.push({
        roomId,
        name: `${g.name}'s Team`,
        subtitle: 'Guider & assigned field agents',
        type: 'team',
        guiderId: gId,
        participants: getRoomParticipants(roomId),
      });
    }
  } else if (actor.role === 'guider') {
    setGuiderNameCache(actor.id, actor.name);
    const roomId = `team_${actor.id}`;
    list.unshift({
      roomId,
      name: `${actor.name}'s Team`,
      subtitle: 'Your team live voice channel',
      type: 'team',
      guiderId: actor.id,
      participants: getRoomParticipants(roomId),
    });
  } else if (actor.role === 'agent' && actor.guiderId) {
    const guiderName = (await resolveGuiderName(actor.guiderId)) || 'Your Guider';
    const roomId = `team_${actor.guiderId}`;
    list.unshift({
      roomId,
      name: `${guiderName}'s Team`,
      subtitle: 'Live team voice with Guider & teammates',
      type: 'team',
      guiderId: actor.guiderId,
      participants: getRoomParticipants(roomId),
    });
  }

  return list;
}

function leaveRoom(socketId) {
  const roomId = socketToRoom.get(socketId);
  if (!roomId) return null;

  socketToRoom.delete(socketId);
  const map = rooms.get(roomId);
  let removed = null;
  if (map) {
    removed = map.get(socketId) || null;
    map.delete(socketId);
    if (map.size === 0) {
      rooms.delete(roomId);
    }
  }
  return { roomId, participant: removed };
}

function joinRoom(socketId, actor, roomId, { muted = false, deafened = false } = {}) {
  const existingRoomId = socketToRoom.get(socketId) || null;
  const targetMap = getRoomMap(roomId, true);

  // Check capacity BEFORE leaving previous room so a failed switch never drops an active call
  let duplicateCountInTarget = 0;
  for (const [existingSocketId, existingParticipant] of targetMap.entries()) {
    if (existingParticipant.userId === actor.id || existingSocketId === socketId) {
      duplicateCountInTarget += 1;
    }
  }
  if (targetMap.size - duplicateCountInTarget >= MAX_ROOM_PARTICIPANTS) {
    if (targetMap.size === 0) rooms.delete(roomId);
    return { ok: false, error: `Voice channel is full (max ${MAX_ROOM_PARTICIPANTS} participants)` };
  }

  const previous = existingRoomId && existingRoomId !== roomId ? leaveRoom(socketId) : null;

  // Evict duplicate sessions of the same user across ALL voice rooms to prevent multi-room/echo sessions
  const evictedSessions = [];
  for (const [rId, rMap] of rooms.entries()) {
    for (const [existingSocketId, existingParticipant] of rMap.entries()) {
      if (existingParticipant.userId === actor.id && existingSocketId !== socketId) {
        rMap.delete(existingSocketId);
        socketToRoom.delete(existingSocketId);
        evictedSessions.push({ socketId: existingSocketId, roomId: rId });
      }
    }
    if (rMap.size === 0 && rId !== roomId) {
      rooms.delete(rId);
    }
  }
  const evictedSocketIds = evictedSessions
    .filter((e) => e.roomId === roomId)
    .map((e) => e.socketId);

  const alreadyInTarget = existingRoomId === roomId && targetMap.has(socketId);
  const prevParticipant = alreadyInTarget ? targetMap.get(socketId) : null;
  const participant = {
    socketId,
    userId: actor.id,
    name: actor.name,
    role: actor.role,
    avatarUrl: actor.avatarUrl || '',
    muted: Boolean(muted || deafened),
    deafened: Boolean(deafened),
    speaking: false,
    joinedAt: prevParticipant?.joinedAt || new Date().toISOString(),
  };

  targetMap.set(socketId, participant);
  socketToRoom.set(socketId, roomId);

  return {
    ok: true,
    roomId,
    participant,
    participants: getRoomParticipants(roomId),
    previous,
    evictedSocketIds,
    evictedSessions,
    rejoinedSameRoom: alreadyInTarget,
  };
}

function updateParticipantState(socketId, patch = {}) {
  const roomId = socketToRoom.get(socketId);
  if (!roomId) return null;
  const map = rooms.get(roomId);
  const existing = map?.get(socketId);
  if (!existing) return null;

  if (typeof patch.deafened === 'boolean') {
    existing.deafened = patch.deafened;
    if (patch.deafened) {
      existing.muted = true;
      existing.speaking = false;
    }
  }
  if (typeof patch.muted === 'boolean') {
    existing.muted = existing.deafened ? true : patch.muted;
    if (existing.muted) {
      existing.speaking = false;
    }
  }
  if (typeof patch.speaking === 'boolean') {
    existing.speaking = existing.muted || existing.deafened ? false : patch.speaking;
  }

  return { roomId, participant: { ...existing } };
}

function getRoomSummary(roomId) {
  return {
    roomId,
    participants: getRoomParticipants(roomId),
  };
}

module.exports = {
  LOBBY_ROOM_ID,
  buildIceServers,
  canJoinRoom,
  getAvailableRoomsForUser,
  getRoomParticipants,
  getRoomSummary,
  getSocketRoomId,
  areInSameRoom,
  joinRoom,
  leaveRoom,
  updateParticipantState,
  invalidateGuiderNameCache,
};
