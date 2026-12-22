import { Router, type Request, type Response } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { addDaysToDateOnly, appointmentStartsAt, todayDateOnly } from '@ecomm/shared';
import { prisma } from '../../config/prisma';
import { asyncHandler } from '../../utils/asyncHandler';
import { validateQuery } from '../../middleware/errorHandler';
import { ownerOnly } from '../../middleware/roles';
import { getValidatedQuery } from '../../utils/validatedRequest';
import { writeAudit } from '../audit/audit.service';
import { stockRows, type InventoryRow } from '../inventory/inventory.service';
import { streamCsv, type Column } from './csv';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD').optional();
const querySchema = z.object({
  from: date,
  to: date,
  status: z.string().trim().max(30).optional(),
  filter: z.enum(['all', 'low', 'out']).default('all'),
});
type Query = z.infer<typeof querySchema>;

/** created_at filter in India-time days, both ends included. */
function createdBetween(q: Query): Prisma.DateTimeFilter | undefined {
  if (!q.from && !q.to) return undefined;
  return {
    ...(q.from ? { gte: appointmentStartsAt(q.from, '00:00') } : {}),
    ...(q.to ? { lt: appointmentStartsAt(addDaysToDateOnly(q.to, 1), '00:00') } : {}),
  };
}

const money = (value: { toString(): string } | null | undefined) => (value == null ? null : Number(value.toString()));
const dateOnly = (d: Date) => d.toISOString().slice(0, 10);

const orderColumns: Array<Column<Awaited<ReturnType<typeof loadOrders>>[number]>> = [
  ['Order', (o) => o.orderNumber],
  ['Placed (UTC)', (o) => o.createdAt],
  ['Status', (o) => o.status],
  ['Payment', (o) => o.paymentStatus],
  ['Method', (o) => o.paymentMethod],
  ['Total (INR)', (o) => money(o.totalAmount)],
  ['Refunded (INR)', (o) => money(o.refundedTotal)],
  ['Coupon', (o) => o.couponCode],
  ['Items', (o) => o._count.items],
  ['Customer', (o) => o.user.name],
];
const loadOrders = (where: Prisma.OrderWhereInput, after: { id: string } | undefined, take: number) =>
  prisma.order.findMany({
    where,
    include: { user: { select: { name: true } }, _count: { select: { items: true } } },
    orderBy: { id: 'asc' },
    take,
    ...(after ? { cursor: { id: after.id }, skip: 1 } : {}),
  });

const bookingColumns: Array<Column<Awaited<ReturnType<typeof loadBookings>>[number]>> = [
  ['Booking', (b) => b.bookingNumber],
  ['Date', (b) => dateOnly(b.bookingDate)],
  ['Time', (b) => b.bookingTime],
  ['Provider', (b) => b.provider.name],
  ['Service', (b) => b.package.name],
  ['Status', (b) => b.status],
  ['Payment', (b) => b.paymentStatus],
  ['Amount (INR)', (b) => money(b.totalAmount)],
  ['Refunded (INR)', (b) => money(b.refundedTotal)],
  ['Customer', (b) => b.user.name],
];
const loadBookings = (where: Prisma.BookingWhereInput, after: { id: string } | undefined, take: number) =>
  prisma.booking.findMany({
    where,
    include: { user: { select: { name: true } }, provider: { select: { name: true } }, package: { select: { name: true } } },
    orderBy: { id: 'asc' },
    take,
    ...(after ? { cursor: { id: after.id }, skip: 1 } : {}),
  });

const productColumns: Array<Column<Awaited<ReturnType<typeof loadProducts>>[number]>> = [
  ['Name', (p) => p.name],
  ['Brand', (p) => p.brand],
  ['Category', (p) => p.category.name],
  ['Price (INR)', (p) => money(p.price)],
  ['Stock', (p) => p.stockQuantity],
  ['Low-stock warning at', (p) => p.lowStockThreshold],
  ['Has variants', (p) => p.hasVariants],
  ['Active', (p) => p.isActive],
  ['Created (UTC)', (p) => p.createdAt],
];
const loadProducts = (where: Prisma.ProductWhereInput, after: { id: string } | undefined, take: number) =>
  prisma.product.findMany({
    where,
    include: { category: { select: { name: true } } },
    orderBy: { id: 'asc' },
    take,
    ...(after ? { cursor: { id: after.id }, skip: 1 } : {}),
  });

const customerColumns: Array<Column<Awaited<ReturnType<typeof loadCustomers>>[number]>> = [
  ['Name', (u) => u.name],
  ['Email', (u) => u.email],
  ['Phone', (u) => u.phone],
  ['Joined (UTC)', (u) => u.createdAt],
  ['Orders', (u) => u._count.orders],
  ['Bookings', (u) => u._count.bookings],
];
const loadCustomers = (where: Prisma.UserWhereInput, after: { id: string } | undefined, take: number) =>
  prisma.user.findMany({
    where,
    include: { _count: { select: { orders: true, bookings: true } } },
    orderBy: { id: 'asc' },
    take,
    ...(after ? { cursor: { id: after.id }, skip: 1 } : {}),
  });

const inventoryColumns: Array<Column<InventoryRow>> = [
  ['Product', (r) => r.name],
  ['Variant', (r) => r.variant],
  ['In stock', (r) => r.quantity],
  ['Warn at', (r) => r.threshold],
];

const router = Router();
// Exports hold customer data, so they are for the owner only.
router.use(ownerOnly);

/** Registers one export. The audit row says who exported what, with which filters, and never the data itself. */
function exportRoute(name: string, run: (q: Query, res: Response, filename: string) => Promise<void>) {
  router.get(
    `/${name}`,
    validateQuery(querySchema),
    asyncHandler(async (req: Request, res: Response) => {
      const query = getValidatedQuery<Query>(req);
      await writeAudit({
        actor: req.user!,
        action: `GET /exports/${name}`,
        entity: 'exports',
        summary: { filters: query },
        ip: req.ip,
      });
      await run(query, res, `${name}-${todayDateOnly()}.csv`);
    })
  );
}

exportRoute('orders', (q, res, file) => {
  const where: Prisma.OrderWhereInput = {
    ...(createdBetween(q) ? { createdAt: createdBetween(q) } : {}),
    ...(q.status ? { status: q.status as Prisma.OrderWhereInput['status'] } : {}),
  };
  return streamCsv(res, file, orderColumns, ({ after, limit }) => loadOrders(where, after, limit));
});
exportRoute('bookings', (q, res, file) => {
  const where: Prisma.BookingWhereInput = {
    ...(createdBetween(q) ? { createdAt: createdBetween(q) } : {}),
    ...(q.status ? { status: q.status as Prisma.BookingWhereInput['status'] } : {}),
  };
  return streamCsv(res, file, bookingColumns, ({ after, limit }) => loadBookings(where, after, limit));
});
exportRoute('products', (q, res, file) => {
  const where: Prisma.ProductWhereInput = { ...(createdBetween(q) ? { createdAt: createdBetween(q) } : {}) };
  return streamCsv(res, file, productColumns, ({ after, limit }) => loadProducts(where, after, limit));
});
exportRoute('customers', (q, res, file) => {
  const where: Prisma.UserWhereInput = { role: 'user', deletedAt: null, ...(createdBetween(q) ? { createdAt: createdBetween(q) } : {}) };
  return streamCsv(res, file, customerColumns, ({ after, limit }) => loadCustomers(where, after, limit));
});
exportRoute('inventory', (q, res, file) =>
  streamCsv(res, file, inventoryColumns, ({ offset, limit }) => stockRows(q.filter, undefined, limit, offset))
);

export default router;
