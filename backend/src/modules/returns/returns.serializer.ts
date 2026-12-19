import type { Prisma } from '@prisma/client';
import type { ReturnRefundPreview } from '@ecomm/shared';
import { fromPaise, toPaise } from './returns.amounts';

export const returnInclude = {
  items: {
    include: {
      orderItem: {
        include: { product: { select: { imageUrl: true } }, variant: { select: { imageUrl: true } } },
      },
    },
  },
  photos: { orderBy: { sortOrder: 'asc' } },
  order: {
    select: {
      id: true,
      orderNumber: true,
      userId: true,
      totalAmount: true,
      discountAmount: true,
      refundedTotal: true,
      refundError: true,
      paymentRef: true,
      paymentStatus: true,
      items: { select: { priceAtOrder: true, quantity: true } },
    },
  },
  user: { select: { id: true, name: true, email: true } },
} satisfies Prisma.ReturnRequestInclude;

export type ReturnRow = Prisma.ReturnRequestGetPayload<{ include: typeof returnInclude }>;

const money = (value: { toString(): string } | null | undefined) => Number(value?.toString() ?? 0);

/** Shipping + platform fee on an order: what was paid beyond the goods. */
export function orderFees(order: ReturnRow['order']): number {
  const subtotal = order.items.reduce((sum, item) => sum + toPaise(money(item.priceAtOrder)) * item.quantity, 0);
  const goods = subtotal - toPaise(money(order.discountAmount));
  return Math.max(fromPaise(toPaise(money(order.totalAmount)) - goods), 0);
}

export function sumItems(items: ReturnRow['items']): number {
  return fromPaise(items.reduce((sum, item) => sum + toPaise(money(item.refundAmount)), 0));
}

export function serializeReturn(row: ReturnRow, options: { admin?: boolean; preview?: ReturnRefundPreview } = {}) {
  return {
    id: row.id,
    orderId: row.orderId,
    orderNumber: row.order.orderNumber,
    status: row.status,
    reasonType: row.reasonType,
    reason: row.reason,
    adminNote: row.adminNote,
    restock: row.restock,
    photos: row.photos.map((photo) => photo.url),
    items: row.items.map((item) => ({
      id: item.id,
      orderItemId: item.orderItemId,
      productName: item.orderItem.productName,
      variantTitle: item.orderItem.variantTitle,
      imageUrl: item.orderItem.variant?.imageUrl ?? item.orderItem.product.imageUrl,
      quantity: item.quantity,
      refundAmount: money(item.refundAmount).toFixed(2),
    })),
    itemsAmount: sumItems(row.items).toFixed(2),
    shippingRefund: money(row.shippingRefund).toFixed(2),
    refundAmount: row.refundAmount ? money(row.refundAmount).toFixed(2) : null,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    receivedAt: row.receivedAt?.toISOString() ?? null,
    refundedAt: row.refundedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    ...(options.admin
      ? {
          refundError: row.order.refundError,
          customer: { id: row.user.id, name: row.user.name, email: row.user.email },
          ...(options.preview ? { refundPreview: options.preview } : {}),
        }
      : {}),
  };
}
