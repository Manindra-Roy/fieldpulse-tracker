const { withAppBuildGradle } = require('@expo/config-plugins');

/**
 * Configures Android release signing from mobile/release-signing.properties (gitignored)
 * when present, so `expo prebuild --clean` produces a properly signed production release APK
 * instead of signing release builds with debug.keystore.
 */
module.exports = function withReleaseSigning(config) {
  // On EAS Cloud, EAS manages production release keystore signing automatically
  if (process.env.EAS_BUILD === 'true') {
    return config;
  }

  return withAppBuildGradle(config, (modConfig) => {
    let contents = modConfig.modResults.contents;
    if (contents.includes('release-signing.properties')) {
      return modConfig;
    }

    const signingLoader = `
def releaseSigningPropsFile = rootProject.file("../release-signing.properties")
def releaseSigningProps = new Properties()
if (releaseSigningPropsFile.exists()) {
    releaseSigningPropsFile.withInputStream { releaseSigningProps.load(it) }
}
`;

    contents = contents.replace(/android\s*\{/, `${signingLoader}\nandroid {`);

    contents = contents.replace(
      /signingConfigs\s*\{([\s\S]*?)debug\s*\{([\s\S]*?)\}/,
      (match) => `${match}
        release {
            if (releaseSigningPropsFile.exists()) {
                storeFile file(releaseSigningProps.getProperty('storeFile'))
                storePassword releaseSigningProps.getProperty('storePassword')
                keyAlias releaseSigningProps.getProperty('keyAlias')
                keyPassword releaseSigningProps.getProperty('keyPassword')
            }
        }`
    );

    contents = contents.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/,
      `$1if (releaseSigningPropsFile.exists()) {\n                signingConfig signingConfigs.release\n            } else if (gradle.startParameter.taskNames.any { it.toLowerCase().contains("release") }) {\n                throw new GradleException("Missing mobile/release-signing.properties for local release build")\n            }`
    );

    modConfig.modResults.contents = contents;
    return modConfig;
  });
};
