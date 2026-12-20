import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { compareVersions, evaluateAppVersion } from '@ecomm/shared';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { createUser, resetDb } from './helpers/db';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe('version comparison', () => {
  it('compares numerically, not as text (1.10 is newer than 1.9)', () => {
    expect(compareVersions('1.10.0', '1.9.0')).toBeGreaterThan(0);
    expect(compareVersions('1.9', '1.10')).toBeLessThan(0);
    expect(compareVersions('1.2', '1.2.0')).toBe(0);
    expect(compareVersions('v2.0.0', '1.99.99')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0', '1.0.1')).toBeLessThan(0);
  });

  it('decides blocking update vs banner vs nothing', () => {
    const cfg = { minVersion: '1.9.0', latestVersion: '1.10.2' };
    expect(evaluateAppVersion('1.8.5', cfg)).toEqual({ updateRequired: true, updateAvailable: false });
    expect(evaluateAppVersion('1.9.0', cfg)).toEqual({ updateRequired: false, updateAvailable: true });
    expect(evaluateAppVersion('1.10.1', cfg)).toEqual({ updateRequired: false, updateAvailable: true });
    expect(evaluateAppVersion('1.10.2', cfg)).toEqual({ updateRequired: false, updateAvailable: false });
    expect(evaluateAppVersion('1.10.0', { minVersion: '1.9.0', latestVersion: '1.9.0' }).updateRequired).toBe(false);
  });
});

describe('GET /api/app-config', () => {
  it('is public and returns safe defaults with maintenance off', async () => {
    const res = await request(app).get('/api/app-config');
    expect(res.status).toBe(200);
    expect(res.body.data.maintenance.enabled).toBe(false);
    expect(res.body.data.ios.minVersion).toBe('1.0.0');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('reflects what the admin saves, including the maintenance flag', async () => {
    const admin = await createUser('admin');
    const save = await request(app).put('/api/admin/settings').set(admin.auth).send({
      androidMinVersion: '1.10.0',
      androidLatestVersion: '1.12.0',
      iosMinVersion: '2.0.1',
      androidStoreUrl: 'https://play.google.com/store/apps/details?id=com.tharaboutique.app',
      maintenanceMode: true,
      maintenanceMessage: 'Back at 6 pm',
    });
    expect(save.status).toBe(200);
    const res = await request(app).get('/api/app-config');
    expect(res.body.data.android).toMatchObject({ minVersion: '1.10.0', latestVersion: '1.12.0' });
    expect(res.body.data.ios.minVersion).toBe('2.0.1');
    expect(res.body.data.maintenance).toEqual({ enabled: true, message: 'Back at 6 pm' });
    const off = await request(app).put('/api/admin/settings').set(admin.auth).send({ maintenanceMode: false });
    expect(off.status).toBe(200);
    expect((await request(app).get('/api/app-config')).body.data.maintenance.enabled).toBe(false);
  });

  it('rejects a malformed version from the admin', async () => {
    const admin = await createUser('admin');
    const res = await request(app).put('/api/admin/settings').set(admin.auth).send({ iosMinVersion: 'latest' });
    expect(res.status).toBe(400);
  });
});
