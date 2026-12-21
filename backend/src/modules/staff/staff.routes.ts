import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../utils/asyncHandler';
import { sendSuccess } from '../../utils/apiResponse';
import { validate } from '../../middleware/errorHandler';
import { ownerOnly } from '../../middleware/roles';
import { getValidatedBody } from '../../utils/validatedRequest';
import { getRouteParam } from '../../utils/routeParams';
import * as staff from './staff.service';

const role = z.enum(['owner', 'manager', 'staff']);
const createSchema = z.object({
  name: z.string().trim().min(2),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().max(128),
  role,
});
const updateSchema = z.object({ name: z.string().trim().min(2).optional(), role: role.optional(), active: z.boolean().optional() });
const passwordSchema = z.object({ password: z.string().max(128) });

const router = Router();
router.use(ownerOnly);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() || undefined : undefined;
    sendSuccess(
      res,
      await staff.listStaff({
        page: Math.max(1, Math.floor(Number(req.query.page)) || 1),
        limit: Math.min(100, Math.max(1, Math.floor(Number(req.query.limit)) || 20)),
        search,
      })
    );
  })
);
router.post(
  '/',
  validate(createSchema),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await staff.createStaff(getValidatedBody(req)), 'Staff account created', 201);
  })
);
router.patch(
  '/:id',
  validate(updateSchema),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await staff.updateStaff(getRouteParam(req.params.id), getValidatedBody(req)), 'Staff account updated');
  })
);
router.post(
  '/:id/reset-password',
  validate(passwordSchema),
  asyncHandler(async (req, res) => {
    const { password } = getValidatedBody<{ password: string }>(req);
    sendSuccess(res, await staff.resetStaffPassword(getRouteParam(req.params.id), password), 'Password changed');
  })
);

export default router;
