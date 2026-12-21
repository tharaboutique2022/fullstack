import { Router } from 'express';
import { anyStaff, bookingPaymentGuard, cancelRefundGuard, managers, retryRefundGuard } from '../../middleware/roles';
import { authenticate } from '../../middleware/auth';
import { validate, validateQuery } from '../../middleware/errorHandler';
import * as bookingController from './booking.controller';
import {
  createBookingSchema,
  cancelBookingSchema,
  listAdminBookingsQuerySchema,
  updateBookingStatusSchema,
  rescheduleBookingSchema,
  updateBookingPaymentSchema,
} from './booking.validation';

const router = Router();

router.use(authenticate);

router.get('/', bookingController.listBookings);
router.get('/:id', bookingController.getBooking);
router.post('/:id/reschedule', validate(rescheduleBookingSchema), bookingController.rescheduleBooking);
router.post('/:id/cancel', validate(cancelBookingSchema), bookingController.cancelBooking);
router.post('/', validate(createBookingSchema), bookingController.createBooking);

export const adminRouter = Router();

adminRouter.get(
  '/',
  anyStaff,
  validateQuery(listAdminBookingsQuerySchema),
  bookingController.listAdminBookings
);
adminRouter.get('/today', anyStaff, bookingController.listTodayBookings);
adminRouter.get('/:id', anyStaff, bookingController.getAdminBooking);
adminRouter.patch(
  '/:id/payment',
  managers,
  bookingPaymentGuard,
  validate(updateBookingPaymentSchema),
  bookingController.updateBookingPayment
);
adminRouter.patch(
  '/:id/status',
  anyStaff,
  cancelRefundGuard('booking'),
  validate(updateBookingStatusSchema),
  bookingController.updateBookingStatus
);
adminRouter.post('/:id/retry-refund', managers, retryRefundGuard('booking'), bookingController.retryBookingRefund);

export default router;
