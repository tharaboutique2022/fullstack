const { getSentryExpoConfig } = require('@sentry/react-native/metro');

/** @type {import('expo/metro-config').MetroConfig} */
// Same as expo's default config, plus Debug IDs so release builds can be symbolicated in Sentry.
const config = getSentryExpoConfig(__dirname);

module.exports = config;
