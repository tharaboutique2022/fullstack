import type { Prisma } from '@prisma/client';
import { AppError } from '../../errors/AppError';

export type StockLine = {
  productId: string;
  variantId: string | null;
  quantity: number;
  name?: string;
};

type Tx = Prisma.TransactionClient;
type Quantity = { quantity: number };

export type StockContext = { reason: string; orderId?: string | null; actorId?: string | null; note?: string };

export async function recordStockChange(
  tx: Tx,
  data: StockContext & { productId: string; variantId: string | null; change: number; quantityAfter: number }
) {
  await tx.stockAdjustment.create({ data });
}

/** stock_status is always derived from the quantity: in_stock when quantity > 0. */
export function deriveStockStatus(quantity: number): 'in_stock' | 'out_of_stock' {
  return quantity > 0 ? 'in_stock' : 'out_of_stock';
}

function mergeLines(lines: StockLine[]): StockLine[] {
  const merged = new Map<string, StockLine>();
  for (const line of lines) {
    const key = `${line.productId}:${line.variantId ?? ''}`;
    const existing = merged.get(key);
    if (existing) existing.quantity += line.quantity;
    else merged.set(key, { ...line });
  }
  // Stable order so concurrent orders lock rows in the same order (avoids deadlocks).
  return [...merged.values()].sort((a, b) =>
    `${a.productId}:${a.variantId ?? ''}`.localeCompare(`${b.productId}:${b.variantId ?? ''}`)
  );
}

/**
 * Decrements stock for every line with ONE conditional UPDATE per line
 * (\`WHERE stock_quantity >= qty\`). If any line cannot be satisfied it throws, which rolls back the
 * surrounding transaction (so earlier decrements are undone too). Two simultaneous orders for the
 * last unit: the row lock serializes them and the loser's update matches 0 rows.
 */
export async function decrementStock(tx: Tx, lines: StockLine[], context: StockContext = { reason: 'order' }) {
  for (const line of mergeLines(lines)) {
    const updated = line.variantId
      ? await tx.$queryRaw<Quantity[]>`
          UPDATE "product_variants"
          SET "stock_quantity" = "stock_quantity" - ${line.quantity},
              "stock_status" = (CASE WHEN "stock_quantity" - ${line.quantity} > 0 THEN 'in_stock' ELSE 'out_of_stock' END)::"StockStatus"
          WHERE "id" = ${line.variantId} AND "stock_quantity" >= ${line.quantity}
          RETURNING "stock_quantity" AS quantity`
      : await tx.$queryRaw<Quantity[]>`
          UPDATE "products"
          SET "stock_quantity" = "stock_quantity" - ${line.quantity},
              "stock_status" = (CASE WHEN "stock_quantity" - ${line.quantity} > 0 THEN 'in_stock' ELSE 'out_of_stock' END)::"StockStatus"
          WHERE "id" = ${line.productId} AND "stock_quantity" >= ${line.quantity}
          RETURNING "stock_quantity" AS quantity`;

    if (updated.length !== 1) {
      const left = line.variantId
        ? (await tx.productVariant.findUnique({ where: { id: line.variantId }, select: { stockQuantity: true } }))?.stockQuantity
        : (await tx.product.findUnique({ where: { id: line.productId }, select: { stockQuantity: true } }))?.stockQuantity;
      const label = line.name ?? 'This item';
      throw AppError.badRequest(
        !left || left <= 0 ? `${label} is out of stock` : `Only ${left} left of ${label}`
      );
    }
    await recordStockChange(tx, {
      ...context,
      productId: line.productId,
      variantId: line.variantId,
      change: -line.quantity,
      quantityAfter: updated[0].quantity,
    });
  }
}

/** Puts stock back for the given lines (cancel / expiry / return). */
export async function incrementStock(tx: Tx, lines: StockLine[], context: StockContext = { reason: 'cancel' }) {
  for (const line of mergeLines(lines)) {
    const updated = line.variantId
      ? await tx.$queryRaw<Quantity[]>`
          UPDATE "product_variants"
          SET "stock_quantity" = "stock_quantity" + ${line.quantity}, "stock_status" = 'in_stock'::"StockStatus"
          WHERE "id" = ${line.variantId}
          RETURNING "stock_quantity" AS quantity`
      : await tx.$queryRaw<Quantity[]>`
          UPDATE "products"
          SET "stock_quantity" = "stock_quantity" + ${line.quantity}, "stock_status" = 'in_stock'::"StockStatus"
          WHERE "id" = ${line.productId}
          RETURNING "stock_quantity" AS quantity`;
    if (updated.length !== 1) continue;
    await recordStockChange(tx, {
      ...context,
      productId: line.productId,
      variantId: line.variantId,
      change: line.quantity,
      quantityAfter: updated[0].quantity,
    });
  }
}

/** Restores the stock held by an order's items. Call only from the winner of the cancel transition. */
export async function restoreStockForOrder(tx: Tx, orderId: string) {
  const items = await tx.orderItem.findMany({ where: { orderId } });
  await incrementStock(
    tx,
    items.map((item) => ({ productId: item.productId, variantId: item.variantId, quantity: item.quantity })),
    { reason: 'cancel', orderId }
  );
}
