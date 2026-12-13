const fs = require('fs');
const path = require('path');
const baseConfig = require('./app.json');

const PLAYSTORE_STRIPPED_PERMISSIONS = new Set([
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  'android.permission.REQUEST_INSTALL_PACKAGES',
]);

const ALWAYS_BLOCKED_PERMISSIONS = [
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.READ_MEDIA_IMAGES',
  'android.permission.READ_MEDIA_VIDEO',
];

module.exports = () => {
  const isPlayStore = process.env.EXPO_PUBLIC_DISTRIBUTION_CHANNEL === 'playstore';
  const basePermissions = Array.isArray(baseConfig.expo.android?.permissions)
    ? baseConfig.expo.android.permissions
    : [];
  const filteredPermissions = isPlayStore
    ? basePermissions.filter((perm) => !PLAYSTORE_STRIPPED_PERMISSIONS.has(perm))
    : basePermissions;

  const blockedPermissions = isPlayStore
    ? [...ALWAYS_BLOCKED_PERMISSIONS, ...PLAYSTORE_STRIPPED_PERMISSIONS]
    : ALWAYS_BLOCKED_PERMISSIONS;

  const expo = {
    ...baseConfig.expo,
    android: {
      ...baseConfig.expo.android,
      permissions: filteredPermissions,
      blockedPermissions,
    },
  };

  // Automatically enable native Android FCM when google-services.json or EAS file secret is present
  const envGoogleServices = process.env.GOOGLE_SERVICES_JSON;
  const localGoogleServices = path.resolve(__dirname, 'google-services.json');
  if (envGoogleServices) {
    expo.android.googleServicesFile = envGoogleServices;
  } else if (fs.existsSync(localGoogleServices)) {
    expo.android.googleServicesFile = './google-services.json';
  }

  return { expo };
};
