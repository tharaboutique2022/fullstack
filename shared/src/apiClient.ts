import type { ApiErrorResponse, ApiSuccessResponse } from './api.types';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, string[]>;

  constructor(status: number, body: ApiErrorResponse['error']) {
    super(body.message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = body.code;
    this.details = body.details;
  }
}

export interface ApiRequestLog {
  method: string;
  path: string;
  url: string;
  hasAuth: boolean;
  body?: unknown;
}

export interface ApiResponseLog {
  method: string;
  path: string;
  url: string;
  status: number;
  durationMs: number;
  ok: boolean;
  code?: string;
  error?: string;
}

export interface ApiClientLogger {
  onRequest?: (log: ApiRequestLog) => void;
  onResponse?: (log: ApiResponseLog) => void;
}

const RENEWAL_FAILED = 'Could not reach the server to renew your session. Check your network and try again.';

export interface ApiClientOptions {
  baseUrl: string;
  getToken?: () => string | null | Promise<string | null>;
  onUnauthorized?: () => void;
  /**
   * Called once when a request gets 401. Resolve true if the session was renewed (the request is then
   * retried a single time with the new access token); false if the user must sign in again.
   */
  refreshSession?: () => Promise<boolean>;
  logger?: ApiClientLogger;
}

export interface SessionTokens {
  token: string;
  refreshToken: string;
}

export interface SessionRefresherOptions {
  baseUrl: string;
  getRefreshToken: () => string | null | Promise<string | null>;
  saveSession: (tokens: SessionTokens) => void | Promise<void>;
  /** Called when the server rejects the refresh token (revoked, expired, reused). */
  clearSession: () => void | Promise<void>;
  timeoutMs?: number;
  /** Runs a renewal while holding a lock shared with whoever else uses the same refresh token (browser tabs). */
  runExclusive?: (renew: () => Promise<boolean>) => Promise<boolean>;
}

/**
 * Builds the `refreshSession` callback for ApiClientOptions. Concurrent 401s share one in-flight refresh,
 * which matters because refresh tokens are single use: a second parallel call would look like token theft.
 * Only a 401/400 clears the stored tokens and resolves false. A network or server failure throws, so the
 * request fails without signing the user out (they may just be offline).
 */
export function createSessionRefresher(options: SessionRefresherOptions): () => Promise<boolean> {
  let inFlight: Promise<boolean> | null = null;

  async function run(): Promise<boolean> {
    const refreshToken = await options.getRefreshToken();
    if (!refreshToken) return false;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), options.timeoutMs ?? 15000);
    try {
      const response = await fetch(`${options.baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
        signal: controller.signal,
      });
      if (response.status === 401 || response.status === 400) {
        await options.clearSession();
        return false;
      }
      if (!response.ok) throw new Error(RENEWAL_FAILED);
      const payload = (await response.json()) as ApiSuccessResponse<SessionTokens>;
      if (!payload.success || !payload.data?.token || !payload.data.refreshToken) throw new Error(RENEWAL_FAILED);
      await options.saveSession({ token: payload.data.token, refreshToken: payload.data.refreshToken });
      return true;
    } catch {
      throw new Error(RENEWAL_FAILED);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  return () => {
    if (!inFlight) {
      inFlight = (options.runExclusive ? options.runExclusive(run) : run()).finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  };
}

/** Auth calls made without a session. Everything else, `/api/auth/me` included, renews on 401. */
const SESSION_PATHS = /^\/api\/auth\/(login|register|refresh|logout|otp\/|forgot-password|reset-password)/;

function summarizeBody(body: RequestInit['body']): unknown {
  if (!body || typeof body !== 'string') {
    return undefined;
  }

  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    const safe = { ...parsed };
    for (const key of ['password', 'token', 'refreshToken', 'currentPassword', 'newPassword', 'otp', 'code', 'accessToken']) {
      if (key in safe) {
        safe[key] = '[redacted]';
      }
    }
    return safe;
  } catch {
    return '[non-json body]';
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { client: ApiClientOptions; timeoutMs?: number; retried?: boolean }
): Promise<T> {
  const { client, timeoutMs = 15000, retried = false, ...init } = options;
  const method = (init.method ?? 'GET').toUpperCase();
  const url = `${client.baseUrl}${path}`;
  const startedAt = Date.now();
  const token = client.getToken ? await client.getToken() : null;

  const headers = new Headers(init.headers);
  // File uploads (FormData) need the browser to set the multipart boundary itself.
  if (!(typeof FormData !== 'undefined' && init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  client.logger?.onRequest?.({
    method,
    path,
    url,
    hasAuth: Boolean(token),
    body: summarizeBody(init.body ?? null),
  });

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...init,
      headers,
      signal: controller.signal,
    });

    const durationMs = Date.now() - startedAt;
    let payload: ApiSuccessResponse<T> | ApiErrorResponse;

    try {
      payload = (await response.json()) as ApiSuccessResponse<T> | ApiErrorResponse;
    } catch {
      client.logger?.onResponse?.({
        method,
        path,
        url,
        status: response.status,
        durationMs,
        ok: false,
        error: 'Response was not valid JSON',
      });

      throw new ApiClientError(response.status, {
        code: 'INTERNAL_ERROR',
        message: 'Invalid API response',
      });
    }

    if (!response.ok || !payload.success) {
      // Expired access token: renew the session once and replay the request. The calls that sign in, renew
      // or sign out are excluded so a wrong password never triggers a refresh loop.
      if (
        !payload.success &&
        response.status === 401 &&
        !retried &&
        client.refreshSession &&
        !SESSION_PATHS.test(path)
      ) {
        if (await client.refreshSession()) {
          return apiRequest<T>(path, { ...init, client, timeoutMs, retried: true });
        }
      }

      if (!payload.success && response.status === 401) {
        client.onUnauthorized?.();
      }

      const errorBody =
        !payload.success
          ? payload.error
          : {
              code: 'INTERNAL_ERROR' as const,
              message: 'Unexpected API response',
            };

      client.logger?.onResponse?.({
        method,
        path,
        url,
        status: response.status,
        durationMs,
        ok: false,
        code: errorBody.code,
        error: errorBody.message,
      });

      if (!payload.success) {
        throw new ApiClientError(response.status, payload.error);
      }

      throw new ApiClientError(response.status, errorBody);
    }

    client.logger?.onResponse?.({
      method,
      path,
      url,
      status: response.status,
      durationMs,
      ok: true,
    });

    return payload.data;
  } catch (error) {
    const durationMs = Date.now() - startedAt;

    if (error instanceof ApiClientError) {
      throw error;
    }

    const message =
      error instanceof Error && error.name === 'AbortError'
        ? 'Request timed out. Check your network and API URL.'
        : error instanceof Error
          ? error.message
          : 'Network request failed';

    client.logger?.onResponse?.({
      method,
      path,
      url,
      status: 0,
      durationMs,
      ok: false,
      error: message,
    });

    throw new Error(message);
  } finally {
    clearTimeout(timeoutId);
  }
}
