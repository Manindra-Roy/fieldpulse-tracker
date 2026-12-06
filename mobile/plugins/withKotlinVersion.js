const { withGradleProperties, withProjectBuildGradle } = require('@expo/config-plugins');

const TARGET_KOTLIN_VERSION = '1.9.25';

/**
 * Ensures Android Gradle resolves kotlin-gradle-plugin 1.9.25 (matching Expo SDK 52's
 * Compose Compiler 1.5.15) instead of React Native 0.76.6's transitive 1.9.24 pin.
 */
module.exports = function withKotlinVersion(config) {
  config = withGradleProperties(config, (modConfig) => {
    const items = modConfig.modResults;
    const idx = items.findIndex((i) => i.type === 'property' && i.key === 'android.kotlinVersion');
    const entry = { type: 'property', key: 'android.kotlinVersion', value: TARGET_KOTLIN_VERSION };
    if (idx >= 0) items[idx] = entry;
    else items.push(entry);
    return modConfig;
  });

  config = withProjectBuildGradle(config, (modConfig) => {
    let contents = modConfig.modResults.contents;

    contents = contents.replace(
      /classpath\(['"]org\.jetbrains\.kotlin:kotlin-gradle-plugin['"]\)/g,
      `classpath("org.jetbrains.kotlin:kotlin-gradle-plugin:${TARGET_KOTLIN_VERSION}")`
    );

    if (!contents.includes('kotlin-gradle-plugin:' + TARGET_KOTLIN_VERSION) || !contents.includes('resolutionStrategy')) {
      contents = contents.replace(
        /buildscript\s*\{/,
        `buildscript {\n    configurations.all {\n        resolutionStrategy {\n            force "org.jetbrains.kotlin:kotlin-gradle-plugin:${TARGET_KOTLIN_VERSION}"\n        }\n    }`
      );
    }

    modConfig.modResults.contents = contents;
    return modConfig;
  });

  return config;
};
