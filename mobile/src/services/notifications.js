import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { apiRequest } from './api';
import { getMobileSocket } from './socket';

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    // Only suppress foreground remote push when Socket.io is actively connected (avoids missed alerts)
    const isRemotePush = notification?.request?.trigger?.type === 'push';
    const socketLive = Boolean(getMobileSocket()?.connected);
    const shouldShow = !isRemotePush || !socketLive;
    return {
      shouldShowAlert: shouldShow,
      shouldPlaySound: shouldShow,
      shouldSetBadge: true,
    };
  },
});

export async function setupAndroidNotificationChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('jgm-dispatch-alerts', {
    name: 'JGM Pin Dispatch & Chat Alerts',
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 300, 200, 300],
    lightColor: '#2563eb',
    sound: 'default',
  });
}

export async function registerFcmPushToken() {
  try {
    await setupAndroidNotificationChannel();

    if (!Device.isDevice) {
      return null;
    }

    const { status: existing } = await Notifications.getPermissionsAsync();
    let finalStatus = existing;
    if (existing !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }

    if (finalStatus !== 'granted') {
      return null;
    }

    const deviceToken = await Notifications.getDevicePushTokenAsync();
    const tokenString = deviceToken?.data;
    if (tokenString) {
      await apiRequest('/api/auth/fcm-token', {
        method: 'POST',
        body: { fcmToken: tokenString },
      });
    }
    return tokenString || null;
  } catch (err) {
    console.warn('[Notifications] FCM token registration skipped:', err.message);
    return null;
  }
}

export function subscribeFcmTokenRotation() {
  try {
    return Notifications.addPushTokenListener((tokenData) => {
      const nextToken = tokenData?.data;
      if (nextToken && typeof nextToken === 'string') {
        apiRequest('/api/auth/fcm-token', {
          method: 'POST',
          body: { fcmToken: nextToken },
        }).catch(() => {});
      }
    });
  } catch {
    return { remove: () => {} };
  }
}

export async function presentLocalAlert(title, body, data = {}) {
  try {
    await setupAndroidNotificationChannel();
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        data,
        sound: 'default',
      },
      trigger: Platform.OS === 'android' ? { channelId: 'jgm-dispatch-alerts' } : null,
    });
  } catch {
    // ignore local alert failure
  }
}
