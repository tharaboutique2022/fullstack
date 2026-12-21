import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { sendSuccess } from '../../utils/apiResponse';
import { ownerOnly } from '../../middleware/roles';
import { listAudit } from './audit.service';

const router = Router();

/** GET /api/admin/audit-log?page&limit&entity&search (owner only, read only). */
router.get(
  '/',
  ownerOnly,
  asyncHandler(async (req, res) => {
    const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    sendSuccess(
      res,
      await listAudit({
        page: Math.max(1, Math.floor(Number(req.query.page)) || 1),
        limit: Math.min(100, Math.max(1, Math.floor(Number(req.query.limit)) || 25)),
        entity: text(req.query.entity),
        search: text(req.query.search),
      })
    );
  })
);

export default router;
