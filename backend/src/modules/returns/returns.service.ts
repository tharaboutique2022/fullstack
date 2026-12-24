import type { Prisma, ReturnStatus } from '@prisma/client';
import {
  RETURN_ACTIVE_STATUSES,
  RETURN_WINDOW_DAYS,
  reasonAllowsShippingRefund,
  type ReturnEligibility,
  type ReturnRefundPreview,
} from '@ecomm/shared';
import { prisma } from '../../config/prisma';
import { AppError } from '../../errors/AppError';
import { dispatchNotification } from '../../services/notification.service';
import { sendOrderUpdateEmail } from '../../services/email.service';
import { markAssetsAttached } from '../media/media.service';
import { recordOrderEvent, type EventActor } from '../orders/orderEvents';
import { refundPayment } from '../payments/razorpay.service';
import { incrementStock } from '../stock/stock.service';
import { fromPaise, priceReturnLines, toPaise, unitRefund, type AmountLine } from './returns.amounts';
import type {
  ApproveReturnInput,
  CloseReturnInput,
  CreateReturnInput,
  ListReturnsQuery,
  ReceiveReturnInput,
  RefundReturnInput,
  RejectReturnInput,
} from './returns.validation';
import { emailInvoice } from '../invoices/invoice.email';
import { safeIssueCreditNote } from '../invoices/invoice.service';
import { orderFees, returnInclude, serializeReturn, sumItems, type ReturnRow } from './returns.serializer';

const WINDOW_MS = RETURN_WINDOW_DAYS * 24 * 3600_000;
const ACTIVE = RETURN_ACTIVE_STATUSES as ReturnStatus[];
const money = (value: { toString(): string } | null | undefined) => Number(value?.toString() ?? 0);

type Tx = Prisma.TransactionClient;
type OrderForReturn = {
  status: string;
  paymentStatus: string;
  deliveredAt: Date | null;
  discountAmount: { toString(): string };
  items: Array<{ id: string; quantity: number; priceAtOrder: { toString(): string } }>;
};

/** Units and rupees already held by other active return requests, per order item. */
async function activeTotals(db: Tx | typeof prisma, orderId: string) {
  const rows = await db.returnRequestItem.findMany({
    where: { returnRequest: { orderId, status: { in: ACTIVE } } },
    select: { orderItemId: true, quantity: true, refundAmount: true },
  });
  const totals = new Map<string, { quantity: number; amountPaise: number }>();
  for (const row of rows) {
    const t = totals.get(row.orderItemId) ?? { quantity: 0, amountPaise: 0 };
    t.quantity += row.quantity;
    t.amountPaise += toPaise(money(row.refundAmount));
    totals.set(row.orderItemId, t);
  }
  return totals;
}

/** Why an order cannot be returned right now, or null if it can (ignoring quantities). */
function blockedReason(order: OrderForReturn, now: Date): string | null {
  if (order.status !== 'delivered' || !order.deliveredAt) return 'Only delivered orders can be returned';
  if (order.paymentStatus !== 'paid') return 'This order has already been refunded';
  const deadline = new Date(order.deliveredAt.getTime() + WINDOW_MS);
  if (now.getTime() > deadline.getTime()) return `The ${RETURN_WINDOW_DAYS}-day return window for this order has ended`;
  return null;
}

const subtotalOf = (items: OrderForReturn['items']) => items.reduce((sum, i) => sum + money(i.priceAtOrder) * i.quantity, 0);

export async function getReturnEligibility(userId: string, orderId: string, now = new Date()): Promise<ReturnEligibility> {
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId },
    include: { items: { include: { product: { select: { imageUrl: true } }, variant: { select: { imageUrl: true } } } } },
  });
  if (!order) throw AppError.notFound('Order not found');

  const totals = await activeTotals(prisma, order.id);
  const subtotal = subtotalOf(order.items);
  const discount = money(order.discountAmount);
  const items = order.items.map((item) => ({
    orderItemId: item.id,
    productName: item.productName,
    variantTitle: item.variantTitle,
    imageUrl: item.variant?.imageUrl ?? item.product.imageUrl,
    ordered: item.quantity,
    available: Math.max(item.quantity - (totals.get(item.id)?.quantity ?? 0), 0),
    unitRefund: unitRefund(money(item.priceAtOrder), subtotal, discount).toFixed(2),
  }));

  let reason = blockedReason(order, now);
  if (!reason && items.every((i) => i.available === 0)) reason = 'Every item in this order already has a return request';
  return {
    orderId: order.id,
    canRequest: reason === null,
    reason,
    deadline: order.deliveredAt ? new Date(order.deliveredAt.getTime() + WINDOW_MS).toISOString() : null,
    items,
  };
}

async function validatePhotos(userId: string, urls: string[] | undefined): Promise<string[]> {
  const unique = [...new Set(urls ?? [])];
  if (!unique.length) return [];
  // Only images this customer uploaded for a return: we never trust a URL sent by the client.
  const assets = await prisma.mediaAsset.findMany({
    where: { url: { in: unique }, uploadedBy: userId, purpose: 'return', deletedAt: null },
    select: { url: true },
  });
  if (assets.length !== unique.length) throw AppError.badRequest('One of the photos was not uploaded for this return. Please upload it again.');
  return unique;
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

async function notifyCustomer(
  row: { orderId: string; user: { id: string; email: string }; order: { orderNumber: string } },
  title: string,
  body: string
) {
  await dispatchNotification({
    userId: row.user.id,
    type: 'return',
    title,
    body,
    entityType: 'order',
    entityId: row.orderId,
    email: () => sendOrderUpdateEmail(row.user.email, row.order.orderNumber, body),
  });
}

export async function createReturnRequest(userId: string, input: CreateReturnInput, now = new Date()) {
  const photos = await validatePhotos(userId, input.photoUrls);

  const created = await prisma.$transaction(async (tx) => {
    // Two requests for the same order take turns here, so they cannot both claim the same units.
    const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM orders WHERE id = ${input.orderId} AND user_id = ${userId} FOR UPDATE`;
    if (locked.length !== 1) throw AppError.notFound('Order not found');

    const order = await tx.order.findUniqueOrThrow({ where: { id: input.orderId }, include: { items: true } });
    const blocked = blockedReason(order, now);
    if (blocked) throw AppError.badRequest(blocked);

    const totals = await activeTotals(tx, order.id);
    const requested = new Map<string, number>();
    for (const line of input.items) {
      if (requested.has(line.orderItemId)) throw AppError.badRequest('Each item can only be listed once');
      requested.set(line.orderItemId, line.quantity);
    }
    for (const [orderItemId, quantity] of requested) {
      const item = order.items.find((i) => i.id === orderItemId);
      if (!item) throw AppError.badRequest('One of the items is not part of this order');
      const available = item.quantity - (totals.get(orderItemId)?.quantity ?? 0);
      if (quantity > available) {
        throw AppError.badRequest(
          available <= 0
            ? `${item.productName} already has a return request`
            : `You can return at most ${plural(available, 'unit')} of ${item.productName}`
        );
      }
    }

    const lines: AmountLine[] = order.items.map((item) => ({
      orderItemId: item.id,
      price: money(item.priceAtOrder),
      ordered: item.quantity,
      alreadyReturned: totals.get(item.id)?.quantity ?? 0,
      alreadyAmount: fromPaise(totals.get(item.id)?.amountPaise ?? 0),
      requested: requested.get(item.id) ?? 0,
    }));
    const amounts = priceReturnLines(lines, money(order.discountAmount));

    const request = await tx.returnRequest.create({
      data: {
        orderId: order.id,
        userId,
        reasonType: input.reasonType,
        reason: input.reason,
        items: {
          create: [...requested].map(([orderItemId, quantity]) => ({ orderItemId, quantity, refundAmount: amounts.get(orderItemId) ?? 0 })),
        },
        photos: { create: photos.map((url, sortOrder) => ({ url, sortOrder })) },
      },
      include: returnInclude,
    });
    await markAssetsAttached(photos, tx);
    await recordOrderEvent(tx, order.id, {
      actor: 'customer',
      actorId: userId,
      type: 'note',
      note: `Return requested for ${plural([...requested.values()].reduce((a, b) => a + b, 0), 'item')}`,
    });
    return request;
  });

  void notifyCustomer(created, 'Return request received', `We received your return request for order ${created.order.orderNumber}. We will review it shortly.`);
  return serializeReturn(created);
}

export async function listMyReturns(userId: string) {
  const rows = await prisma.returnRequest.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, include: returnInclude });
  return rows.map((row) => serializeReturn(row));
}

export async function getMyReturn(userId: string, id: string) {
  const row = await prisma.returnRequest.findFirst({ where: { id, userId }, include: returnInclude });
  if (!row) throw AppError.notFound('Return request not found');
  return serializeReturn(row);
}

// ---------------------------------------------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------------------------------------------

/** Shipping and platform fee that may still be added to a refund for this return. */
async function shippingAvailable(row: ReturnRow): Promise<number> {
  if (!reasonAllowsShippingRefund(row.reasonType)) return 0;
  const other = await prisma.returnRequest.count({
    where: { orderId: row.orderId, id: { not: row.id }, status: { in: ACTIVE }, shippingRefund: { gt: 0 } },
  });
  return other > 0 ? 0 : orderFees(row.order);
}

async function previewFor(row: ReturnRow): Promise<ReturnRefundPreview> {
  const total = money(row.order.totalAmount);
  return {
    itemsAmount: sumItems(row.items).toFixed(2),
    shippingAvailable: (await shippingAvailable(row)).toFixed(2),
    remainingRefundable: Math.max(total - money(row.order.refundedTotal), 0).toFixed(2),
  };
}

async function loadAdmin(id: string): Promise<ReturnRow> {
  const row = await prisma.returnRequest.findUnique({ where: { id }, include: returnInclude });
  if (!row) throw AppError.notFound('Return request not found');
  return row;
}

async function adminResponse(id: string) {
  const row = await loadAdmin(id);
  return serializeReturn(row, { admin: true, preview: await previewFor(row) });
}

export async function listAdminReturns(query: ListReturnsQuery) {
  const where: Prisma.ReturnRequestWhereInput = {
    ...(query.status ? { status: query.status } : {}),
    ...(query.search
      ? {
          OR: [
            { order: { orderNumber: { contains: query.search, mode: 'insensitive' } } },
            { user: { name: { contains: query.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.returnRequest.count({ where }),
    prisma.returnRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      include: returnInclude,
    }),
  ]);
  return {
    items: rows.map((row) => serializeReturn(row, { admin: true })),
    pagination: { page: query.page, limit: query.limit, total, totalPages: Math.max(Math.ceil(total / query.limit), 1) },
  };
}

export const getAdminReturn = adminResponse;

const adminActor = (adminId: string | null): EventActor => ({ actor: 'admin', actorId: adminId });

async function logOnOrder(tx: Tx, orderId: string, adminId: string | null, note: string) {
  await recordOrderEvent(tx, orderId, { ...adminActor(adminId), type: 'note', note });
}

/** Moves a request from one status to another exactly once; the loser of a race gets a clear error. */
async function transition(
  tx: Tx,
  id: string,
  from: ReturnStatus[],
  data: Prisma.ReturnRequestUpdateManyMutationInput,
  message: string
) {
  const { count } = await tx.returnRequest.updateMany({ where: { id, status: { in: from } }, data });
  if (count !== 1) throw AppError.badRequest(message);
}

export async function approveReturn(id: string, input: ApproveReturnInput, adminId: string | null) {
  const row = await loadAdmin(id);
  await prisma.$transaction(async (tx) => {
    await transition(
      tx,
      id,
      ['requested'],
      { status: 'approved', approvedAt: new Date(), adminNote: input.note || null, ...(input.reasonType ? { reasonType: input.reasonType } : {}) },
      'This return is not waiting for approval'
    );
    await logOnOrder(tx, row.orderId, adminId, 'Return approved');
  });
  void notifyCustomer(
    row,
    'Return approved',
    `Your return for order ${row.order.orderNumber} was approved. Please send the item back${input.note ? `. Note from us: ${input.note}` : '.'}`
  );
  return adminResponse(id);
}

export async function rejectReturn(id: string, input: RejectReturnInput, adminId: string | null) {
  const row = await loadAdmin(id);
  await prisma.$transaction(async (tx) => {
    await transition(tx, id, ['requested'], { status: 'rejected', adminNote: input.note }, 'This return is not waiting for approval');
    await logOnOrder(tx, row.orderId, adminId, 'Return rejected');
  });
  void notifyCustomer(row, 'Return not approved', `Your return request for order ${row.order.orderNumber} was not approved. Reason: ${input.note}`);
  return adminResponse(id);
}

/** Marks the goods as received. Stock goes back on the shelf only when the admin chose to restock. */
export async function receiveReturn(id: string, input: ReceiveReturnInput, adminId: string | null) {
  const row = await loadAdmin(id);
  await prisma.$transaction(async (tx) => {
    await transition(
      tx,
      id,
      ['approved'],
      {
        status: 'received',
        receivedAt: new Date(),
        restock: input.restock,
        ...(input.restock ? { restockedAt: new Date() } : {}),
        ...(input.note ? { adminNote: input.note } : {}),
      },
      'This return has not been approved yet, or was already received'
    );
    if (input.restock) {
      const items = await tx.returnRequestItem.findMany({ where: { returnRequestId: id }, include: { orderItem: true } });
      await incrementStock(
        tx,
        items.map((item) => ({ productId: item.orderItem.productId, variantId: item.orderItem.variantId, quantity: item.quantity })),
        { reason: 'return', orderId: row.orderId, actorId: adminId }
      );
    }
    await logOnOrder(tx, row.orderId, adminId, input.restock ? 'Return received and put back in stock' : 'Return received');
  });
  void notifyCustomer(row, 'Return received', `We received your return for order ${row.order.orderNumber}. Your refund is being prepared.`);
  return adminResponse(id);
}

export async function closeReturn(id: string, input: CloseReturnInput, adminId: string | null) {
  const row = await loadAdmin(id);
  await prisma.$transaction(async (tx) => {
    // Same lock the refund takes, so a close and a refund cannot interleave.
    await tx.$queryRaw`SELECT id FROM return_requests WHERE id = ${id} FOR UPDATE`;
    const active = await tx.refund.count({ where: { returnRequestId: id, status: { in: ['pending', 'issued', 'processed'] } } });
    if (active > 0) throw AppError.badRequest('A refund has already been made for this return');
    await transition(tx, id, ['approved', 'received'], { status: 'closed', adminNote: input.note }, 'Only an approved or received return can be closed');
    await logOnOrder(tx, row.orderId, adminId, 'Return closed without a refund');
  });
  void notifyCustomer(row, 'Return closed', `Your return for order ${row.order.orderNumber} was closed without a refund. ${input.note}`);
  return adminResponse(id);
}

/**
 * Refunds a received return. The amount is worked out here from the items and the discount, never typed by hand.
 * It can be run again after a failure; an amount that was already refunded is never refunded twice.
 */
export async function refundReturn(id: string, input: RefundReturnInput, adminId: string | null) {
  const row = await loadAdmin(id);
  if (row.status === 'refunded') throw AppError.conflict('This return has already been refunded');
  if (row.status !== 'received') throw AppError.badRequest('Mark the return as received before refunding it');

  // A refund that Razorpay accepted but whose follow-up step was interrupted: finish it instead of refunding again.
  const accepted = await prisma.refund.findFirst({ where: { returnRequestId: id, status: { in: ['issued', 'processed'] } } });
  const inFlight = await prisma.refund.count({ where: { returnRequestId: id, status: 'pending' } });
  if (inFlight > 0) throw AppError.conflict('A refund for this return is already in progress');

  let shipping = 0;
  if (input.includeShipping) {
    if (!reasonAllowsShippingRefund(row.reasonType)) {
      throw AppError.badRequest('Shipping is only refunded for a defective or wrong item');
    }
    shipping = await shippingAvailable(row);
    if (shipping <= 0 && !accepted) throw AppError.badRequest('Shipping was already refunded for this order');
  }
  const amount = fromPaise(toPaise(sumItems(row.items)) + toPaise(shipping));
  if (amount <= 0) throw AppError.badRequest('There is nothing to refund for this return');

  const done = accepted
    ? true
    : await refundPayment(
        { id: row.orderId, kind: 'order', number: row.order.orderNumber, paymentRef: row.order.paymentRef, refundId: null },
        amount,
        { returnRequestId: id }
      );

  if (done) {
    const refundedAmount = accepted ? money(accepted.amount) : amount;
    const itemsAmount = sumItems(row.items);
    const shippingPart = Math.max(fromPaise(toPaise(refundedAmount) - toPaise(itemsAmount)), 0);
    const finalized = await prisma.returnRequest.updateMany({
      where: { id, status: 'received' },
      data: { status: 'refunded', refundedAt: new Date(), refundAmount: refundedAmount, shippingRefund: shippingPart },
    });
    if (finalized.count === 1) {
      const creditNote = await safeIssueCreditNote(id);
      if (creditNote) void emailInvoice(creditNote, row.user.email, row.order.orderNumber);
      void notifyCustomer(
        row,
        'Refund issued',
        `₹${refundedAmount.toFixed(2)} for your return on order ${row.order.orderNumber} was refunded to your original payment method. It can take 5 to 7 working days to show up.`
      );
    }
  }
  return adminResponse(id);
}
