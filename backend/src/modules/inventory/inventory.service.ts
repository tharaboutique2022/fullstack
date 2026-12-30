import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { env } from '../../config/env';
import { AppError } from '../../errors/AppError';
import { reportError } from '../../observability/sentry';
import { sendEmail } from '../../services/email.service';
import { logger } from '../../utils/logger';
import { recordStockChange, syncProductStockFromVariants } from '../stock/stock.service';

export type StockFilter = 'all' | 'low' | 'out';

export interface InventoryRow {
  productId: string;
  variantId: string | null;
  name: string;
  variant: string | null;
  quantity: number;
  threshold: number;
}

/** One row per sellable unit: a plain product, or each active variant of a product that has variants. */
const UNITS = Prisma.sql`(
  SELECT p.id AS "productId", NULL::text AS "variantId", p.name, NULL::text AS variant,
         p.stock_quantity AS quantity, p.low_stock_threshold AS threshold
  FROM products p WHERE p.is_active AND NOT p.has_variants
  UNION ALL
  SELECT p.id, v.id, p.name,
         COALESCE((SELECT string_agg(ov.value, ' / ' ORDER BY po.position)
                   FROM product_variant_values pvv
                   JOIN product_option_values ov ON ov.id = pvv.option_value_id
                   JOIN product_options po ON po.id = ov.option_id
                   WHERE pvv.variant_id = v.id), v.sku),
         v.stock_quantity, v.low_stock_threshold
  FROM product_variants v JOIN products p ON p.id = v.product_id
  WHERE p.is_active AND p.has_variants AND v.is_active
) u`;

function conditions(filter: StockFilter, search?: string) {
  const parts = [Prisma.sql`TRUE`];
  if (filter === 'low') parts.push(Prisma.sql`u.quantity > 0 AND u.quantity <= u.threshold`);
  if (filter === 'out') parts.push(Prisma.sql`u.quantity <= 0`);
  if (search) parts.push(Prisma.sql`u.name ILIKE ${`%${search.replace(/[\\%_]/g, '\\$&')}%`}`);
  return Prisma.join(parts, ' AND ');
}

/** `limit` null returns every matching row (exports and the daily email). */
export function stockRows(filter: StockFilter, search?: string, limit: number | null = null, offset = 0) {
  return prisma.$queryRaw<InventoryRow[]>`
    SELECT * FROM ${UNITS} WHERE ${conditions(filter, search)}
    ORDER BY u.quantity - u.threshold, u.name, u."variantId" ${limit === null ? Prisma.empty : Prisma.sql`LIMIT ${limit} OFFSET ${offset}`}`;
}

export async function listInventory(query: { filter: StockFilter; search?: string; page: number; limit: number }) {
  const [items, [{ total }]] = await Promise.all([
    stockRows(query.filter, query.search, query.limit, (query.page - 1) * query.limit),
    prisma.$queryRaw<Array<{ total: number }>>`SELECT COUNT(*)::int AS total FROM ${UNITS} WHERE ${conditions(query.filter, query.search)}`,
  ]);
  return { items, pagination: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) || 1 } };
}

export async function adjustStock(input: {
  productId: string;
  variantId?: string | null;
  change: number;
  reason: string;
  note?: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const product = await tx.product.findUnique({ where: { id: input.productId }, select: { hasVariants: true } });
    if (!product) throw AppError.notFound('Product not found');
    if (product.hasVariants !== Boolean(input.variantId)) {
      throw AppError.badRequest(product.hasVariants ? 'Choose which variant to adjust' : 'This product has no variants');
    }
    // One conditional update, so two adjustments (or an order) can never take the quantity below zero.
    const table = Prisma.raw(input.variantId ? '"product_variants"' : '"products"');
    const match = input.variantId
      ? Prisma.sql`"id" = ${input.variantId} AND "product_id" = ${input.productId}`
      : Prisma.sql`"id" = ${input.productId}`;
    const rows = await tx.$queryRaw<Array<{ quantity: number }>>`
      UPDATE ${table}
      SET "stock_quantity" = "stock_quantity" + ${input.change},
          "stock_status" = (CASE WHEN "stock_quantity" + ${input.change} > 0 THEN 'in_stock' ELSE 'out_of_stock' END)::"StockStatus"
      WHERE ${match} AND "stock_quantity" + ${input.change} >= 0
      RETURNING "stock_quantity" AS quantity`;
    if (rows.length !== 1) throw AppError.badRequest('Stock cannot go below zero');
    if (input.variantId) await syncProductStockFromVariants(tx, input.productId);
    await recordStockChange(tx, {
      productId: input.productId,
      variantId: input.variantId ?? null,
      change: input.change,
      quantityAfter: rows[0].quantity,
      reason: input.reason,
      note: input.note,
      actorId: input.actorId,
    });
    return { quantity: rows[0].quantity };
  });
}

export async function stockHistory(productId: string, query: { variantId?: string; page: number; limit: number }) {
  const where = { productId, ...(query.variantId ? { variantId: query.variantId } : {}) };
  const [rows, total] = await Promise.all([
    prisma.stockAdjustment.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.limit, take: query.limit }),
    prisma.stockAdjustment.count({ where }),
  ]);
  return {
    items: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
    pagination: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) || 1 },
  };
}

const EMAIL_KIND = 'low_stock';
const EMAIL_HOUR_IST = 8;

/**
 * Emails the owner the low and out-of-stock list, once per India-time day from 08:00. The DigestRun row is claimed
 * first so several instances cannot both send; a failed send releases the claim for a later try.
 */
export async function sendLowStockEmail(now: Date = new Date()): Promise<{ sent: boolean }> {
  const ist = new Date(now.getTime() + 330 * 60_000);
  if (!env.ownerEmail || ist.getUTCHours() < EMAIL_HOUR_IST) return { sent: false };
  const runDate = ist.toISOString().slice(0, 10);
  // skipDuplicates makes the claim a no-op (count 0) when today's row exists, with no thrown error or Prisma log line.
  const claimed = await prisma.digestRun.createMany({
    data: [{ kind: EMAIL_KIND, runDate }],
    skipDuplicates: true,
  });
  if (claimed.count === 0) return { sent: false };
  try {
    const rows = [...(await stockRows('out')), ...(await stockRows('low'))];
    if (!rows.length) return { sent: false };
    const lines = rows.map((r) => `${r.name}${r.variant ? ` (${r.variant})` : ''}: ${r.quantity} left (warn at ${r.threshold})`);
    await sendEmail({
      to: env.ownerEmail,
      subject: `${env.appName} low stock: ${rows.length} item(s)`,
      text: lines.join('\n'),
    });
    return { sent: true };
  } catch (error) {
    await prisma.digestRun.deleteMany({ where: { kind: EMAIL_KIND, runDate } });
    throw error;
  }
}

export function startLowStockJob(): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      if ((await sendLowStockEmail()).sent) logger.info('[low-stock] email sent');
    } catch (error) {
      reportError(error, { area: 'email' });
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), 15 * 60_000);
  timer.unref();
  void tick();
  return () => clearInterval(timer);
}
