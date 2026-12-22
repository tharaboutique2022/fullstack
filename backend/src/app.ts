import express from 'express';
import cors from 'cors';
import { corsOptions } from './config/cors';
import { notFoundHandler, errorHandler, validate } from './middleware/errorHandler';
import { requestLogger } from './middleware/requestLogger';
import { requestId } from './middleware/requestId';
import { securityHeaders } from './middleware/security';
import { authenticate } from './middleware/auth';
import { staffOnly } from './middleware/roles';
import { auditAdminWrites } from './modules/audit/audit.middleware';
import analyticsRoutes from './modules/analytics/analytics.routes';
import inventoryRoutes from './modules/inventory/inventory.routes';
import { adminBannerRouter, publicBannerRouter } from './modules/banners/banner.routes';
import broadcastRoutes from './modules/broadcasts/broadcast.routes';
import exportRoutes from './modules/exports/export.routes';
import auditRoutes from './modules/audit/audit.routes';
import staffRoutes from './modules/staff/staff.routes';
import authRoutes from './modules/auth/auth.routes';
import cartRoutes from './modules/cart/cart.routes';
import orderRoutes, { adminRouter as orderAdminRouter } from './modules/orders/order.routes';
import returnRoutes, { adminRouter as returnAdminRouter } from './modules/returns/returns.routes';
import bookingRoutes, { adminRouter as bookingAdminRouter } from './modules/bookings/booking.routes';
import addressRoutes from './modules/addresses/address.routes';
import * as productRoutes from './modules/products/product.routes';
import * as serviceRoutes from './modules/services/service.routes';
import notificationRoutes from './modules/notifications/notification.routes';
import reviewRoutes, { adminRouter as reviewAdminRouter } from './modules/reviews/review.routes';
import wishlistRoutes from './modules/wishlist/wishlist.routes';
import { couponRouter, couponAdminRouter } from './modules/coupons/coupon.routes';
import userAdminRoutes from './modules/users/user.routes';
import accountRoutes from './modules/users/account.routes';
import { deleteAccountPage, submitDeletionRequest } from './modules/users/account.controller';
import { deletionRequestSchema } from './modules/users/account.validation';
import paymentRoutes from './modules/payments/payment.routes';
import reconciliationRoutes from './modules/reconciliation/reconciliation.routes';
import { adminMediaRouter, customerMediaRouter } from './modules/media/media.routes';
import { localUploadDir } from './services/storage/local.storage';
import { razorpayWebhook } from './modules/payments/webhook.controller';
import { authLimiter, globalLimiter } from './middleware/rateLimit';
import * as linksController from './modules/links/links.controller';
import invoiceRoutes, { invoiceAdminRouter } from './modules/invoices/invoice.routes';
import { settingsRouter, contentRouter, settingsAdminRouter, contentAdminRouter } from './modules/settings/settings.routes';
import { getAppConfig } from './modules/settings/appConfig';
import { legalPage } from './modules/settings/settings.controller';
import { env } from './config/env';
import { sendError, sendSuccess } from './utils/apiResponse';
import { prisma } from './config/prisma';
import { isShuttingDown } from './lifecycle';

const app = express();

// Behind Render's proxy req.ip would otherwise be the proxy for every client, so one IP could lock out everyone.
app.set('trust proxy', env.trustProxy);

app.use(requestId);
app.use(requestLogger);
app.use(securityHeaders);
app.use(cors(corsOptions));
// Razorpay webhook needs the raw body for signature verification: must be mounted before express.json().
app.post('/api/payments/razorpay/webhook', express.raw({ type: 'application/json', limit: '256kb' }), razorpayWebhook);
// Body limits per route group: the admin panel sends larger payloads (product/service content),
// everything else (customers, auth, payments) is capped at 20 kb. A parsed body is not parsed twice.
app.use('/api/admin', express.json({ limit: '1mb' }));
app.use(express.json({ limit: '20kb' }));
app.use(express.urlencoded({ extended: false, limit: '20kb' }));

// Readiness: can this instance serve traffic right now? (database reachable and not shutting down).
// /health = "is the process alive" (liveness); /ready = "should it receive requests" (readiness).
app.get('/ready', async (_req, res) => {
  if (isShuttingDown()) {
    sendError(res, 'Shutting down', 503, 'INTERNAL_ERROR');
    return;
  }
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise((_, reject) => setTimeout(() => reject(new Error('database check timed out')), 3000).unref()),
    ]);
    sendSuccess(res, { status: 'ready' as const, database: 'up' as const }, 'API is ready');
  } catch {
    // Clients only learn that we are not ready; details stay out of the response.
    sendError(res, 'Database unavailable', 503, 'INTERNAL_ERROR');
  }
});

app.get('/health', (_req, res) => {
  sendSuccess(res, { status: 'ok' as const }, 'API is healthy');
});

app.get('/.well-known/apple-app-site-association', linksController.appleAppSiteAssociation);
app.get('/.well-known/assetlinks.json', linksController.assetLinks);
app.get('/p/:id', linksController.sharePage('product'));
app.get('/s/:id', linksController.sharePage('provider'));
app.get('/legal/:slug', legalPage);
app.get('/delete-account', deleteAccountPage);

// Health checks (load balancer, uptime monitors) must never be rate limited.
app.use(globalLimiter);

// Development only: serve images written by the local storage provider. Production uses Cloudinary.
if (!env.isProduction && env.storage.provider === 'local') {
  app.use('/uploads', express.static(localUploadDir(), { fallthrough: false, index: false, dotfiles: 'deny' }));
}

app.use('/api/auth', authRoutes);
app.post('/delete-account', authLimiter, validate(deletionRequestSchema), submitDeletionRequest);
app.use('/api/users', accountRoutes);
app.get('/api/app-config', getAppConfig);
app.use('/api/banners', publicBannerRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/content', contentRouter);
app.use('/api/media', customerMediaRouter);
app.use('/api/cart', cartRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/returns', returnRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/coupons', couponRouter);
app.use('/api/wishlist', wishlistRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/addresses', addressRoutes);
app.use('/api', productRoutes.publicRouter);
app.use('/api', serviceRoutes.publicRouter);

// Every admin route also declares its own role rule; successful writes are recorded in the audit log.
const adminGuard = [authenticate, staffOnly, auditAdminWrites];
app.use('/api/admin/staff', ...adminGuard, staffRoutes);
app.use('/api/admin/analytics', ...adminGuard, analyticsRoutes);
app.use('/api/admin/inventory', ...adminGuard, inventoryRoutes);
app.use('/api/admin/banners', ...adminGuard, adminBannerRouter);
app.use('/api/admin/broadcasts', ...adminGuard, broadcastRoutes);
app.use('/api/admin/exports', ...adminGuard, exportRoutes);
app.use('/api/admin/audit-log', ...adminGuard, auditRoutes);
app.use('/api/admin', ...adminGuard, productRoutes.adminRouter);
app.use('/api/admin', ...adminGuard, serviceRoutes.adminRouter);
app.use('/api/admin/users', ...adminGuard, userAdminRoutes);
app.use('/api/admin/coupons', ...adminGuard, couponAdminRouter);
app.use('/api/admin/orders', ...adminGuard, orderAdminRouter);
app.use('/api/admin/returns', ...adminGuard, returnAdminRouter);
app.use('/api/admin/reviews', ...adminGuard, reviewAdminRouter);
app.use('/api/admin/reconciliation', ...adminGuard, reconciliationRoutes);
app.use('/api/admin/bookings', ...adminGuard, bookingAdminRouter);
app.use('/api/admin/settings', ...adminGuard, settingsAdminRouter);
app.use('/api/admin/content', ...adminGuard, contentAdminRouter);
app.use('/api/admin/invoices', ...adminGuard, invoiceAdminRouter);
app.use('/api/admin/media', ...adminGuard, adminMediaRouter);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
