/**
 * Dynamic part of the Expo config. app.json holds the production values; development and staging builds get their own
 * name and app id so they install next to the store app instead of replacing it (EXPO_PUBLIC_APP_ENV comes from the
 * EAS build profile in eas.json).
 */
const fs = require('node:fs');
const path = require('node:path');

/** Android push needs the Firebase file (it lists every package name). It is optional so builds work without it. */
function withFirebase(config) {
  if (!fs.existsSync(path.join(__dirname, 'google-services.json'))) return config;
  return { ...config, android: { ...config.android, googleServicesFile: './google-services.json' } };
}

module.exports = ({ config }) => {
  const appEnv = process.env.EXPO_PUBLIC_APP_ENV ?? 'development';
  if (appEnv === 'production') return withFirebase(config);

  const staging = appEnv === 'staging';
  const suffix = staging ? 'staging' : 'dev';
  return withFirebase({
    ...config,
    name: `${config.name} (${staging ? 'Staging' : 'Dev'})`,
    ios: { ...config.ios, bundleIdentifier: `${config.ios.bundleIdentifier}.${suffix}` },
    android: { ...config.android, package: `${config.android.package}.${suffix}` },
  });
};
