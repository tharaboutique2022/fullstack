import { Router } from 'express';
import { z } from 'zod';
import { BROADCAST_SEGMENTS, type BroadcastSegment } from '@ecomm/shared';
import { asyncHandler } from '../../utils/asyncHandler';
import { sendSuccess } from '../../utils/apiResponse';
import { validate, validateQuery } from '../../middleware/errorHandler';
import { managers } from '../../middleware/roles';
import { getValidatedBody, getValidatedQuery } from '../../utils/validatedRequest';
import { logger } from '../../utils/logger';
import * as service from './broadcast.service';

const message = {
  title: z.string().trim().min(1).max(65),
  body: z.string().trim().min(1).max(178),
};
const segment = z.enum(BROADCAST_SEGMENTS);
const sendSchema = z.object({ ...message, segment, alsoInApp: z.boolean().default(false) });
const testSchema = z.object(message);
const previewSchema = z.object({ segment });
const listSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

const router = Router();
router.use(managers);

router.get(
  '/',
  validateQuery(listSchema),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await service.listBroadcasts(getValidatedQuery<{ page: number; limit: number }>(req)));
  })
);
router.post(
  '/preview',
  validate(previewSchema),
  asyncHandler(async (req, res) => {
    const { segment: chosen } = getValidatedBody<{ segment: BroadcastSegment }>(req);
    sendSuccess(res, { recipients: await service.countRecipients(chosen) });
  })
);
router.post(
  '/test',
  validate(testSchema),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await service.sendTest(req.user!.id, getValidatedBody(req)), 'Test sent to your own devices');
  })
);
router.post(
  '/',
  validate(sendSchema),
  asyncHandler(async (req, res) => {
    const broadcast = await service.createBroadcast(req.user!.id, getValidatedBody(req));
    // Sending continues after the answer; the history page shows the counts as they grow.
    void service.runBroadcast(broadcast.id).catch((error) => logger.error('Broadcast failed', { message: String(error) }));
    sendSuccess(res, { id: broadcast.id, status: broadcast.status }, 'Broadcast started', 202);
  })
);

export default router;
