import Constants from 'expo-constants';
import { Platform } from 'react-native';

const DEFAULT_API_PORT = process.env.EXPO_PUBLIC_API_PORT ?? '4000';

/**
 * Host of the machine running the Expo dev server, as seen by this device
 * (e.g. "192.168.1.20" from hostUri "192.168.1.20:8081"). The backend runs on
 * the same machine, so this is the IP the app should call.
 */
function getDevServerHost(): string | null {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    return window.location.hostname || null;
  }

  const hostUri = Constants.expoConfig?.hostUri ?? Constants.expoGoConfig?.debuggerHost;

  if (!hostUri) {
    return null;
  }

  const host = hostUri.split(':')[0];
  return host || null;
}

/**
 * EXPO_PUBLIC_API_BASE_URL set to a URL → used as-is (e.g. the Render backend).
 * Unset or "auto" → http://<dev-server IP>:<EXPO_PUBLIC_API_PORT|4000>.
 */
function resolveApiBaseUrl(): string {
  const configured = process.env.EXPO_PUBLIC_API_BASE_URL?.trim();

  if (configured && configured.toLowerCase() !== 'auto') {
    // A release build must never talk to the API over plain http or to an unfilled placeholder (see eas.json).
    if (!__DEV__ && (!/^https:\/\//i.test(configured) || /REPLACE-WITH/i.test(configured))) {
      throw new Error(
        'EXPO_PUBLIC_API_BASE_URL must be a real https URL in release builds. Check the build profile in mobile/eas.json.'
      );
    }
    return configured;
  }

  const host = getDevServerHost();
  return `http://${host ?? 'localhost'}:${DEFAULT_API_PORT}`;
}

/** A value from the build config; empty or an unfilled eas.json placeholder counts as not set. */
function configured(value: string | undefined): string {
  const trimmed = value?.trim() ?? '';
  return /REPLACE-WITH/i.test(trimmed) ? '' : trimmed;
}

export const env = {
  // MSG91 OTP widget. Public by design (they ship inside the app); the MSG91 auth key belongs to the backend only.
  msg91WidgetId: configured(process.env.EXPO_PUBLIC_MSG91_WIDGET_ID),
  msg91WidgetToken: configured(process.env.EXPO_PUBLIC_MSG91_WIDGET_TOKEN),
  apiBaseUrl: resolveApiBaseUrl(),
  debugApi: process.env.EXPO_PUBLIC_DEBUG_API !== 'false',
  supportPhone: process.env.EXPO_PUBLIC_SUPPORT_PHONE ?? '+919876543210',
  supportEmail: process.env.EXPO_PUBLIC_SUPPORT_EMAIL ?? 'support@tharaboutique.com',
  supportWhatsApp: process.env.EXPO_PUBLIC_SUPPORT_WHATSAPP ?? '919876543210',
} as const;
