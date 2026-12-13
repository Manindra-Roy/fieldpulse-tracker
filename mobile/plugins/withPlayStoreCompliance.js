const {
  withAndroidManifest,
  withGradleProperties,
  withProjectBuildGradle,
} = require('@expo/config-plugins');

const ALWAYS_BLOCKED_PERMISSIONS = [
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.READ_MEDIA_IMAGES',
  'android.permission.READ_MEDIA_VIDEO',
];

const PLAYSTORE_BLOCKED_PERMISSIONS = [
  ...ALWAYS_BLOCKED_PERMISSIONS,
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  'android.permission.REQUEST_INSTALL_PACKAGES',
];

/**
 * Configures Google Play Store compliance for Android builds:
 * - Targets Android 15 (API 35) per Google Play target-SDK policy.
 * - Strips unnecessary/restricted permissions (SYSTEM_ALERT_WINDOW, legacy storage,
 *   and on playstore builds REQUEST_IGNORE_BATTERY_OPTIMIZATIONS & REQUEST_INSTALL_PACKAGES).
 */
module.exports = function withPlayStoreCompliance(config) {
  const isPlayStore = process.env.EXPO_PUBLIC_DISTRIBUTION_CHANNEL === 'playstore';
  const blockedPermissions = isPlayStore
    ? PLAYSTORE_BLOCKED_PERMISSIONS
    : ALWAYS_BLOCKED_PERMISSIONS;

  config = withGradleProperties(config, (modConfig) => {
    const items = modConfig.modResults;
    const setProp = (key, value) => {
      const idx = items.findIndex((i) => i.type === 'property' && i.key === key);
      const entry = { type: 'property', key, value };
      if (idx >= 0) items[idx] = entry;
      else items.push(entry);
    };
    setProp('android.compileSdkVersion', '35');
    setProp('android.targetSdkVersion', '35');
    return modConfig;
  });

  config = withProjectBuildGradle(config, (modConfig) => {
    let contents = modConfig.modResults.contents;
    contents = contents.replace(
      /targetSdkVersion\s*=\s*Integer\.parseInt\(findProperty\('android\.targetSdkVersion'\)\s*\?:\s*'34'\)/,
      "targetSdkVersion = Integer.parseInt(findProperty('android.targetSdkVersion') ?: '35')"
    );
    modConfig.modResults.contents = contents;
    return modConfig;
  });

  config = withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;
    manifest.$ = manifest.$ || {};
    if (!manifest.$['xmlns:tools']) {
      manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
    }

    manifest['uses-permission'] = manifest['uses-permission'] || [];
    const perms = manifest['uses-permission'];

    for (const permName of blockedPermissions) {
      const existing = perms.filter((p) => p.$?.['android:name'] === permName);
      if (existing.length > 0) {
        existing[0].$['tools:node'] = 'remove';
        // Remove duplicate entries if any
        for (let i = perms.length - 1; i >= 0; i -= 1) {
          if (perms[i] !== existing[0] && perms[i].$?.['android:name'] === permName) {
            perms.splice(i, 1);
          }
        }
      } else {
        perms.push({
          $: {
            'android:name': permName,
            'tools:node': 'remove',
          },
        });
      }
    }

    return modConfig;
  });

  return config;
};
