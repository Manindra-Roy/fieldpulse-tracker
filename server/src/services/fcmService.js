const { getMessagingClient, isFirebaseReady } = require('../config/firebase');
const User = require('../models/User');

/**
 * Sends a Firebase Cloud Messaging push notification to a user by userId or direct token.
 * Never throws; safely logs failures so business logic is never blocked.
 */
async function sendPushToUser(userId, { title, body, data = {} }) {
  try {
    if (!isFirebaseReady()) {
      return { sent: false, reason: 'firebase_not_configured' };
    }

    const user = await User.findById(userId).select('fcmToken name isActive').lean();
    if (!user || !user.isActive || !user.fcmToken) {
      return { sent: false, reason: 'no_fcm_token' };
    }

    // FCM data values must all be strings
    const stringData = Object.entries(data).reduce((acc, [key, value]) => {
      acc[key] = value === undefined || value === null ? '' : String(value);
      return acc;
    }, {});

    const message = {
      token: user.fcmToken,
      notification: {
        title,
        body,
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
    if (
      err.code === 'messaging/registration-token-not-registered' ||
      err.code === 'messaging/invalid-registration-token'
    ) {
      await User.findByIdAndUpdate(userId, { $set: { fcmToken: null } }).catch(() => {});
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
    const staleUserIds = [];

    const messaging = getMessagingClient();
    if (!messaging) {
      return { sentCount: 0 };
    }
    for (let i = 0; i < validTargets.length; i += 500) {
      const slice = validTargets.slice(i, i + 500);
      const res = await messaging.sendEachForMulticast({
        tokens: slice.map((u) => u.fcmToken),
        notification: { title, body },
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
      (res.responses || []).forEach((r, idx) => {
        if (
          !r.success &&
          (r.error?.code === 'messaging/registration-token-not-registered' ||
            r.error?.code === 'messaging/invalid-registration-token')
        ) {
          staleUserIds.push(slice[idx]._id);
        }
      });
    }

    if (staleUserIds.length > 0) {
      await User.updateMany({ _id: { $in: staleUserIds } }, { $set: { fcmToken: null } }).catch(
        () => {}
      );
    }

    return { sentCount };
  } catch (err) {
    console.warn('[FCM] Multicast push error:', err.message);
    return { sentCount: 0, reason: err.message };
  }
}

module.exports = { sendPushToUser, sendPushToUsers };
