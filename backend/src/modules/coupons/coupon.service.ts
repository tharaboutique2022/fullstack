import type { Coupon, Prisma } from '@prisma/client';
import { AppError } from '../../errors/AppError';
import { prisma } from '../../config/prisma';

export function calculateCouponDiscount(coupon: Coupon, subtotal: number): number {
  const minOrder = Number(coupon.minOrderAmount);
  if (subtotal < minOrder) {
    throw AppError.badRequest(`Minimum order amount for this coupon is ₹${minOrder.toFixed(2)}`);
  }

  const raw =
    coupon.discountType === 'percent'
      ? (subtotal * Number(coupon.discountValue)) / 100
      : Number(coupon.discountValue);

  return Math.min(Math.max(raw, 0), subtotal);
}

export async function validateCouponCode(
  code: string,
  subtotal: number,
  userId?: string,
  db: Pick<Prisma.TransactionClient, 'coupon' | 'couponRedemption'> = prisma
) {
  const coupon = await db.coupon.findFirst({
    where: {
      code: code.trim().toUpperCase(),
      isActive: true,
    },
  });

  if (!coupon) {
    throw AppError.badRequest('Invalid coupon code');
  }

  if (coupon.expiresAt && coupon.expiresAt.getTime() < Date.now()) {
    throw AppError.badRequest('This coupon has expired');
  }

  if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) {
    throw AppError.badRequest('This coupon has reached its usage limit');
  }

  if (userId) {
    const used = await db.couponRedemption.count({
      where: { couponId: coupon.id, userId, order: { status: { not: 'cancelled' } } },
    });
    if (used >= coupon.perUserLimit) {
      throw AppError.badRequest('You have already used this coupon');
    }
  }

  const discountAmount = calculateCouponDiscount(coupon, subtotal);

  return {
    code: coupon.code,
    description: coupon.description,
    discountType: coupon.discountType,
    discountValue: coupon.discountValue.toString(),
    discountAmount: discountAmount.toFixed(2),
  };
}

/**
 * Redeems a coupon for an order. MUST run inside the order's transaction so a failure rolls the
 * order back.
 *
 * 1. Conditional increment (`used_count < max_uses`) in a single UPDATE: it takes the coupon row
 *    lock, so concurrent redemptions are serialized and cannot exceed maxUses.
 * 2. Per-customer check after the lock is held, so two parallel orders by the same user cannot
 *    both slip under perUserLimit.
 * 3. Records the redemption (unique per order).
 */
export async function redeemCoupon(
  tx: Prisma.TransactionClient,
  input: { code: string; userId: string; orderId: string }
) {
  const coupon = await tx.coupon.findFirst({
    where: { code: input.code.trim().toUpperCase(), isActive: true },
  });
  if (!coupon) {
    throw AppError.badRequest('Invalid coupon code');
  }
  if (coupon.expiresAt && coupon.expiresAt.getTime() < Date.now()) {
    throw AppError.badRequest('This coupon has expired');
  }

  const updated = await tx.$executeRaw`
    UPDATE "coupons" SET "used_count" = "used_count" + 1
    WHERE "id" = ${coupon.id} AND ("max_uses" IS NULL OR "used_count" < "max_uses")`;
  if (updated !== 1) {
    throw AppError.badRequest('This coupon has reached its usage limit');
  }

  const used = await tx.couponRedemption.count({
    where: { couponId: coupon.id, userId: input.userId, order: { status: { not: 'cancelled' } } },
  });
  if (used >= coupon.perUserLimit) {
    throw AppError.badRequest('You have already used this coupon');
  }

  await tx.couponRedemption.create({
    data: { couponId: coupon.id, userId: input.userId, orderId: input.orderId },
  });
}

/** Gives a coupon use back when its order is cancelled or expires. Safe to call twice. */
export async function releaseCouponRedemption(tx: Prisma.TransactionClient, orderId: string) {
  const redemption = await tx.couponRedemption.findUnique({ where: { orderId } });
  if (!redemption) return;

  await tx.couponRedemption.delete({ where: { id: redemption.id } });
  await tx.$executeRaw`
    UPDATE "coupons" SET "used_count" = "used_count" - 1
    WHERE "id" = ${redemption.couponId} AND "used_count" > 0`;
}

export async function listCoupons({ page, limit, search }: { page: number; limit: number; search?: string }) {
  const where: Prisma.CouponWhereInput = search
    ? {
        OR: [
          { code: { contains: search, mode: 'insensitive' } },
          { description: { contains: search, mode: 'insensitive' } },
        ],
      }
    : {};
  const [total, coupons] = await Promise.all([
    prisma.coupon.count({ where }),
    prisma.coupon.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit }),
  ]);
  return {
    items: coupons.map(serializeCoupon),
    pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
  };
}

export async function createCoupon(data: {
  code: string;
  description?: string | null;
  discountType: 'percent' | 'fixed';
  discountValue: number;
  minOrderAmount?: number;
  maxUses?: number | null;
  perUserLimit?: number;
  expiresAt?: string | null;
  isActive?: boolean;
}) {
  const coupon = await prisma.coupon.create({
    data: {
      code: data.code.trim().toUpperCase(),
      description: data.description ?? null,
      discountType: data.discountType,
      discountValue: data.discountValue,
      minOrderAmount: data.minOrderAmount ?? 0,
      maxUses: data.maxUses ?? null,
      perUserLimit: data.perUserLimit ?? 1,
      expiresAt: data.expiresAt ? new Date(data.expiresAt) : null,
      isActive: data.isActive ?? true,
    },
  });
  return serializeCoupon(coupon);
}

export async function updateCoupon(
  id: string,
  data: Partial<{
    description: string | null;
    discountType: 'percent' | 'fixed';
    discountValue: number;
    minOrderAmount: number;
    maxUses: number | null;
    perUserLimit: number;
    expiresAt: string | null;
    isActive: boolean;
  }>
) {
  const coupon = await prisma.coupon.update({
    where: { id },
    data: {
      ...data,
      expiresAt:
        data.expiresAt === undefined ? undefined : data.expiresAt ? new Date(data.expiresAt) : null,
    },
  });
  return serializeCoupon(coupon);
}

function serializeCoupon(coupon: Coupon) {
  return {
    id: coupon.id,
    code: coupon.code,
    description: coupon.description,
    discountType: coupon.discountType,
    discountValue: coupon.discountValue.toString(),
    minOrderAmount: coupon.minOrderAmount.toString(),
    maxUses: coupon.maxUses,
    perUserLimit: coupon.perUserLimit,
    usedCount: coupon.usedCount,
    expiresAt: coupon.expiresAt?.toISOString() ?? null,
    isActive: coupon.isActive,
    createdAt: coupon.createdAt.toISOString(),
    updatedAt: coupon.updatedAt.toISOString(),
  };
}
