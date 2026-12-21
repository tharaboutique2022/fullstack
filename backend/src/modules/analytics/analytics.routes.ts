import { Router } from 'express';
import { z } from 'zod';
import { addDaysToDateOnly, todayDateOnly } from '@ecomm/shared';
import { AppError } from '../../errors/AppError';
import { asyncHandler } from '../../utils/asyncHandler';
import { sendSuccess } from '../../utils/apiResponse';
import { validateQuery } from '../../middleware/errorHandler';
import { getValidatedQuery } from '../../utils/validatedRequest';
import { managers } from '../../middleware/roles';
import { dayCount, getAnalytics, type Grouping } from './analytics.service';

const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD')
  .refine((v) => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v), 'not a real date');

const querySchema = z.object({
  from: date.optional(),
  to: date.optional(),
  group: z.enum(['day', 'week', 'month']).default('day'),
});

const MAX_DAYS = 731;

const router = Router();

/** GET /api/admin/analytics?from&to&group (India-time calendar days; default the last 30 days). */
router.get(
  '/',
  managers,
  validateQuery(querySchema),
  asyncHandler(async (req, res) => {
    const query = getValidatedQuery<{ from?: string; to?: string; group: Grouping }>(req);
    const to = query.to ?? todayDateOnly();
    const from = query.from ?? addDaysToDateOnly(to, -29);
    const days = dayCount({ from, to });
    if (days < 1 || days > MAX_DAYS) {
      throw AppError.badRequest(`Pick a range of 1 to ${MAX_DAYS} days`);
    }
    sendSuccess(res, await getAnalytics({ from, to }, query.group));
  })
);

export default router;
