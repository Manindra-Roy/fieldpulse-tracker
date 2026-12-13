const express = require('express');
const mongoose = require('mongoose');
const Message = require('../models/Message');
const User = require('../models/User');
const DispatchedPin = require('../models/DispatchedPin');
const { authenticate, authorize } = require('../middleware/auth');
const { uploadVoice, verifyAudioBuffer } = require('../middleware/upload');
const { uploadVoiceClip } = require('../config/cloudinary');
const { buildChatRoomId } = require('../sockets/socketHandler');
const { sendPushToUser, sendPushToUsers } = require('../services/fcmService');

const router = express.Router();

const MAX_TEXT_LENGTH = 2000;

// Active admin ids rarely change; cache briefly to avoid a query on every chat fetch/read.
const ADMIN_IDS_TTL_MS = 60 * 1000;
let adminIdsCache = { ids: null, expiresAt: 0 };
async function getActiveAdminIds() {
  if (adminIdsCache.ids && Date.now() < adminIdsCache.expiresAt) return adminIdsCache.ids;
  const docs = await User.find({ role: 'admin', isActive: true }).select('_id').lean();
  adminIdsCache = { ids: docs.map((a) => a._id), expiresAt: Date.now() + ADMIN_IDS_TTL_MS };
  return adminIdsCache.ids;
}
function invalidateAdminIdsCache() {
  adminIdsCache = { ids: null, expiresAt: 0 };
}

async function resolveAccessiblePinId(pinId, sender, recipient) {
  if (typeof pinId !== 'string' || !/^[0-9a-fA-F]{24}$/.test(pinId)) return null;
  const pin = await DispatchedPin.findById(pinId).select('_id agentId guiderId').lean();
  if (!pin) return null;
  const participantIds = new Set([sender.id, recipient._id.toString()]);
  if (
    sender.role === 'admin' ||
    participantIds.has(pin.agentId.toString()) ||
    participantIds.has(pin.guiderId.toString())
  ) {
    return pin._id;
  }
  return null;
}

// Fire-and-forget push so slow FCM calls never delay the API response.
function pushInBackground(promiseFactory) {
  Promise.resolve()
    .then(promiseFactory)
    .catch((err) => console.warn('[FCM] Background push error:', err?.message || err));
}

function canCommunicate(sender, recipient) {
  if (!sender || !recipient) return false;
  if (sender.id === recipient._id.toString()) return false;
  if (sender.role === 'admin' || recipient.role === 'admin') return true;
  if (sender.role === 'guider' && recipient.role === 'agent') {
    return Boolean(recipient.guiderId && recipient.guiderId.toString() === sender.id);
  }
  if (sender.role === 'agent' && recipient.role === 'guider') {
    return Boolean(sender.guiderId && sender.guiderId.toString() === recipient._id.toString());
  }
  return false;
}

// GET /api/messages/threads (aggregated by roomId so broadcasts never truncate threads or unread counts)
router.get('/threads', authenticate, async (req, res, next) => {
  try {
    const myId = req.user._id;
    const grouped = await Message.aggregate([
      { $match: { $or: [{ senderId: myId }, { recipientId: myId }] } },
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: '$roomId',
          lastMessage: { $first: '$$ROOT' },
          unreadCount: {
            $sum: {
              $cond: [
                { $and: [{ $eq: ['$recipientId', myId] }, { $eq: ['$readAt', null] }] },
                1,
                0,
              ],
            },
          },
        },
      },
      { $sort: { 'lastMessage.createdAt': -1 } },
      { $limit: 100 },
    ]);

    const threadsRaw = grouped.map((g) => {
      const msg = g.lastMessage;
      const peerId =
        msg.senderId.toString() === req.user.id
          ? msg.recipientId.toString()
          : msg.senderId.toString();
      return {
        peerId,
        lastMessage: msg,
        unreadCount: g.unreadCount,
      };
    });

    const peerIds = threadsRaw.map((t) => t.peerId);
    const peers = await User.find({ _id: { $in: peerIds } })
      .select('name email role phone employeeCode avatarUrl guiderId isActive')
      .lean();
    const peerLookup = new Map(peers.map((p) => [p._id.toString(), p]));

    const threads = threadsRaw
      .map((t) => ({
        ...t,
        peer: peerLookup.get(t.peerId) || null,
      }))
      .filter((t) => t.peer && canCommunicate(req.user, t.peer));

    return res.json({ threads });
  } catch (err) {
    return next(err);
  }
});

// GET /api/messages/:peerId
router.get('/:peerId', authenticate, async (req, res, next) => {
  try {
    const { peerId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(peerId)) {
      return res.status(400).json({ error: 'Invalid peerId' });
    }
    const peer = await User.findById(peerId).select('name role guiderId isActive').lean();
    if (!peer) {
      return res.status(404).json({ error: 'Chat peer not found' });
    }
    if (!canCommunicate(req.user, peer)) {
      return res.status(403).json({ error: 'Not authorized to view chat with this user' });
    }

    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 100));
    const roomId = buildChatRoomId(req.user.id, peer._id.toString());

    // Merge broadcasts only from the active peer being viewed (avoids cross-admin/cross-thread duplication)
    let query = { roomId };
    if (peer.role === 'admin' && (req.user.role === 'guider' || req.user.role === 'agent')) {
      const adminIds = await getActiveAdminIds();
      if (adminIds.some((id) => id.toString() === peer._id.toString())) {
        query = {
          $or: [
            { roomId },
            { recipientId: req.user._id, isBroadcast: true, senderId: peer._id },
          ],
        };
      }
    } else if (peer.role === 'guider' && req.user.role === 'agent') {
      query = {
        $or: [
          { roomId },
          { recipientId: req.user._id, isBroadcast: true, senderId: peer._id },
        ],
      };
    }

    const messages = await Message.find(query)
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    // Mark incoming unread messages as read
    await Message.updateMany(
      { ...query, recipientId: req.user._id, readAt: null },
      { $set: { readAt: new Date() } }
    );

    return res.json({
      roomId,
      messages: messages.reverse(),
    });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/messages/:peerId/read (Marks live incoming messages & merged admin broadcasts as read)
router.patch('/:peerId/read', authenticate, async (req, res, next) => {
  try {
    const { peerId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(peerId)) {
      return res.status(400).json({ error: 'Invalid peerId' });
    }
    const peer = await User.findById(peerId).select('role guiderId isActive').lean();
    if (!peer) {
      return res.status(404).json({ error: 'Chat peer not found' });
    }
    if (!canCommunicate(req.user, peer)) {
      return res.status(403).json({ error: 'Not authorized to access chat with this user' });
    }

    const roomId = buildChatRoomId(req.user.id, peer._id.toString());
    let query = { roomId, recipientId: req.user._id, readAt: null };
    if (peer.role === 'admin' && (req.user.role === 'guider' || req.user.role === 'agent')) {
      const adminIds = await getActiveAdminIds();
      if (adminIds.some((id) => id.toString() === peer._id.toString())) {
        query = {
          recipientId: req.user._id,
          readAt: null,
          $or: [
            { roomId },
            { isBroadcast: true, senderId: peer._id },
          ],
        };
      }
    } else if (peer.role === 'guider' && req.user.role === 'agent') {
      query = {
        recipientId: req.user._id,
        readAt: null,
        $or: [
          { roomId },
          { isBroadcast: true, senderId: peer._id },
        ],
      };
    }

    const result = await Message.updateMany(query, { $set: { readAt: new Date() } });
    return res.json({ markedRead: result.modifiedCount || 0 });
  } catch (err) {
    return next(err);
  }
});

// POST /api/messages
router.post('/', authenticate, async (req, res, next) => {
  try {
    const { recipientId, text, pinId } = req.body || {};
    if (!recipientId || !text || !String(text).trim()) {
      return res.status(400).json({ error: 'recipientId and non-empty text are required' });
    }

    if (typeof recipientId !== 'string' || !/^[0-9a-fA-F]{24}$/.test(recipientId)) {
      return res.status(400).json({ error: 'Invalid recipientId' });
    }

    if (typeof text !== 'string') {
      return res.status(400).json({ error: 'text must be a string' });
    }
    if (text.trim().length > MAX_TEXT_LENGTH) {
      return res.status(400).json({ error: `Message too long (max ${MAX_TEXT_LENGTH} characters)` });
    }

    const recipient = await User.findById(recipientId).select('name role guiderId isActive').lean();
    if (!recipient || !recipient.isActive) {
      return res.status(404).json({ error: 'Recipient not found' });
    }
    if (!canCommunicate(req.user, recipient)) {
      return res.status(403).json({ error: 'Not authorized to message this user' });
    }

    const validPinId = await resolveAccessiblePinId(pinId, req.user, recipient);
    const roomId = buildChatRoomId(req.user.id, recipient._id.toString());
    const created = await Message.create({
      roomId,
      senderId: req.user._id,
      recipientId: recipient._id,
      text: String(text).trim(),
      pinId: validPinId,
      createdAt: new Date(),
    });

    const payload = {
      _id: created._id.toString(),
      roomId,
      type: 'text',
      senderId: req.user.id,
      senderName: req.user.name,
      senderRole: req.user.role,
      recipientId: recipient._id.toString(),
      text: created.text,
      audioUrl: null,
      audioDurationSec: 0,
      isBroadcast: false,
      pinId: created.pinId ? created.pinId.toString() : null,
      createdAt: created.createdAt,
    };

    const io = req.app.get('io');
    if (io) {
      io.to(`user_${recipient._id.toString()}`).emit('chat:message', payload);
      io.to(`user_${req.user.id}`).emit('chat:message', payload);
    }

    // Send push alert when messaging mobile agent or field guider
    if (recipient.role === 'agent' || recipient.role === 'guider') {
      pushInBackground(() =>
        sendPushToUser(recipient._id, {
          title: `Message from ${req.user.name}`,
          body: created.text.slice(0, 140),
          data: {
            type: 'CHAT_MESSAGE',
            senderId: req.user.id,
            senderName: req.user.name,
            senderRole: req.user.role,
          },
        })
      );
    }

    return res.status(201).json({ message: payload });
  } catch (err) {
    return next(err);
  }
});

// POST /api/messages/voice  (1-to-1 Push-to-Talk / Voice Note)
router.post('/voice', authenticate, uploadVoice.single('audio'), async (req, res, next) => {
  try {
    const { recipientId, durationSec, pinId } = req.body || {};
    if (!recipientId) {
      return res.status(400).json({ error: 'recipientId is required' });
    }
    if (!req.file || !req.file.buffer || req.file.buffer.length === 0) {
      return res.status(400).json({ error: 'Audio recording file is required' });
    }

    if (!mongoose.Types.ObjectId.isValid(recipientId)) {
      return res.status(400).json({ error: 'Invalid recipientId' });
    }

    const recipient = await User.findById(recipientId).select('name role guiderId isActive').lean();
    if (!recipient || !recipient.isActive) {
      return res.status(404).json({ error: 'Recipient not found' });
    }
    if (!canCommunicate(req.user, recipient)) {
      return res.status(403).json({ error: 'Not authorized to message this user' });
    }

    if (!verifyAudioBuffer(req.file.buffer).ok) {
      return res.status(400).json({ error: 'Invalid audio file format' });
    }

    const uploaded = await uploadVoiceClip(
      req.file.buffer,
      req.file.mimetype || 'audio/mp4',
      'jgm_fieldforce/voice'
    );

    const rawDur = Number(durationSec);
    const uploadedDur = Number(uploaded.duration);
    const parsedDuration = Math.min(
      600,
      Math.max(1, Math.round(Number.isFinite(rawDur) && rawDur > 0 ? rawDur : Number.isFinite(uploadedDur) ? uploadedDur : 1))
    );
    const validPinId = await resolveAccessiblePinId(pinId, req.user, recipient);
    const roomId = buildChatRoomId(req.user.id, recipient._id.toString());

    const created = await Message.create({
      roomId,
      type: 'voice',
      senderId: req.user._id,
      recipientId: recipient._id,
      text: `Voice message (${parsedDuration}s)`,
      audioUrl: uploaded.url,
      audioDurationSec: parsedDuration,
      audioMimeType: uploaded.mimeType || 'audio/mpeg',
      isBroadcast: false,
      pinId: validPinId,
      createdAt: new Date(),
    });

    const payload = {
      _id: created._id.toString(),
      roomId,
      type: 'voice',
      senderId: req.user.id,
      senderName: req.user.name,
      senderRole: req.user.role,
      recipientId: recipient._id.toString(),
      text: created.text,
      audioUrl: created.audioUrl,
      audioDurationSec: created.audioDurationSec,
      audioMimeType: created.audioMimeType,
      isBroadcast: false,
      pinId: created.pinId ? created.pinId.toString() : null,
      createdAt: created.createdAt,
    };

    const io = req.app.get('io');
    if (io) {
      io.to(`user_${recipient._id.toString()}`).emit('chat:message', payload);
      io.to(`user_${recipient._id.toString()}`).emit('voice:clip', payload);
      io.to(`user_${req.user.id}`).emit('chat:message', payload);
    }

    if (recipient.role === 'agent' || recipient.role === 'guider') {
      const fcmData = {
        type: 'VOICE_MESSAGE',
        senderId: req.user.id,
        senderName: req.user.name,
        senderRole: req.user.role,
      };
      if (created.audioUrl && created.audioUrl.startsWith('https://')) {
        fcmData.audioUrl = created.audioUrl;
      }
      pushInBackground(() =>
        sendPushToUser(recipient._id, {
          title: `Voice from ${req.user.name}`,
          body: `Tap to listen (${parsedDuration}s)`,
          data: fcmData,
        })
      );
    }

    return res.status(201).json({ message: payload });
  } catch (err) {
    return next(err);
  }
});

// POST /api/messages/voice-broadcast  (Guider / Admin Team Walkie-Talkie Broadcast)
router.post(
  '/voice-broadcast',
  authenticate,
  authorize('admin', 'guider'),
  uploadVoice.single('audio'),
  async (req, res, next) => {
    try {
      if (!req.file || !req.file.buffer || req.file.buffer.length === 0) {
        return res.status(400).json({ error: 'Audio recording file is required' });
      }
      if (!verifyAudioBuffer(req.file.buffer).ok) {
        return res.status(400).json({ error: 'Invalid audio file format' });
      }

      const query =
        req.user.role === 'admin'
          ? { role: { $in: ['agent', 'guider'] }, isActive: true }
          : { role: 'agent', isActive: true, guiderId: req.user._id };

      const agents = await User.find(query).select('_id name').lean();
      if (agents.length === 0) {
        return res.status(400).json({ error: 'No active team members found for broadcast' });
      }

      const uploaded = await uploadVoiceClip(
        req.file.buffer,
        req.file.mimetype || 'audio/mp4',
        'jgm_fieldforce/voice-broadcasts'
      );

      const rawDur = Number(req.body?.durationSec);
      const uploadedDur = Number(uploaded.duration);
      const parsedDuration = Math.min(
        600,
        Math.max(1, Math.round(Number.isFinite(rawDur) && rawDur > 0 ? rawDur : Number.isFinite(uploadedDur) ? uploadedDur : 1))
      );
      const now = new Date();

      const docs = agents.map((ag) => ({
        roomId: buildChatRoomId(req.user.id, ag._id.toString()),
        type: 'voice',
        senderId: req.user._id,
        recipientId: ag._id,
        text: `Team broadcast (${parsedDuration}s)`,
        audioUrl: uploaded.url,
        audioDurationSec: parsedDuration,
        audioMimeType: uploaded.mimeType || 'audio/mpeg',
        isBroadcast: true,
        createdAt: now,
      }));

      const inserted = await Message.insertMany(docs);
      const io = req.app.get('io');

      const payloads = inserted.map((doc) => ({
        _id: doc._id.toString(),
        roomId: doc.roomId,
        type: 'voice',
        senderId: req.user.id,
        senderName: req.user.name,
        senderRole: req.user.role,
        recipientId: doc.recipientId.toString(),
        text: doc.text,
        audioUrl: doc.audioUrl,
        audioDurationSec: doc.audioDurationSec,
        audioMimeType: doc.audioMimeType,
        isBroadcast: true,
        createdAt: doc.createdAt,
      }));

      if (io) {
        for (const payload of payloads) {
          io.to(`user_${payload.recipientId}`).emit('chat:message', payload);
          io.to(`user_${payload.recipientId}`).emit('voice:clip', payload);
          io.to(`user_${req.user.id}`).emit('chat:message', payload);
        }
      }

      const broadcastFcmData = {
        type: 'VOICE_BROADCAST',
        senderId: req.user.id,
        senderName: req.user.name,
        senderRole: req.user.role,
      };
      if (uploaded.url && uploaded.url.startsWith('https://')) {
        broadcastFcmData.audioUrl = uploaded.url;
      }

      pushInBackground(() =>
        sendPushToUsers(
          agents.map((ag) => ag._id),
          {
            title: `Team Voice Broadcast from ${req.user.name}`,
            body: `Tap to listen (${parsedDuration}s)`,
            data: broadcastFcmData,
          }
        )
      );

      return res.status(201).json({
        broadcast: {
          audioUrl: uploaded.url,
          audioDurationSec: parsedDuration,
          recipientCount: agents.length,
          createdAt: now,
        },
        messages: payloads,
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.invalidateAdminIdsCache = invalidateAdminIdsCache;
module.exports = router;
