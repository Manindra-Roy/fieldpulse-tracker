const { withAppBuildGradle, withGradleProperties } = require('@expo/config-plugins');

/**
 * Shrinks direct-distribution production Android APKs (~138 MB -> ~35-40 MB):
 * 1. Filters native ABIs to real Android phones only (arm64-v8a, armeabi-v7a),
 *    stripping ~67 MB of emulator-only x86/x86_64 binaries (including WebRTC & MLKit).
 * 2. Enables expo.useLegacyPackaging=true to DEFLATE-compress .so libraries inside the APK.
 */
module.exports = function withSlimReleaseApk(config) {
  config = withGradleProperties(config, (modConfig) => {
    const items = modConfig.modResults;
    const setProp = (key, value) => {
      const idx = items.findIndex((i) => i.type === 'property' && i.key === key);
      const entry = { type: 'property', key, value };
      if (idx >= 0) items[idx] = entry;
      else items.push(entry);
    };

    setProp('reactNativeArchitectures', 'armeabi-v7a,arm64-v8a');
    setProp('expo.useLegacyPackaging', 'true');
    return modConfig;
  });

  config = withAppBuildGradle(config, (modConfig) => {
    let contents = modConfig.modResults.contents;
    if (!contents.includes('abiFilters')) {
      contents = contents.replace(
        /(defaultConfig\s*\{[\s\S]*?versionName\s+["'][^"']+["'])/,
        `$1\n        ndk {\n            abiFilters "arm64-v8a", "armeabi-v7a"\n        }`
      );
    }
    modConfig.modResults.contents = contents;
    return modConfig;
  });

  return config;
};
