import type { OrderStatus, Prisma } from '@prisma/client';
import { AppError } from '../../errors/AppError';
import { buildTrackingUrl, canTransitionOrderStatus, formatAddress } from '@ecomm/shared';
import { resolveOrderAddress } from '../addresses/address.service';
import { assertDeliverable } from '../addresses/delivery';
import { prisma } from '../../config/prisma';
import { generateOrderNumber } from '../../utils/helpers';
import { cartInclude } from '../cart/cart.serializer';
import { calculateCouponDiscount, redeemCoupon, releaseCouponRedemption, validateCouponCode } from '../coupons/coupon.service';
import { decrementStock, restoreStockForOrder } from '../stock/stock.service';
import { refundPayment } from '../payments/razorpay.service';
import { notifyOrderUpdate } from '../../services/notification.service';
import { calculateFees, calculateOrderTotal } from './order.constants';
import { getFeeConfig } from '../settings/settings.service';
import { orderEventData, recordOrderEvent, type EventActor } from './orderEvents';
import type { AddOrderNoteInput, CreateOrderInput, CancelOrderInput, ListAdminOrdersQuery, UpdateOrderStatusInput } from './order.validation';
import { orderInclude, orderAdminInclude, serializeCheckoutQuote, serializeOrder } from './order.serializer';

function getLineUnitPrice(item: {
  product: { price: { toString(): string }; hasVariants: boolean; stockStatus: string; isActive: boolean };
  variant: { price: { toString(): string }; stockStatus: string; isActive: boolean } | null;
}): number {
  if (item.variant) {
    return Number(item.variant.price);
  }
  return Number(item.product.price);
}

function isLineAvailable(item: {
  product: { hasVariants: boolean; stockStatus: string; isActive: boolean };
  variant: { stockStatus: string; isActive: boolean } | null;
}): boolean {
  if (!item.product.isActive) return false;
  if (item.product.hasVariants) {
    return !!item.variant?.isActive && item.variant.stockStatus === 'in_stock';
  }
  return item.product.stockStatus === 'in_stock';
}

function assertCartAvailable(items: Array<Parameters<typeof isLineAvailable>[0] & { product: { name: string } }>) {
  const unavailable = items.filter((item) => !isLineAvailable(item));
  if (unavailable.length) {
    const names = unavailable.map((item) => item.product.name).join(', ');
    throw AppError.badRequest(
      `${names} ${unavailable.length > 1 ? 'are' : 'is'} out of stock or unavailable. Update your cart before checkout.`
    );
  }
}

/**
 * Cancels an order exactly once and gives back everything it held (stock, coupon use).
 * The status update is conditional, so when two actors race (user, admin, expiry job) only the
 * winner restores; the loser gets `false` and does nothing.
 */
export async function cancelOrderAndRestore(
  tx: Prisma.TransactionClient,
  orderId: string,
  data: { cancelReason: string; onlyIfUnpaid?: boolean; by: EventActor; eventType?: 'cancelled' | 'expired'; eventNote?: string }
): Promise<boolean> {
  // Lock the row so the status recorded in the history is the one the cancel really replaced.
  const locked = await tx.$queryRaw<Array<{ status: OrderStatus }>>`SELECT status::text AS status FROM orders WHERE id = ${orderId} FOR UPDATE`;
  if (locked.length !== 1) return false;
  const fromStatus = locked[0].status;

  const { count } = await tx.order.updateMany({
    where: {
      id: orderId,
      status: { notIn: ['cancelled', 'delivered'] },
      // The expiry job passes this so an order paid a moment ago is never cancelled.
      ...(data.onlyIfUnpaid ? { paymentStatus: { in: ['pending', 'failed'] as Array<'pending' | 'failed'> } } : {}),
    },
    data: { status: 'cancelled', cancelReason: data.cancelReason },
  });
  if (count !== 1) return false;

  await recordOrderEvent(tx, orderId, {
    ...data.by,
    type: data.eventType ?? 'cancelled',
    fromStatus,
    toStatus: 'cancelled',
    note: data.eventNote ?? data.cancelReason,
  });
  await restoreStockForOrder(tx, orderId);
  await releaseCouponRedemption(tx, orderId);
  return true;
}

function getVariantTitle(item: {
  variant: {
    optionValues: Array<{
      optionValue: { value: string; option: { name: string } };
    }>;
  } | null;
}): string | null {
  if (!item.variant) return null;
  return item.variant.optionValues
    .map((link) => link.optionValue.value)
    .join(' / ');
}

async function fetchUserCart(userId: string) {
  return prisma.cart.findUnique({
    where: { userId },
    include: cartInclude,
  });
}

export async function getCheckoutQuote(userId: string, couponCode?: string) {
  const cart = await fetchUserCart(userId);

  if (!cart?.items.length) {
    throw AppError.badRequest('Cart is empty');
  }

  assertCartAvailable(cart.items);

  const subtotal = cart.items.reduce(
    (sum, item) => sum + getLineUnitPrice(item) * item.quantity,
    0
  );

  let discount = 0;
  let appliedCoupon: string | null = null;

  if (couponCode?.trim()) {
    const coupon = await validateCouponCode(couponCode, subtotal, userId);
    discount = Number(coupon.discountAmount);
    appliedCoupon = coupon.code;
  }

  return {
    ...serializeCheckoutQuote(subtotal, discount, calculateFees(subtotal, discount, await getFeeConfig())),
    couponCode: appliedCoupon,
  };
}

export async function listOrders(userId: string) {
  const orders = await prisma.order.findMany({
    where: { userId },
    include: orderInclude,
    orderBy: { createdAt: 'desc' },
  });

  return orders.map((order) => serializeOrder(order));
}

export async function getOrderById(userId: string, orderId: string) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId },
    include: orderInclude,
  });

  if (!order) {
    throw AppError.notFound('Order not found');
  }

  return serializeOrder(order);
}

async function findOrderByIdempotencyKey(userId: string, key: string) {
  return prisma.order.findFirst({
    where: { userId, idempotencyKey: key },
    include: orderInclude,
  });
}

/**
 * Places an order from the user's cart.
 *
 * - The cart is read INSIDE the transaction and its items are claimed first (`deleteMany` by id): the
 *   deleted count must equal the items ordered, so two concurrent submits of the same cart cannot
 *   both succeed (the second blocks on the row locks, then sees 0 rows and aborts).
 * - With an `Idempotency-Key`, a repeat request returns the original order instead of a new one.
 */
export async function createOrderFromCart(
  userId: string,
  input: CreateOrderInput,
  idempotencyKey?: string | null
): Promise<{ order: ReturnType<typeof serializeOrder>; created: boolean }> {
  const key = idempotencyKey?.trim() || null;

  if (key) {
    const existing = await findOrderByIdempotencyKey(userId, key);
    if (existing) {
      return { order: serializeOrder(existing), created: false };
    }
  }

  const deliveryAddress = await resolveOrderAddress(userId, input.addressId);
  // Also catches addresses saved before the delivery area was limited.
  await assertDeliverable(deliveryAddress.pincode);
  const shippingAddress = formatAddress(deliveryAddress);

  try {
    const order = await prisma.$transaction(async (tx) => {
      const cart = await tx.cart.findUnique({ where: { userId }, include: cartInclude });

      if (!cart?.items.length) {
        throw AppError.badRequest('Cart is empty');
      }

      const itemIds = cart.items.map((item) => item.id);
      const claimed = await tx.cartItem.deleteMany({ where: { cartId: cart.id, id: { in: itemIds } } });
      if (claimed.count !== itemIds.length) {
        throw AppError.conflict('Your cart changed while placing the order. Please review it and try again.');
      }

      assertCartAvailable(cart.items);

      const subtotal = cart.items.reduce(
        (sum, item) => sum + getLineUnitPrice(item) * item.quantity,
        0
      );

      let discount = 0;
      let couponCode: string | null = null;

      if (input.couponCode?.trim()) {
        const coupon = await validateCouponCode(input.couponCode, subtotal, userId, tx);
        discount = Number(coupon.discountAmount);
        couponCode = coupon.code;
      }

      const fees = calculateFees(subtotal, discount, await getFeeConfig());

      const created = await tx.order.create({
        data: {
          userId,
          orderNumber: generateOrderNumber(),
          status: 'pending',
          paymentMethod: 'online',
          couponCode,
          discountAmount: discount,
          platformFee: fees.platformFee,
          shippingFee: fees.shippingFee,
          totalAmount: calculateOrderTotal(subtotal, discount, fees),
          shippingAddress,
          contactPhone: input.contactPhone,
          notes: input.notes ?? null,
          idempotencyKey: key,
          events: {
            create: orderEventData({ actor: 'customer', actorId: userId, type: 'created', toStatus: 'pending' }),
          },
          items: {
            create: cart.items.map((item) => ({
              productId: item.productId,
              variantId: item.variantId,
              quantity: item.quantity,
              priceAtOrder: getLineUnitPrice(item),
              productName: item.product.name,
              variantTitle: getVariantTitle(item),
            })),
          },
        },
        include: orderInclude,
      });

      if (couponCode) {
        await redeemCoupon(tx, { code: couponCode, userId, orderId: created.id });
      }

      await decrementStock(
        tx,
        cart.items.map((item) => ({
          productId: item.productId,
          variantId: item.variantId,
          quantity: item.quantity,
          name: item.product.name,
        })),
        { reason: 'order', orderId: created.id }
      );

      const user = await tx.user.findUnique({ where: { id: userId }, select: { phone: true } });
      if (user && !user.phone) {
        await tx.user.update({
          where: { id: userId },
          data: { phone: input.contactPhone },
        });
      }

      return created;
    });

    return { order: serializeOrder(order), created: true };
  } catch (error) {
    // A concurrent request with the same key may have just won: hand back its order.
    if (key) {
      const existing = await findOrderByIdempotencyKey(userId, key);
      if (existing) {
        return { order: serializeOrder(existing), created: false };
      }
    }
    throw error;
  }
}

export async function listAdminOrders(query: ListAdminOrdersQuery) {
  const { page, limit, status, search } = query;
  const where: Prisma.OrderWhereInput = {
    ...(status ? { status } : {}),
    ...(search
      ? { OR: [{ orderNumber: { contains: search, mode: 'insensitive' } }, { user: { name: { contains: search, mode: 'insensitive' } } }] }
      : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.order.findMany({
      where,
      include: orderAdminInclude,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.order.count({ where }),
  ]);

  return {
    items: rows.map((row) => serializeOrder(row, { includeUser: true })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };
}

export async function getAdminOrderById(orderId: string) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: orderAdminInclude,
  });

  if (!order) {
    throw AppError.notFound('Order not found');
  }

  return serializeOrder(order, { includeUser: true });
}

const clean = (value: string | null | undefined): string | null => value?.trim() || null;

/**
 * Admin status change. Everything that changes the order (status, tracking details, shipped/delivered time) and
 * the history rows describing it happen in ONE transaction. Customer messages are sent after it commits.
 */
export async function updateOrderStatus(orderId: string, input: UpdateOrderStatusInput, adminId: string | null = null) {
  const existing = await prisma.order.findUnique({
    where: { id: orderId },
    include: { user: { select: { id: true, email: true } } },
  });
  if (!existing) {
    throw AppError.notFound('Order not found');
  }

  const by: EventActor = { actor: 'admin', actorId: adminId };
  const statusChanged = input.status !== existing.status;
  if (statusChanged && !canTransitionOrderStatus(existing.status, input.status)) {
    throw AppError.badRequest(`Cannot change order status from ${existing.status} to ${input.status}`);
  }
  if (!statusChanged && (existing.status === 'delivered' || existing.status === 'cancelled')) {
    throw AppError.badRequest(`Order is already ${existing.status} and cannot be changed`);
  }

  const touchesTracking =
    input.trackingId !== undefined || input.courierName !== undefined || input.trackingUrl !== undefined;
  if (touchesTracking && input.status !== 'shipped') {
    throw AppError.badRequest('Courier and tracking details can only be set when the order is shipped');
  }

  // Tracking details: what was sent wins, otherwise what is already saved.
  const courierName = input.courierName !== undefined ? clean(input.courierName) : existing.courierName;
  const trackingId = input.trackingId !== undefined ? clean(input.trackingId) : existing.trackingId;
  if (input.status === 'shipped' && (!courierName || !trackingId)) {
    throw AppError.badRequest('Courier name and tracking number are required to ship an order');
  }
  const trackingChanged =
    input.status === 'shipped' && (courierName !== existing.courierName || trackingId !== existing.trackingId);
  let trackingUrl = existing.trackingUrl;
  if (input.status === 'shipped') {
    if (input.trackingUrl !== undefined && clean(input.trackingUrl)) {
      trackingUrl = clean(input.trackingUrl);
    } else if (input.trackingUrl === null || input.trackingUrl === '' || trackingChanged || !existing.trackingUrl) {
      // Cleared, or the courier / number changed so the old link is wrong: build one for known couriers.
      trackingUrl = buildTrackingUrl(courierName, trackingId);
    }
  }
  const trackingUrlChanged = input.status === 'shipped' && trackingUrl !== existing.trackingUrl;
  const trackingTouched = trackingChanged || trackingUrlChanged;

  if (!statusChanged && !trackingTouched && !clean(input.note)) {
    throw AppError.badRequest('Nothing to change');
  }

  await prisma.$transaction(async (tx) => {
    if (input.status === 'cancelled') {
      // Same exactly-once cancel as the customer path: restores stock and the coupon use.
      const won = await cancelOrderAndRestore(tx, orderId, {
        cancelReason: 'Cancelled by admin',
        by,
        // Same rule as every other status change: the note is part of the (customer-visible) event.
        eventNote: clean(input.note) ? `Cancelled by admin: ${clean(input.note)}` : undefined,
      });
      if (!won) {
        throw AppError.badRequest('Order was already cancelled or delivered');
      }
      return;
    }

    const now = new Date();
    // Guarded by the status we validated against, so a concurrent change cannot be overwritten.
    const { count } = await tx.order.updateMany({
      // Also guarded by the tracking we started from, so two admins editing it at once cannot overwrite each other.
      where: {
        id: orderId,
        status: existing.status,
        courierName: existing.courierName,
        trackingId: existing.trackingId,
        trackingUrl: existing.trackingUrl,
      },
      data: {
        status: input.status,
        ...(input.status === 'shipped' ? { courierName, trackingId, trackingUrl } : {}),
        ...(statusChanged && input.status === 'shipped' ? { shippedAt: now } : {}),
        ...(statusChanged && input.status === 'delivered' ? { deliveredAt: now } : {}),
      },
    });
    if (count !== 1) {
      throw AppError.conflict('Order status changed while updating. Reload and try again.');
    }

    if (statusChanged) {
      await recordOrderEvent(tx, orderId, {
        ...by,
        type: 'status_changed',
        fromStatus: existing.status,
        toStatus: input.status,
        note: clean(input.note),
      });
    }
    if (trackingTouched) {
      await recordOrderEvent(tx, orderId, {
        ...by,
        type: 'tracking_added',
        fromStatus: existing.status,
        toStatus: input.status,
        note: [courierName, trackingId].filter(Boolean).join(' · '),
      });
    }
    if (!statusChanged && !trackingTouched && clean(input.note)) {
      await recordOrderEvent(tx, orderId, { ...by, type: 'note', note: clean(input.note), customerVisible: false });
    }
  });

  if (input.status === 'cancelled') {
    await refundIfPaidAfterCancel(orderId);
  }

  const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: orderAdminInclude });

  if (statusChanged || trackingTouched) {
    void notifyOrderUpdate(
      existing.user.id,
      existing.user.email,
      order.orderNumber,
      statusChanged ? `Order ${order.orderNumber} ${input.status === 'shipped' ? 'shipped' : input.status === 'delivered' ? 'delivered' : 'updated'}` : `Order ${order.orderNumber} tracking updated`,
      describeOrderUpdate(order, input.status, statusChanged),
      order.id
    );
  }

  return serializeOrder(order, { includeUser: true });
}

function describeOrderUpdate(
  order: { orderNumber: string; courierName: string | null; trackingId: string | null; trackingUrl: string | null },
  status: OrderStatus,
  statusChanged: boolean
): string {
  if (status === 'shipped') {
    const details = [
      order.courierName ? `Courier: ${order.courierName}` : null,
      order.trackingId ? `Tracking number: ${order.trackingId}` : null,
      order.trackingUrl ? `Track: ${order.trackingUrl}` : null,
    ].filter(Boolean);
    const lead = statusChanged
      ? `Your order ${order.orderNumber} has been shipped.`
      : `The tracking details for your order ${order.orderNumber} were updated.`;
    return details.length ? `${lead} ${details.join('. ')}.` : lead;
  }
  if (status === 'delivered') {
    return `Your order ${order.orderNumber} has been delivered. Thank you for shopping with us!`;
  }
  return `Your order ${order.orderNumber} status is now ${status}.`;
}

/** Admin note on an order's history. Internal unless the admin marks it as visible to the customer. */
export async function addOrderNote(orderId: string, input: AddOrderNoteInput, adminId: string | null) {
  const exists = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true } });
  if (!exists) {
    throw AppError.notFound('Order not found');
  }
  await prisma.$transaction((tx) =>
    recordOrderEvent(tx, orderId, {
      actor: 'admin',
      actorId: adminId,
      type: 'note',
      note: input.note,
      customerVisible: input.visibleToCustomer === true,
    })
  );
  const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: orderAdminInclude });
  return serializeOrder(order, { includeUser: true });
}

/**
 * Decides the refund from a FRESH read taken after the cancel step. The row read before cancelling can
 * be stale: a payment webhook may mark the order paid in between, and refunding from the old row
 * would leave a cancelled order that keeps the customer's money.
 */
async function refundIfPaidAfterCancel(orderId: string) {
  const fresh = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
  if (fresh.paymentStatus !== 'paid') return;
  await refundPayment(
    {
      id: fresh.id,
      kind: 'order',
      number: fresh.orderNumber,
      paymentRef: fresh.paymentRef,
      refundId: fresh.refundId,
    },
    Number(fresh.totalAmount.toString())
  );
}

/** Admin action: re-run a refund that failed when the order was cancelled (`refundError` is set). */
export async function retryOrderRefund(orderId: string) {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) {
    throw AppError.notFound('Order not found');
  }
  if (order.status !== 'cancelled' || order.paymentStatus !== 'paid' || order.refundId || !order.refundError) {
    throw AppError.badRequest('This order has no failed refund to retry');
  }

  await refundPayment(
    {
      id: order.id,
      kind: 'order',
      number: order.orderNumber,
      paymentRef: order.paymentRef,
      refundId: order.refundId,
    },
    Number(order.totalAmount.toString())
  );

  // Success clears refundError; failure leaves the new error visible. Either way return the order.
  const fresh = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: orderAdminInclude });
  return serializeOrder(fresh, { includeUser: true });
}

const USER_CANCELLABLE_ORDER_STATUSES = new Set(['pending', 'confirmed', 'processing']);

export async function cancelOrderByUser(userId: string, orderId: string, input: CancelOrderInput) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId },
    include: { user: { select: { email: true } } },
  });

  if (!order) {
    throw AppError.notFound('Order not found');
  }

  if (!USER_CANCELLABLE_ORDER_STATUSES.has(order.status)) {
    throw AppError.badRequest('This order can no longer be cancelled');
  }

  // Cancel first (exactly once), then refund: a failed refund is recorded on the order, never lost.
  await prisma.$transaction(async (tx) => {
    const won = await cancelOrderAndRestore(tx, orderId, { cancelReason: input.reason, by: { actor: 'customer', actorId: userId } });
    if (!won) {
      throw AppError.badRequest('This order can no longer be cancelled');
    }
  });

  await refundIfPaidAfterCancel(orderId);

  const updated = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: orderInclude });

  void notifyOrderUpdate(
    userId,
    order.user.email,
    order.orderNumber,
    `Order ${order.orderNumber} cancelled`,
    `Your order ${order.orderNumber} was cancelled.`,
    order.id
  );

  return serializeOrder(updated);
}
