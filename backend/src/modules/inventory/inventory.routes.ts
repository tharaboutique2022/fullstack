import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../utils/asyncHandler';
import { sendSuccess } from '../../utils/apiResponse';
import { validate, validateQuery } from '../../middleware/errorHandler';
import { anyStaff } from '../../middleware/roles';
import { getValidatedBody, getValidatedQuery } from '../../utils/validatedRequest';
import { getRouteParam } from '../../utils/routeParams';
import { adjustStock, listInventory, stockHistory, type StockFilter } from './inventory.service';

const page = z.coerce.number().int().min(1).default(1);
const limit = z.coerce.number().int().min(1).max(100).default(20);
const listSchema = z.object({
  filter: z.enum(['all', 'low', 'out']).default('all'),
  search: z.string().trim().max(100).optional(),
  page,
  limit,
});
const historySchema = z.object({ variantId: z.string().uuid().optional(), page, limit });
const adjustSchema = z.object({
  productId: z.string().uuid(),
  variantId: z.string().uuid().nullish(),
  change: z.number().int().min(-100000).max(100000).refine((v) => v !== 0, 'Enter a change'),
  reason: z.enum(['received', 'damaged', 'correction', 'other']),
  note: z.string().trim().max(200).optional(),
});

const router = Router();
router.use(anyStaff);

router.get(
  '/',
  validateQuery(listSchema),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await listInventory(getValidatedQuery<{ filter: StockFilter; search?: string; page: number; limit: number }>(req)));
  })
);
router.post(
  '/adjust',
  validate(adjustSchema),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await adjustStock({ ...getValidatedBody<z.infer<typeof adjustSchema>>(req), actorId: req.user!.id }), 'Stock updated');
  })
);
router.get(
  '/:productId/history',
  validateQuery(historySchema),
  asyncHandler(async (req, res) => {
    const query = getValidatedQuery<z.infer<typeof historySchema>>(req);
    sendSuccess(res, await stockHistory(getRouteParam(req.params.productId), query));
  })
);

export default router;
