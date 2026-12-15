/**
 * Admin session storage.
 *
 * - The short-lived access token lives only in memory, so it is gone when the tab closes and is not
 *   readable by a script that dumps localStorage.
 * - The refresh token (7 days, single use, rotated on every use) is kept in localStorage so a page reload
 *   keeps the admin signed in. This is the usual trade-off for a cross-origin SPA; the strict CSP
 *   (task 2.5) is what protects it from XSS.
 */
const REFRESH_KEY = 'ecomm_admin_refresh_token';
const LEGACY_TOKEN_KEY = 'ecomm_admin_token';

let accessToken: string | null = null;

// Old builds stored a long-lived access token in localStorage; discard it.
try {
  localStorage.removeItem(LEGACY_TOKEN_KEY);
} catch {
  // storage unavailable
}

export function getToken(): string | null {
  return accessToken;
}

export function getRefreshToken(): string | null {
  return localStorage.getItem(REFRESH_KEY);
}

export function hasSession(): boolean {
  return Boolean(accessToken || getRefreshToken());
}

export function setSession(tokens: { token: string; refreshToken: string }): void {
  accessToken = tokens.token;
  localStorage.setItem(REFRESH_KEY, tokens.refreshToken);
}

export function clearToken(): void {
  accessToken = null;
  localStorage.removeItem(REFRESH_KEY);
}
