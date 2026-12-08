const { withAndroidManifest } = require('@expo/config-plugins');

/**
 * Enables android:usesCleartextTraffic="true" ONLY when EXPO_PUBLIC_ALLOW_CLEARTEXT=true
 * (used for local Wi-Fi testing builds against http://192.168.x.x:4000).
 * Production builds keep cleartext disabled (HTTPS-only).
 */
module.exports = function withCleartextTraffic(config) {
  const allowCleartext = process.env.EXPO_PUBLIC_ALLOW_CLEARTEXT === 'true';

  return withAndroidManifest(config, (modConfig) => {
    const app = modConfig.modResults.manifest.application?.[0];
    if (app && app.$) {
      app.$['android:usesCleartextTraffic'] = allowCleartext ? 'true' : 'false';
      // Disable Android Auto Backup so SecureStore Keystore entries never corrupt on device transfer
      // and offline SQLite GPS telemetry is never backed up in cleartext.
      app.$['android:allowBackup'] = 'false';
    }
    return modConfig;
  });
};
