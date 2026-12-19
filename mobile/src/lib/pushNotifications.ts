import { Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { notificationsApi } from '@/api/notifications';

/**
 * Push notifications (Expo push service).
 * - Remote push does not work in Expo Go: use a development or store build (`eas build --profile development`).
 * - Permission is asked once, after the customer's first order or booking, never at launch.
 * - The device token is sent to the API after login and removed on logout.
 * Device tokens are never logged.
 */

const TOKEN_KEY = 'ecomm_push_token';
const PROMPTED_KEY = 'ecomm_push_prompted';
const ANDROID_CHANNEL_ID = 'default';

export type PushTarget = { entityType: 'order' | 'booking'; entityId: string };

/** Shows alerts while the app is open too. */
export function configureForegroundNotifications(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

function isExpoGo(): boolean {
  return Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
}

/** False on simulators, on the web and in Expo Go, where a push token cannot be issued. */
export function isPushSupported(): boolean {
  return Device.isDevice && !isExpoGo() && (Platform.OS === 'ios' || Platform.OS === 'android');
}

async function ensureAndroidChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
    name: 'Orders and bookings',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#AD1457',
  });
}

export type PushPermission = 'granted' | 'denied' | 'undetermined';

export async function getPushPermission(): Promise<PushPermission> {
  const { status } = await Notifications.getPermissionsAsync();
  if (status === 'granted') return 'granted';
  return status === 'denied' ? 'denied' : 'undetermined';
}

function projectId(): string | undefined {
  const fromConfig = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
  return fromConfig ?? Constants.easConfig?.projectId;
}

/** Gets this device's Expo push token and registers it with the API. Returns false when push is not possible. */
async function registerToken(): Promise<boolean> {
  const id = projectId();
  if (!id) return false;
  await ensureAndroidChannel();
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });
  await notificationsApi.registerDevice({
    token,
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    deviceName: Device.deviceName ?? Device.modelName ?? null,
  });
  await SecureStore.setItemAsync(TOKEN_KEY, token);
  return true;
}

/**
 * After login / app start: if permission was already given, register (or refresh) the token silently.
 * Never shows a permission dialog.
 */
export async function syncPushToken(): Promise<void> {
  try {
    if (!isPushSupported()) return;
    if ((await getPushPermission()) !== 'granted') return;
    await registerToken();
  } catch {
    // Push is a convenience: never surface errors to the customer.
  }
}

/** Asks for permission (once, after the first order or booking) and registers the device. */
export async function promptForPushAfterFirstPurchase(): Promise<void> {
  try {
    if (!isPushSupported()) return;
    if (await SecureStore.getItemAsync(PROMPTED_KEY)) return;
    await SecureStore.setItemAsync(PROMPTED_KEY, '1');
    if ((await getPushPermission()) === 'undetermined') {
      await ensureAndroidChannel(); // Android 13+ asks only once a channel exists
      const result = await Notifications.requestPermissionsAsync();
      if (result.status !== 'granted') return;
    }
    await syncPushToken();
  } catch {
    // ignore
  }
}

/** User tapped "Allow notifications" in settings. Returns the resulting permission. */
export async function requestPushPermission(): Promise<PushPermission> {
  try {
    await ensureAndroidChannel();
    const result = await Notifications.requestPermissionsAsync();
    if (result.status === 'granted') await syncPushToken();
  } catch {
    // ignore
  }
  return getPushPermission();
}

/** Call BEFORE the session is cleared (the request needs the login). Best effort. */
export async function unregisterPushToken(): Promise<void> {
  try {
    const token = await SecureStore.getItemAsync(TOKEN_KEY);
    if (!token) return;
    // Never let a bad network hold up signing out.
    await Promise.race([
      notificationsApi.unregisterDevice(token),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000)),
    ]);
    await SecureStore.deleteItemAsync(TOKEN_KEY);
  } catch {
    // offline: the server also drops tokens Expo reports as dead
  }
}

/** Reads where a tapped notification should go (the API sends `{ entityType, entityId }`). */
export function targetFromNotification(
  response: Notifications.NotificationResponse
): PushTarget | null {
  const data = response.notification.request.content.data as
    | { entityType?: string; entityId?: string }
    | undefined;
  if (!data?.entityId) return null;
  if (data.entityType === 'order' || data.entityType === 'booking') {
    return { entityType: data.entityType, entityId: data.entityId };
  }
  return null;
}
