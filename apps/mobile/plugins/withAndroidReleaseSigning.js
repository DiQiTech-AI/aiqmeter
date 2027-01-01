const { withAppBuildGradle, withGradleProperties } = require("expo/config-plugins");

const RELEASE_SIGNING_BLOCK = `        release {
            def uploadStoreFile = findProperty('AIQMETER_UPLOAD_STORE_FILE') ?: System.getenv('AIQMETER_UPLOAD_STORE_FILE')
            def uploadStorePassword = findProperty('AIQMETER_UPLOAD_STORE_PASSWORD') ?: System.getenv('AIQMETER_UPLOAD_STORE_PASSWORD')
            def uploadKeyAlias = findProperty('AIQMETER_UPLOAD_KEY_ALIAS') ?: System.getenv('AIQMETER_UPLOAD_KEY_ALIAS')
            def uploadKeyPassword = findProperty('AIQMETER_UPLOAD_KEY_PASSWORD') ?: System.getenv('AIQMETER_UPLOAD_KEY_PASSWORD')
            if (uploadStoreFile) {
                storeFile file(uploadStoreFile)
                storePassword uploadStorePassword
                keyAlias uploadKeyAlias
                keyPassword uploadKeyPassword
            }
        }`;

function withAndroidReleaseSigning(config) {
  config = withGradleProperties(config, (mod) => {
    const upsert = (key, value) => {
      const idx = mod.modResults.findIndex(
        (item) => item.type === "property" && item.key === key,
      );
      if (idx >= 0) {
        mod.modResults[idx].value = value;
      } else {
        mod.modResults.push({ type: "property", key, value });
      }
    };
    upsert("android.enableMinifyInReleaseBuilds", "true");
    upsert("android.enableShrinkResourcesInReleaseBuilds", "true");
    return mod;
  });

  config = withAppBuildGradle(config, (mod) => {
    let contents = mod.modResults.contents;
    if (!contents.includes("AIQMETER_UPLOAD_STORE_FILE")) {
      contents = contents.replace(
        /(signingConfigs\s*\{\s*debug\s*\{[\s\S]*?\n\s*\})/,
        `$1\n${RELEASE_SIGNING_BLOCK}`,
      );
      contents = contents.replace(
        /(\s*release\s*\{\s*(?:\/\/[^\n]*\n\s*)*)signingConfig signingConfigs\.debug/,
        `$1def hasUploadKey = (findProperty('AIQMETER_UPLOAD_STORE_FILE') ?: System.getenv('AIQMETER_UPLOAD_STORE_FILE')) != null\n            signingConfig hasUploadKey ? signingConfigs.release : signingConfigs.debug`,
      );
    }
    mod.modResults.contents = contents;
    return mod;
  });

  return config;
}

module.exports = withAndroidReleaseSigning;
