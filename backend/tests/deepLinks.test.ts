import { describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../src/app';

const ID = '3f2b8a52-1c4e-4c6d-9a77-0b6f3e2a1d10';

describe('deep links', () => {
  it('serves association files as JSON', async () => {
    const ios = await request(app).get('/.well-known/apple-app-site-association');
    expect(ios.status).toBe(200);
    expect(ios.body.applinks.details).toEqual([]);
    const android = await request(app).get('/.well-known/assetlinks.json');
    expect(android.status).toBe(200);
    expect(android.body).toEqual([]);
  });

  it('serves a share page with an open-in-app link', async () => {
    const res = await request(app).get(`/p/${ID}`);
    expect(res.status).toBe(200);
    expect(res.text).toContain(`tharaboutique://p/${ID}`);
    const provider = await request(app).get(`/s/${ID}`);
    expect(provider.text).toContain(`tharaboutique://s/${ID}`);
  });

  it('rejects ids that are not UUIDs', async () => {
    const res = await request(app).get('/p/"><script>');
    expect(res.status).toBe(404);
  });
});
