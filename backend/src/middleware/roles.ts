import type { NextFunction, Request, Response } from 'express';
import { isStaffRole, MANAGER_REFUND_LIMIT } from '@ecomm/shared';
import { AppError } from '../errors/AppError';
import { prisma } from '../config/prisma';
import { authorize } from './auth';

/**
 * Per-route role rules (the security suite fails any /api/admin route without one).
 * See docs/API.md for the role matrix.
 */
export const requireRole = authorize;
export const ownerOnly = requireRole('owner');
export const managers = requireRole('owner', 'manager');
export const anyStaff = requireRole('owner', 'manager', 'staff');

/** Mount-level gate for /api/admin: any staff account. Deliberately not a role rule, so each route still needs one. */
export function staffOnly(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) return next(AppError.unauthorized());
  if (!isStaffRole(req.user.role)) return next(AppError.forbidden());
  next();
}

/** Staff move no money; managers only up to the limit. */
export function assertMayRefund(role: string, amount: number): void {
  if (role === 'owner' || amount <= 0) return;
  if (role === 'manager' && amount <= MANAGER_REFUND_LIMIT) return;
  throw AppError.forbidden(
    role === 'manager' ? `Refunds above Rs ${MANAGER_REFUND_LIMIT} need the owner` : 'Your role cannot issue refunds'
  );
}

/** What is still refundable on a paid order or booking (0 when it was never paid). */
async function refundable(kind: 'order' | 'booking', id: string): Promise<number> {
  const select = { paymentStatus: true, totalAmount: true, refundedTotal: true } as const;
  const row =
    kind === 'order'
      ? await prisma.order.findUnique({ where: { id }, select })
      : await prisma.booking.findUnique({ where: { id }, select });
  if (!row || row.paymentStatus !== 'paid') return 0;
  return Number(row.totalAmount) - Number(row.refundedTotal);
}

type AmountOf = (req: Request) => Promise<number>;

function refundGuard(amountOf: AmountOf) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    assertMayRefund(req.user!.role, await amountOf(req));
    next();
  };
}

const idOf = (req: Request) => String(req.params.id);

/** For status changes: only cancelling gives money back. */
export const cancelRefundGuard = (kind: 'order' | 'booking') =>
  refundGuard(async (req) => (req.body?.status === 'cancelled' ? refundable(kind, idOf(req)) : 0));

export const retryRefundGuard = (kind: 'order' | 'booking') => refundGuard((req) => refundable(kind, idOf(req)));

/** Recording a booking payment as refunded is a money action as well. */
export const bookingPaymentGuard = refundGuard(async (req) =>
  req.body?.paymentStatus === 'refunded' ? refundable('booking', idOf(req)) : 0
);

export const returnRefundGuard = refundGuard(async (req) => {
  const row = await prisma.returnRequest.findUnique({
    where: { id: idOf(req) },
    include: { items: true, order: { select: { shippingFee: true, platformFee: true } } },
  });
  if (!row) return 0;
  const items = row.items.reduce((sum, i) => sum + Number(i.refundAmount), 0);
  const fees = req.body?.includeShipping ? Number(row.order.shippingFee) + Number(row.order.platformFee) : 0;
  return items + fees;
});
