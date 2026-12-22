import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../../config/prisma';
import { writeAudit } from './audit.service';

/** Loads the current row of an /api/admin/<segment>/:id resource, for the before/after summary. */
const LOADERS: Record<string, (id: string) => Promise<unknown>> = {
  orders: (id) => prisma.order.findUnique({ where: { id }, select: { orderNumber: true, status: true, paymentStatus: true, totalAmount: true, refundedTotal: true } }),
  bookings: (id) => prisma.booking.findUnique({ where: { id }, select: { bookingNumber: true, status: true, paymentStatus: true, totalAmount: true, refundedTotal: true } }),
  returns: (id) => prisma.returnRequest.findUnique({ where: { id }, select: { status: true, refundAmount: true, restock: true } }),
  products: (id) => prisma.product.findUnique({ where: { id }, select: { name: true, price: true, stockQuantity: true, isActive: true } }),
  coupons: (id) => prisma.coupon.findUnique({ where: { id }, select: { code: true, discountType: true, discountValue: true, isActive: true } }),
  banners: (id) => prisma.banner.findUnique({ where: { id }, select: { title: true, linkType: true, isActive: true, startsAt: true, endsAt: true } }),
  reviews: (id) => prisma.review.findUnique({ where: { id }, select: { status: true, rating: true } }),
  staff: (id) => prisma.user.findUnique({ where: { id }, select: { name: true, role: true, deactivatedAt: true } }),
};

const MONEY_PATHS = /\/(retry-refund|refund|payment)$/;

/**
 * Records every successful admin write. The row is saved just before the response goes out.
 * Mounted once per /api/admin router, after authentication; only the first one acts.
 */
export function auditAdminWrites(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS' || res.locals.audited) return next();
  res.locals.audited = true;

  const path = req.originalUrl.split('?')[0].replace(/^\/api\/admin\//, '').replace(/\/+$/, '');
  const [entity = 'admin', entityId] = path.split('/');
  const load = () => (entityId && LOADERS[entity] ? LOADERS[entity](entityId).catch(() => null) : Promise.resolve(null));
  const input = req.body && Object.keys(req.body).length ? { ...req.body } : undefined;

  void load().then((before) => {
    const send = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.statusCode >= 400 || !req.user) return send(body);
      void (async () => {
        const data = (body as { data?: { id?: string } } | undefined)?.data;
        const after = await load();
        const moneyAction =
          MONEY_PATHS.test(path) || ((entity === 'orders' || entity === 'bookings') && input?.status === 'cancelled');
        const id = entityId ?? data?.id ?? null;
        await writeAudit({
          actor: req.user!,
          action: `${req.method} /${path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ':id')}`,
          entity,
          entityId: id,
          summary: { input, before, after },
          moneyAction,
          ip: req.ip,
        });
        send(body);
      })();
      return res;
    }) as Response['json'];
    next();
  }, next);
}
