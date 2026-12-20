import { Router } from 'express';
import { authenticate } from '../../middleware/auth';
import { validate } from '../../middleware/errorHandler';
import { userActionLimiter } from '../../middleware/rateLimit';
import * as controller from './account.controller';
import { deleteAccountSchema } from './account.validation';

/** Customer account routes, mounted at /api/users. */
const router = Router();
router.get('/me/deletion-status', authenticate, controller.deletionStatus);
router.post('/me/deletion-code', authenticate, userActionLimiter, controller.requestDeletionCode);
router.post('/me/delete', authenticate, userActionLimiter, validate(deleteAccountSchema), controller.deleteMyAccount);

export default router;
