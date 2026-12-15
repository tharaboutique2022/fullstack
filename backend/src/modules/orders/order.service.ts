import type { Prisma } from '@prisma/client';
import { AppError } from '../../errors/AppError';
import { canTransitionOrderStatus, formatAddress } from '@ecomm/shared';
import { resolveOrderAddress } from '../addresses/address.service';
import { prisma } from '../../config/prisma';
import { generateOrderNumber } from '../../utils/helpers';
import { cartInclude } from '../cart/cart.serializer';
import { calculateCouponDiscount, redeemCoupon, releaseCouponRedemption, validateCouponCode } from '../coupons/coupon.service';
import { decrementStock, restoreStockForOrder } from '../stock/stock.service';
import { refundPayment } from '../payments/razorpay.service';
import { notifyOrderUpdate } from '../../services/notification.service';
import { calculateOrderTotal } from './order.constants';
import type { CreateOrderInput, CancelOrderInput, ListAdminOrdersQuery, UpdateOrderStatusInput } from './order.validation';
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
  data: { cancelReason: string; onlyIfUnpaid?: boolean }
): Promise<boolean> {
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
    ...serializeCheckoutQuote(subtotal, discount),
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

      const created = await tx.order.create({
        data: {
          userId,
          orderNumber: generateOrderNumber(),
          status: 'pending',
          paymentMethod: 'online',
          couponCode,
          discountAmount: discount,
          totalAmount: calculateOrderTotal(subtotal, discount),
          shippingAddress,
          contactPhone: input.contactPhone,
          notes: input.notes ?? null,
          idempotencyKey: key,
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
        }))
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
  const { page, limit, status } = query;
  const where = status ? { status } : {};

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

export async function updateOrderStatus(orderId: string, input: UpdateOrderStatusInput) {
  const existing = await prisma.order.findUnique({
    where: { id: orderId },
    include: { user: { select: { id: true, email: true } } },
  });
  if (!existing) {
    throw AppError.notFound('Order not found');
  }

  const statusChanged = input.status !== existing.status;
  if (statusChanged && !canTransitionOrderStatus(existing.status, input.status)) {
    throw AppError.badRequest(`Cannot change order status from ${existing.status} to ${input.status}`);
  }
  if (!statusChanged && (existing.status === 'delivered' || existing.status === 'cancelled')) {
    throw AppError.badRequest(`Order is already ${existing.status} and cannot be changed`);
  }

  await prisma.$transaction(async (tx) => {
    if (input.status === 'cancelled') {
      // Same exactly-once cancel as the customer path: restores stock and the coupon use.
      const won = await cancelOrderAndRestore(tx, orderId, { cancelReason: 'Cancelled by admin' });
      if (!won) {
        throw AppError.badRequest('Order was already cancelled or delivered');
      }
      if (input.trackingId !== undefined) {
        await tx.order.update({ where: { id: orderId }, data: { trackingId: input.trackingId } });
      }
      return;
    }

    // Guarded by the status we validated against, so a concurrent change cannot be overwritten.
    const { count } = await tx.order.updateMany({
      where: { id: orderId, status: existing.status },
      data: {
        status: input.status,
        ...(input.trackingId !== undefined ? { trackingId: input.trackingId } : {}),
      },
    });
    if (count !== 1) {
      throw AppError.conflict('Order status changed while updating. Reload and try again.');
    }
  });

  if (input.status === 'cancelled') {
    await refundIfPaidAfterCancel(orderId);
  }

  const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: orderAdminInclude });

  const statusMessage =
    input.status === 'shipped'
      ? `Your order ${order.orderNumber} has been shipped${input.trackingId ? ` (Tracking: ${input.trackingId})` : ''}.`
      : `Your order ${order.orderNumber} status is now ${input.status}.`;

  void notifyOrderUpdate(
    existing.user.id,
    existing.user.email,
    order.orderNumber,
    `Order ${order.orderNumber} updated`,
    statusMessage,
    order.id
  );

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
    const won = await cancelOrderAndRestore(tx, orderId, { cancelReason: input.reason });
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
