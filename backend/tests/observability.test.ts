import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FILTERED, scrubEvent, scrubString, scrubValue } from '@ecomm/shared';
import { formatJsonLine } from '../src/utils/logger';
import { loadEnv } from '../src/config/env.schema';

describe('scrubber (shared by backend, admin and mobile)', () => {
  it('filters emails, phones, tokens, card numbers and Razorpay keys inside strings', () => {
    const text =
      'user priya@example.com called +91 98765 43210 with Bearer abcdefgh12345678 and key rzp_live_AbC123xyz9 card 4111 1111 1111 1111 upi priya@okbank';
    const out = scrubString(text);
    for (const secret of ['priya@example.com', '98765 43210', 'abcdefgh12345678', 'rzp_live_AbC123xyz9', '4111 1111 1111 1111', 'priya@okbank']) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain(FILTERED);
  });

  it('filters JWTs', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJ1c2VySWQiOiIxIn0.abcdefghijk';
    expect(scrubString(`token ${jwt} end`)).not.toContain('eyJhbGci');
  });

  it('keeps ordinary text, order numbers and uuids', () => {
    expect(scrubString('Order ORD-12345678123 failed for 3 items')).toBe('Order ORD-12345678123 failed for 3 items');
    expect(scrubString('id 3f2b8a52-1c4e-4c6d-9a77-0b6f3e2a1d10')).toContain('3f2b8a52-1c4e-4c6d-9a77-0b6f3e2a1d10');
  });

  it('filters by key name, deeply', () => {
    const out = scrubValue({
      ok: 'fine',
      password: 'p',
      nested: { refreshToken: 'r', email: 'a@b.co', contactPhone: '9876543210', razorpay_signature: 's', list: [{ authorization: 'x', status: 200 }] },
    }) as Record<string, any>;
    expect(out.ok).toBe('fine');
    expect(out.password).toBe(FILTERED);
    expect(out.nested.refreshToken).toBe(FILTERED);
    expect(out.nested.email).toBe(FILTERED);
    expect(out.nested.contactPhone).toBe(FILTERED);
    expect(out.nested.razorpay_signature).toBe(FILTERED);
    expect(out.nested.list[0]).toEqual({ authorization: FILTERED, status: 200 });
  });

  it('scrubEvent drops request bodies, cookies and auth headers, keeps only the user id, strips query strings', () => {
    const event = scrubEvent({
      message: 'failed for priya@example.com',
      user: { id: 'u1', email: 'priya@example.com', ip_address: '1.2.3.4', username: 'priya' },
      request: {
        url: 'https://api.example.com/api/orders?token=abc123&email=a@b.co',
        method: 'POST',
        data: { password: 'x', card: '4111111111111111' },
        cookies: { sid: 'secret' },
        headers: { Authorization: 'Bearer abcdefgh12345678', Cookie: 'sid=1', 'User-Agent': 'jest', 'X-Request-Id': 'r-1' },
      },
      extra: { contactPhone: '9876543210' },
    });
    const text = JSON.stringify(event);
    expect(event.user).toEqual({ id: 'u1' });
    expect(event.request?.url).toBe('https://api.example.com/api/orders');
    expect(event.request).not.toHaveProperty('data');
    expect(event.request).not.toHaveProperty('cookies');
    expect(event.request?.headers).toEqual({ 'User-Agent': 'jest', 'X-Request-Id': 'r-1' });
    for (const leaked of ['priya@example.com', 'abcdefgh12345678', '4111111111111111', '9876543210', '1.2.3.4', 'secret']) {
      expect(text).not.toContain(leaked);
    }
  });
});

describe('structured JSON logs', () => {
  it('is one parseable line with the request fields, and filters PII/secrets', () => {
    const line = formatJsonLine('info', 'HTTP', '← GET /api/orders', {
      requestId: 'req-1',
      userId: 'u1',
      route: '/api/orders/:id',
      status: 200,
      durationMs: 12,
      email: 'priya@example.com',
      password: 'x',
    });
    expect(line.includes('\n')).toBe(false);
    const parsed = JSON.parse(line);
    expect(parsed).toMatchObject({ level: 'info', type: 'http', requestId: 'req-1', userId: 'u1', route: '/api/orders/:id', status: 200, durationMs: 12 });
    expect(parsed.time).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(parsed.email).toBe(FILTERED);
    expect(parsed.password).toBe(FILTERED);
    expect(line).not.toContain('priya@example.com');
  });

  it('meta cannot overwrite reserved fields, and emails inside messages are filtered', () => {
    const parsed = JSON.parse(formatJsonLine('error', 'ERROR', 'failed for priya@example.com', { level: 'debug', msg: 'fake' }));
    expect(parsed.level).toBe('error');
    expect(parsed.msg).not.toContain('priya@example.com');
    expect(parsed.msg).not.toBe('fake');
  });
});

describe('env: logging and Sentry settings', () => {
  const base = { NODE_ENV: 'development', DATABASE_URL: 'postgresql://u:p@localhost:5432/x', JWT_SECRET: 'dev' };

  it('defaults: pretty logs in development, json in production, Sentry off', () => {
    const env = loadEnv(base);
    expect(env.logFormat).toBe('pretty');
    expect(env.sentry.dsn).toBe('');
    expect(env.sentry.tracesSampleRate).toBe(0);
    expect(loadEnv({ ...base, LOG_FORMAT: 'json' }).logFormat).toBe('json');
  });

  it('release comes from SENTRY_RELEASE or the Render commit', () => {
    expect(loadEnv({ ...base, RENDER_GIT_COMMIT: 'abc123' }).sentry.release).toBe('abc123');
    expect(loadEnv({ ...base, RENDER_GIT_COMMIT: 'abc123', SENTRY_RELEASE: 'v1.2.3' }).sentry.release).toBe('v1.2.3');
  });

  it('rejects a non-https DSN', () => {
    expect(() => loadEnv({ ...base, SENTRY_DSN: 'http://key@host/1' })).toThrow(/SENTRY_DSN/);
    expect(loadEnv({ ...base, SENTRY_DSN: 'https://key@o1.ingest.sentry.io/123' }).sentry.dsn).toContain('https://');
  });
});

describe('Sentry reporting', () => {
  const calls = { init: vi.fn(), capture: vi.fn(), tags: {} as Record<string, string>, user: undefined as unknown };

  async function load(dsn: string) {
    vi.resetModules();
    calls.init.mockReset();
    calls.capture.mockReset();
    calls.tags = {};
    calls.user = undefined;
    vi.doMock('@sentry/node', () => ({
      init: calls.init,
      flush: vi.fn(async () => true),
      captureException: calls.capture,
      withScope: (fn: (scope: unknown) => void) =>
        fn({
          setTag: (k: string, v: string) => (calls.tags[k] = v),
          setUser: (u: unknown) => (calls.user = u),
          setContext: vi.fn(),
        }),
    }));
    vi.doMock('../src/config/env', async () => {
      const actual = await vi.importActual<typeof import('../src/config/env')>('../src/config/env');
      return { ...actual, env: { ...actual.env, appEnv: 'staging', sentry: { dsn, release: 'rel-1', tracesSampleRate: 0 } } };
    });
    return import('../src/observability/sentry');
  }

  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => undefined));

  it('does nothing without a DSN', async () => {
    const mod = await load('');
    expect(mod.initSentry()).toBe(false);
    mod.reportError(new Error('x'), { area: 'webhook' });
    expect(calls.init).not.toHaveBeenCalled();
    expect(calls.capture).not.toHaveBeenCalled();
  });

  it('tags environment and release, scrubs events, and reports with area and user id only', async () => {
    const mod = await load('https://key@o1.ingest.sentry.io/123');
    expect(mod.initSentry()).toBe(true);
    const options = calls.init.mock.calls[0][0];
    expect(options).toMatchObject({ environment: 'staging', release: 'rel-1', dsn: 'https://key@o1.ingest.sentry.io/123' });
    const scrubbed = options.beforeSend({ message: 'x', user: { id: 'u1', email: 'a@b.co' }, request: { data: { password: 'p' } } });
    expect(scrubbed.user).toEqual({ id: 'u1' });
    expect(scrubbed.request).not.toHaveProperty('data');

    mod.reportError(new Error('refund failed'), { area: 'refund', requestId: 'req-9', userId: 'u1' });
    expect(calls.capture).toHaveBeenCalledTimes(1);
    expect(calls.tags).toMatchObject({ area: 'refund', requestId: 'req-9' });
    expect(calls.user).toEqual({ id: 'u1' });
  });
});
