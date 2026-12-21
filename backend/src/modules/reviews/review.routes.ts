import { Router } from 'express';
import { managers } from '../../middleware/roles';
import { authenticate } from '../../middleware/auth';
import { userActionLimiter } from '../../middleware/rateLimit';
import { validate, validateQuery } from '../../middleware/errorHandler';
import * as reviewController from './review.controller';
import {
  createProductReviewSchema,
  createServiceReviewSchema,
  listAdminReviewsQuerySchema,
  reportReviewSchema,
  updateReviewSchema,
} from './review.validation';

const router = Router();

router.get('/products/:productId', reviewController.listProductReviews);
router.get('/providers/:providerId', reviewController.listProviderReviews);

router.use(authenticate);
router.get('/mine', reviewController.listMyReviews);
router.post('/products', validate(createProductReviewSchema), reviewController.createProductReview);
router.post('/services', validate(createServiceReviewSchema), reviewController.createServiceReview);
router.patch('/:id', validate(updateReviewSchema), reviewController.updateReview);
router.delete('/:id', reviewController.deleteReview);
router.post('/:id/report', userActionLimiter, validate(reportReviewSchema), reviewController.reportReview);

export const adminRouter = Router();
adminRouter.use(managers);
adminRouter.get('/', validateQuery(listAdminReviewsQuerySchema), reviewController.listAdminReviews);
adminRouter.post('/:id/hide', reviewController.hideReview);
adminRouter.post('/:id/restore', reviewController.restoreReview);

export default router;
