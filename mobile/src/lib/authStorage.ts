import * as SecureStore from 'expo-secure-store';

// Both tokens live in the platform keystore (Keychain / Android Keystore), never in AsyncStorage.
const TOKEN_KEY = 'ecomm_mobile_token';
const REFRESH_KEY = 'ecomm_mobile_refresh_token';

export async function getToken(): Promise<string | null> {
  return SecureStore.getItemAsync(TOKEN_KEY);
}

export async function getRefreshToken(): Promise<string | null> {
  return SecureStore.getItemAsync(REFRESH_KEY);
}

/** Store a fresh access + refresh token pair. */
export async function setSession(tokens: { token: string; refreshToken: string }): Promise<void> {
  await SecureStore.setItemAsync(TOKEN_KEY, tokens.token);
  await SecureStore.setItemAsync(REFRESH_KEY, tokens.refreshToken);
}

export async function clearToken(): Promise<void> {
  await SecureStore.deleteItemAsync(TOKEN_KEY);
  await SecureStore.deleteItemAsync(REFRESH_KEY);
}
