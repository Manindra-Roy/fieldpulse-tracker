const { getMessagingClient, isFirebaseReady } = require('../config/firebase');
const User = require('../models/User');

const INVALID_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
  'messaging/mismatched-credential',
]);

function isInvalidTokenError(code) {
  return INVALID_TOKEN_CODES.has(code);
}

function safeFcmText(val, maxLen) {
  return String(val || '').slice(0, maxLen);
}

/**
 * Sends a Firebase Cloud Messaging push notification to a user by userId or direct token.
 * Never throws; safely logs failures so business logic is never blocked.
 */
async function sendPushToUser(userId, { title, body, data = {} }) {
  let targetToken = null;
  try {
    if (!isFirebaseReady()) {
      return { sent: false, reason: 'firebase_not_configured' };
    }

    const user = await User.findById(userId).select('fcmToken name isActive').lean();
    if (!user || !user.isActive || !user.fcmToken) {
      return { sent: false, reason: 'no_fcm_token' };
    }
    targetToken = user.fcmToken;

    // FCM data values must all be strings
    const stringData = Object.entries(data).reduce((acc, [key, value]) => {
      acc[key] = value === undefined || value === null ? '' : String(value);
      return acc;
    }, {});

    const message = {
      token: targetToken,
      notification: {
        title: safeFcmText(title, 100),
        body: safeFcmText(body, 140),
      },
      data: stringData,
      android: {
        priority: 'high',
        notification: {
          channelId: 'jgm-dispatch-alerts',
          sound: 'default',
          priority: 'max',
        },
      },
    };

    const messaging = getMessagingClient();
    if (!messaging) {
      return { sent: false, reason: 'firebase_not_configured' };
    }
    const messageId = await messaging.send(message);
    return { sent: true, messageId };
  } catch (err) {
    console.warn(`[FCM] Push failed for user ${userId}:`, err.message);
    if (targetToken && isInvalidTokenError(err.code)) {
      await User.updateOne(
        { _id: userId, fcmToken: targetToken },
        { $set: { fcmToken: null } }
      ).catch(() => {});
    }
    return { sent: false, reason: err.message };
  }
}

/**
 * Batch multicast push helper for team broadcasts (chunks of 500 per FCM limits).
 */
async function sendPushToUsers(userIds, { title, body, data = {} }) {
  try {
    if (!isFirebaseReady() || !Array.isArray(userIds) || userIds.length === 0) {
      return { sentCount: 0 };
    }

    const users = await User.find({
      _id: { $in: userIds },
      isActive: true,
      fcmToken: { $ne: null },
    })
      .select('_id fcmToken')
      .lean();

    const validTargets = users.filter((u) => u.fcmToken && String(u.fcmToken).trim().length > 0);
    if (validTargets.length === 0) return { sentCount: 0 };

    const stringData = Object.entries(data).reduce((acc, [key, value]) => {
      acc[key] = value === undefined || value === null ? '' : String(value);
      return acc;
    }, {});

    let sentCount = 0;
    const safeTitle = safeFcmText(title, 100);
    const safeBody = safeFcmText(body, 140);

    const messaging = getMessagingClient();
    if (!messaging) {
      return { sentCount: 0 };
    }
    for (let i = 0; i < validTargets.length; i += 500) {
      const slice = validTargets.slice(i, i + 500);
      try {
        const res = await messaging.sendEachForMulticast({
          tokens: slice.map((u) => u.fcmToken),
          notification: { title: safeTitle, body: safeBody },
          data: stringData,
          android: {
            priority: 'high',
            notification: {
              channelId: 'jgm-dispatch-alerts',
              sound: 'default',
              priority: 'max',
            },
          },
        });
        sentCount += res.successCount || 0;

        const staleOps = [];
        (res.responses || []).forEach((r, idx) => {
          if (!r.success && isInvalidTokenError(r.error?.code)) {
            staleOps.push({
              updateOne: {
                filter: { _id: slice[idx]._id, fcmToken: slice[idx].fcmToken },
                update: { $set: { fcmToken: null } },
              },
            });
          }
        });
        if (staleOps.length > 0) {
          await User.bulkWrite(staleOps, { ordered: false }).catch(() => {});
        }
      } catch (chunkErr) {
        console.warn('[FCM] Multicast chunk error:', chunkErr.message);
      }
    }

    return { sentCount };
  } catch (err) {
    console.warn('[FCM] Multicast push error:', err.message);
    return { sentCount: 0, reason: err.message };
  }
}

module.exports = { sendPushToUser, sendPushToUsers };
