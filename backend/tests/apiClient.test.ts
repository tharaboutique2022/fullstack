import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest, createSessionRefresher } from '../../shared/src/apiClient';

const unauthorized = () =>
  new Response(JSON.stringify({ success: false, error: { code: 'UNAUTHORIZED', message: 'No' } }), { status: 401 });
const ok = () => new Response(JSON.stringify({ success: true, data: { id: 'u1' } }), { status: 200 });

afterEach(() => vi.unstubAllGlobals());

describe('session renewal in the API client', () => {
  it('renews the session for /api/auth/me (a page reload has no access token)', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(unauthorized()).mockResolvedValueOnce(ok());
    vi.stubGlobal('fetch', fetch);
    const refreshSession = vi.fn().mockResolvedValue(true);
    const onUnauthorized = vi.fn();

    await expect(
      apiRequest('/api/auth/me', { client: { baseUrl: 'http://x', refreshSession, onUnauthorized } })
    ).resolves.toEqual({ id: 'u1' });
    expect(refreshSession).toHaveBeenCalledOnce();
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it.each(['/api/auth/login', '/api/auth/refresh', '/api/auth/logout', '/api/auth/otp/verify'])(
    'does not renew for %s',
    async (path) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(unauthorized()));
      const refreshSession = vi.fn();
      await expect(apiRequest(path, { client: { baseUrl: 'http://x', refreshSession } })).rejects.toThrow('No');
      expect(refreshSession).not.toHaveBeenCalled();
    }
  );
});

describe('a renewal that fails', () => {
  const refresher = (clearSession: () => void) =>
    createSessionRefresher({ baseUrl: 'http://x', getRefreshToken: () => 'r', saveSession: vi.fn(), clearSession });

  it.each([
    ['the network is down', () => Promise.reject(new TypeError('fetch failed'))],
    ['the server errors', () => Promise.resolve(new Response('{}', { status: 503 }))],
  ])('keeps the user signed in when %s', async (_name, refreshReply) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(unauthorized()).mockImplementationOnce(refreshReply));
    const clearSession = vi.fn();
    const onUnauthorized = vi.fn();
    await expect(
      apiRequest('/api/orders', { client: { baseUrl: 'http://x', refreshSession: refresher(clearSession), onUnauthorized } })
    ).rejects.toThrow('renew your session');
    expect(clearSession).not.toHaveBeenCalled();
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('takes the shared lock once however many requests need a renewal', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(unauthorized())));
    const runExclusive = vi.fn((renew: () => Promise<boolean>) => renew());
    const refresh = createSessionRefresher({
      baseUrl: 'http://x', getRefreshToken: () => 'r', saveSession: vi.fn(), clearSession: vi.fn(), runExclusive,
    });
    await Promise.all([refresh(), refresh(), refresh()]);
    expect(runExclusive).toHaveBeenCalledOnce();
  });

  it('signs out when the server refuses the refresh token', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(unauthorized()).mockResolvedValueOnce(unauthorized()));
    const clearSession = vi.fn();
    const onUnauthorized = vi.fn();
    await expect(
      apiRequest('/api/orders', { client: { baseUrl: 'http://x', refreshSession: refresher(clearSession), onUnauthorized } })
    ).rejects.toThrow('No');
    expect(clearSession).toHaveBeenCalledOnce();
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });
});
