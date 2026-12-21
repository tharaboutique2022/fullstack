import { Router } from 'express';
import { managers, returnRefundGuard } from '../../middleware/roles';
import { authenticate } from '../../middleware/auth';
import { userActionLimiter } from '../../middleware/rateLimit';
import { validate, validateQuery } from '../../middleware/errorHandler';
import * as returnController from './returns.controller';
import {
  approveReturnSchema,
  closeReturnSchema,
  createReturnSchema,
  listReturnsQuerySchema,
  receiveReturnSchema,
  refundReturnSchema,
  rejectReturnSchema,
} from './returns.validation';

const router = Router();

router.use(authenticate);
router.get('/', returnController.listMyReturns);
router.get('/eligibility/:orderId', returnController.getEligibility);
router.get('/:id', returnController.getMyReturn);
router.post('/', userActionLimiter, validate(createReturnSchema), returnController.createReturn);

export const adminRouter = Router();
adminRouter.use(managers);

adminRouter.get('/', validateQuery(listReturnsQuerySchema), returnController.listAdminReturns);
adminRouter.get('/:id', returnController.getAdminReturn);
adminRouter.post('/:id/approve', validate(approveReturnSchema), returnController.approveReturn);
adminRouter.post('/:id/reject', validate(rejectReturnSchema), returnController.rejectReturn);
adminRouter.post('/:id/receive', validate(receiveReturnSchema), returnController.receiveReturn);
adminRouter.post('/:id/refund', returnRefundGuard, validate(refundReturnSchema), returnController.refundReturn);
adminRouter.post('/:id/close', validate(closeReturnSchema), returnController.closeReturn);

export default router;
