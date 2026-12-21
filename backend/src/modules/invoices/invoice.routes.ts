import { Router } from 'express';
import { anyStaff } from '../../middleware/roles';
import { authenticate } from '../../middleware/auth';
import { userActionLimiter } from '../../middleware/rateLimit';
import * as controller from './invoice.controller';

/** Mounted at /api/invoices. */
const router = Router();
router.post('/:id/link', authenticate, userActionLimiter, controller.createDownloadLink);
// Public on purpose: the signed, 5 minute, single-invoice link is the credential (the phone's browser has no login).
router.get('/:id/download', controller.downloadWithLink);

/** Mounted at /api/admin/invoices behind authenticate + authorize('admin'). */
export const invoiceAdminRouter = Router();
invoiceAdminRouter.get('/:id/pdf', anyStaff, controller.adminInvoicePdf);

export default router;
