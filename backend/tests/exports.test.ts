import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { resetRateLimits } from '../src/middleware/rateLimit';
import { csvCell, setExportPageSize } from '../src/modules/exports/csv';
import { createPaidOrder, createProduct, createUser, resetDb } from './helpers/db';

beforeEach(async () => {
  await resetDb();
  resetRateLimits();
});
afterEach(() => setExportPageSize(500));

const csv = (path: string, auth: Record<string, string>) =>
  request(app).get(`/api/admin/exports/${path}`).set(auth).buffer(true).parse((res, done) => {
    let text = '';
    res.setEncoding('utf8');
    res.on('data', (c) => (text += c));
    res.on('end', () => done(null, text));
  });

describe('csv export', () => {
  it('escapes formulas, quotes and numbers correctly', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('-2')).toBe("'-2");
    expect(csvCell('@cmd')).toBe("'@cmd");
    expect(csvCell('\tx')).toBe("'\tx");
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell(null)).toBe('');
  });

  it('is owner only, even for managers, and leaves an audit row', async () => {
    for (const role of ['manager', 'staff', 'user'] as const) {
      const who = await createUser(role);
      expect((await csv('customers', who.auth)).status).toBe(403);
    }
    const owner = await createUser('owner');
    const res = await csv('customers?from=2020-01-01', owner.auth);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('attachment');
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entity: 'exports' } });
    expect(audit).toMatchObject({ action: 'GET /exports/customers', actorId: owner.user.id });
    expect(JSON.stringify(audit.summary)).not.toContain('@test.local');
  });

  it('applies filters and neutralises formulas in names', async () => {
    const owner = await createUser('owner');
    const evil = await prisma.user.create({ data: { name: '=HYPERLINK("x")', email: 'evil@test.local', passwordHash: 'x' } });
    await createPaidOrder(evil.id, { orderNumber: 'ORD-OLD', createdAt: new Date('2025-01-05T10:00:00Z') });
    await createPaidOrder(evil.id, { orderNumber: 'ORD-NEW', createdAt: new Date('2026-03-05T10:00:00Z'), status: 'cancelled' });

    const all = (await csv('orders', owner.auth)).body as string;
    expect(all).toContain("'=HYPERLINK");
    expect(all).toContain('ORD-OLD');

    const range = (await csv('orders?from=2026-03-01&to=2026-03-31', owner.auth)).body as string;
    expect(range).toContain('ORD-NEW');
    expect(range).not.toContain('ORD-OLD');
    expect((await csv('orders?status=confirmed', owner.auth)).body).toContain('ORD-OLD');
    expect((await csv('orders?status=confirmed', owner.auth)).body).not.toContain('ORD-NEW');
    expect((await csv('orders?from=bad', owner.auth)).status).toBe(400);
  });

  it('streams a long export page by page without losing or repeating rows', async () => {
    const owner = await createUser('owner');
    setExportPageSize(7);
    for (let i = 0; i < 30; i += 1) await createProduct(100 + i);
    const res = await csv('products', owner.auth);
    expect(res.headers['transfer-encoding']).toBe('chunked');
    expect(res.headers['content-length']).toBeUndefined();
    const lines = (res.body as string).trim().split('\r\n');
    expect(lines).toHaveLength(31);
    expect(new Set(lines.slice(1).map((l) => l.split(',')[0])).size).toBe(30);
  });

  it('exports stock levels', async () => {
    const owner = await createUser('owner');
    await createProduct(500, { stockQuantity: 2 });
    expect(((await csv('inventory?filter=low', owner.auth)).body as string).trim().split('\r\n')).toHaveLength(2);
  });
});
