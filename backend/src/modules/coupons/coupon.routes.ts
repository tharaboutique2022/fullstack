import { Router } from 'express';
import { managers } from '../../middleware/roles';
import { authenticate, authorize } from '../../middleware/auth';
import { validate, validateQuery } from '../../middleware/errorHandler';
import * as couponController from './coupon.controller';
import {
  createCouponSchema,
  listCouponsQuerySchema,
  updateCouponSchema,
  validateCouponSchema,
} from './coupon.validation';

const router = Router();

router.post('/validate', authenticate, validate(validateCouponSchema), couponController.validateCoupon);

const adminRouter = Router();
adminRouter.use(managers);
adminRouter.get('/', validateQuery(listCouponsQuerySchema), couponController.listCoupons);
adminRouter.post('/', validate(createCouponSchema), couponController.createCoupon);
adminRouter.patch('/:id', validate(updateCouponSchema), couponController.updateCoupon);

export { router as couponRouter, adminRouter as couponAdminRouter };
