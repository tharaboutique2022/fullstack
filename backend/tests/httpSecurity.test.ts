import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('razorpay', () => ({
  default: class {
    payments = { refund: vi.fn(), fetch: vi.fn(), capture: vi.fn() };
    orders = { create: vi.fn(), fetchPayments: vi.fn() };
  },
}));

import express from 'express';
import request from 'supertest';
import app from '../src/app';
import { errorHandler } from '../src/middleware/errorHandler';
import { requestId } from '../src/middleware/requestId';
import { resetRateLimits } from '../src/middleware/rateLimit';
import { createUser, resetDb } from './helpers/db';

beforeEach(async () => {
  await resetDb();
  resetRateLimits();
});

describe('CORS', () => {
  it('allows a listed origin', async () => {
    const res = await request(app).get('/health').set('Origin', 'http://localhost:5173');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });

  it('answers a blocked origin with a 403 JSON envelope, not a 500 or an HTML stack trace', async () => {
    const res = await request(app).get('/health').set('Origin', 'https://evil.example');
    expect(res.status).toBe(403);
    expect(res.headers['content-type']).toMatch(/json/);
    expect(res.body).toMatchObject({ success: false, error: { code: 'FORBIDDEN' } });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('evil.example');
  });

  it('blocks a preflight from an unlisted origin', async () => {
    const res = await request(app)
      .options('/api/orders')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');
    expect(res.status).toBe(403);
  });

  it('lets requests without an Origin through (mobile app, webhook, curl)', async () => {
    expect((await request(app).get('/health')).status).toBe(200);
  });
});

describe('security headers', () => {
  it('sets a strict CSP and a Permissions-Policy on API responses', async () => {
    const res = await request(app).get('/health');
    const csp = res.headers['content-security-policy'];
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    expect(res.headers['permissions-policy']).toContain('camera=()');
    expect(res.headers['permissions-policy']).toContain('microphone=()');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('the payment result page only adds inline styles, never scripts', async () => {
    const res = await request(app).get('/api/payments/razorpay/complete?status=success&orderId=abc');
    expect(res.status).toBe(200);
    expect(res.headers['content-security-policy']).toContain("style-src 'unsafe-inline'");
    expect(res.headers['content-security-policy']).not.toContain('script-src');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
  });
});

describe('request id', () => {
  it('is on every response: header, success meta and error meta', async () => {
    const ok = await request(app).get('/health');
    expect(ok.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(ok.body.meta.requestId).toBe(ok.headers['x-request-id']);

    const missing = await request(app).get('/api/nope');
    expect(missing.status).toBe(404);
    expect(missing.body.meta.requestId).toBe(missing.headers['x-request-id']);

    const unauth = await request(app).get('/api/orders');
    expect(unauth.status).toBe(401);
    expect(unauth.body.meta.requestId).toBe(unauth.headers['x-request-id']);
  });

  it('keeps a well-formed caller id and replaces a malicious one', async () => {
    const kept = await request(app).get('/health').set('X-Request-Id', 'trace-abc-12345');
    expect(kept.headers['x-request-id']).toBe('trace-abc-12345');
    const replaced = await request(app).get('/health').set('X-Request-Id', 'bad id\twith spaces');
    expect(replaced.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('body limits', () => {
  it('rejects a body over 20 kb on customer routes with a 413 envelope', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'a@b.co', password: 'x'.repeat(30_000) });
    expect(res.status).toBe(413);
    expect(res.body.error.message).toMatch(/too large/i);
    expect(res.body.meta.requestId).toBeTruthy();
  });

  it('admin routes accept bigger bodies (up to 1 mb)', async () => {
    const admin = await createUser('admin');
    const res = await request(app)
      .post('/api/admin/product-categories')
      .set(admin.auth)
      .send({ name: 'x'.repeat(60_000) });
    expect(res.status).not.toBe(413);
  });

  it('caps the admin body at 1 mb', async () => {
    const admin = await createUser('admin');
    const res = await request(app)
      .post('/api/admin/product-categories')
      .set(admin.auth)
      .send({ name: 'x'.repeat(1_200_000) });
    expect(res.status).toBe(413);
  });
});

describe('error output in production', () => {
  async function runWithEnv(production: boolean) {
    vi.resetModules();
    vi.doMock('../src/config/env', async () => {
      const actual = await vi.importActual<typeof import('../src/config/env')>('../src/config/env');
      return { ...actual, env: { ...actual.env, isProduction: production } };
    });
    const { errorHandler: handler } = await import('../src/middleware/errorHandler');
    const { requestId: rid } = await import('../src/middleware/requestId');
    const a = express();
    a.use(rid);
    a.get('/boom', () => {
      throw new Error('connection to postgres://user:secret@10.0.0.5 failed at /srv/app/src/db.ts');
    });
    a.use(handler);
    const res = await request(a).get('/boom');
    vi.doUnmock('../src/config/env');
    vi.resetModules();
    return res;
  }

  it('hides the message and stack from clients', async () => {
    const res = await runWithEnv(true);
    expect(res.status).toBe(500);
    expect(res.body.error.message).toBe('Internal server error');
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('postgres://');
    expect(text).not.toContain('/srv/app');
    expect(text).not.toContain('stack');
  });

  it('still shows the real message in development', async () => {
    const res = await runWithEnv(false);
    expect(res.body.error.message).toContain('connection to postgres');
  });

  it('keeps the module-level handler importable', () => {
    expect(typeof errorHandler).toBe('function');
    expect(typeof requestId).toBe('function');
  });
});
