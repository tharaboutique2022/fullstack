import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '../../shared/src/apiClient';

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
