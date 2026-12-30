import { ApiClientError, apiRequest, createSessionRefresher } from '@ecomm/shared/apiClient';
import type { ApiClientOptions } from '@ecomm/shared/apiClient';
import { env } from '@/config/env';
import { clearToken, getRefreshToken, getToken, setSession } from '@/lib/authStorage';

export { ApiClientError };

const refreshSession = createSessionRefresher({
  baseUrl: env.apiBaseUrl,
  getRefreshToken,
  saveSession: setSession,
  clearSession: clearToken,
  // Refresh tokens are single use and all tabs share one, so only one tab may renew at a time; the next
  // one then reads the new token. (Browsers without the Web Locks API renew as before.)
  runExclusive: navigator.locks
    ? async (renew) => await navigator.locks.request('admin-session-refresh', renew)
    : undefined,
});

export const apiClient: ApiClientOptions = {
  baseUrl: env.apiBaseUrl,
  getToken,
  refreshSession,
  onUnauthorized: () => {
    clearToken();
    if (window.location.pathname !== '/login') {
      window.location.href = '/login';
    }
  },
};

export function request<T>(path: string, init?: RequestInit): Promise<T> {
  return apiRequest<T>(path, { ...init, client: apiClient });
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.details) {
      const firstField = Object.values(error.details)[0]?.[0];
      if (firstField) return firstField;
    }
    return error.message;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return 'Something went wrong';
}
