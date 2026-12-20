import { Router } from 'express';
import { authenticate } from '../../middleware/auth';
import { userActionLimiter } from '../../middleware/rateLimit';
import { validate, validateQuery } from '../../middleware/errorHandler';
import * as orderController from './order.controller';
import { listAdminOrderInvoices, listMyOrderInvoices } from '../invoices/invoice.controller';
import {
  addOrderNoteSchema,
  createOrderSchema,
  cancelOrderSchema,
  listAdminOrdersQuerySchema,
  updateOrderStatusSchema,
} from './order.validation';

const router = Router();

router.use(authenticate);

router.get('/checkout-quote', orderController.getCheckoutQuote);
router.get('/', orderController.listOrders);
router.get('/:id', orderController.getOrder);
router.get('/:id/invoices', listMyOrderInvoices);
router.post('/:id/cancel', validate(cancelOrderSchema), orderController.cancelOrder);
router.post('/', userActionLimiter, validate(createOrderSchema), orderController.createOrder);

export const adminRouter = Router();

adminRouter.get(
  '/',
  validateQuery(listAdminOrdersQuerySchema),
  orderController.listAdminOrders
);
adminRouter.get('/:id', orderController.getAdminOrder);
adminRouter.patch(
  '/:id/status',
  validate(updateOrderStatusSchema),
  orderController.updateOrderStatus
);
adminRouter.get('/:id/invoices', listAdminOrderInvoices);
adminRouter.post('/:id/retry-refund', orderController.retryOrderRefund);
adminRouter.post('/:id/notes', validate(addOrderNoteSchema), orderController.addOrderNote);

export default router;
