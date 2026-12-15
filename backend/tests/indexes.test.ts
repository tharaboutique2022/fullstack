import { describe, expect, it } from 'vitest';
import { prisma } from '../src/config/prisma';

async function indexColumns(table: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ indexdef: string }[]>`
    SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = ${table}`;
  return rows.map((r) => r.indexdef);
}
const has = (defs: string[], columns: string) => defs.some((d) => d.includes(`(${columns})`));

describe('performance indexes (task 2.9)', () => {
  it('orders: payment ids and the admin status filter', async () => {
    const defs = await indexColumns('orders');
    expect(has(defs, 'payment_txn_id')).toBe(true);
    expect(has(defs, 'payment_ref')).toBe(true);
    expect(has(defs, 'status, payment_status, created_at')).toBe(true);
  });

  it('bookings: payment ids', async () => {
    const defs = await indexColumns('bookings');
    expect(has(defs, 'payment_txn_id')).toBe(true);
    expect(has(defs, 'payment_ref')).toBe(true);
  });

  it('products: category and catalog sorting', async () => {
    const defs = await indexColumns('products');
    expect(has(defs, 'category_id, is_active')).toBe(true);
    expect(has(defs, 'is_active, created_at')).toBe(true);
    expect(has(defs, 'is_active, price')).toBe(true);
  });

  it('the webhook lookup by Razorpay order id can use an index', async () => {
    // Force the planner away from a sequential scan on an empty table to prove the index is selectable.
    const plan = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
      return tx.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(
        `EXPLAIN SELECT id FROM orders WHERE payment_txn_id = 'order_x'`
      );
    });
    expect(plan.map((r) => r['QUERY PLAN']).join('\n')).toMatch(/orders_payment_txn_id_idx/);
  });
});
