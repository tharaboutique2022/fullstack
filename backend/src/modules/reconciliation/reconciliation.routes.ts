import { Router } from 'express';
import { managers } from '../../middleware/roles';
import { asyncHandler } from '../../utils/asyncHandler';
import { sendSuccess } from '../../utils/apiResponse';
import { prisma } from '../../config/prisma';
import { ISSUE_LABELS, runReconciliation, type IssueKind } from '../../services/reconciliation.service';

const router = Router();
router.use(managers);

/** GET /api/admin/reconciliation/issues?status=open|resolved|all&page=1&limit=50 */
router.get(
  '/issues',
  asyncHandler(async (req, res) => {
    const status = req.query.status === 'resolved' || req.query.status === 'all' ? req.query.status : 'open';
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit)) || 50));
    const where = status === 'all' ? {} : status === 'resolved' ? { resolvedAt: { not: null } } : { resolvedAt: null };
    const [rows, total] = await Promise.all([
      prisma.paymentIssue.findMany({ where, orderBy: { firstSeenAt: 'desc' }, skip: (page - 1) * limit, take: limit }),
      prisma.paymentIssue.count({ where }),
    ]);
    const items = rows.map((i) => ({
      id: i.id,
      kind: i.kind,
      label: ISSUE_LABELS[i.kind as IssueKind] ?? i.kind,
      entityType: i.entityType,
      entityId: i.entityId,
      razorpayPaymentId: i.razorpayPaymentId,
      amount: i.amount === null ? null : Number(i.amount.toString()),
      detail: i.detail,
      firstSeenAt: i.firstSeenAt.toISOString(),
      lastSeenAt: i.lastSeenAt.toISOString(),
      resolvedAt: i.resolvedAt?.toISOString() ?? null,
    }));
    sendSuccess(res, { items, total, page, limit });
  })
);

/** GET /api/admin/reconciliation/latest: the most recent run (or null). */
router.get(
  '/latest',
  asyncHandler(async (_req, res) => {
    const run = await prisma.reconciliationRun.findFirst({ orderBy: { startedAt: 'desc' } });
    sendSuccess(
      res,
      run && {
        id: run.id,
        trigger: run.trigger,
        startedAt: run.startedAt.toISOString(),
        finishedAt: run.finishedAt?.toISOString() ?? null,
        windowFrom: run.windowFrom.toISOString(),
        windowTo: run.windowTo.toISOString(),
        paymentsChecked: run.paymentsChecked,
        refundsChecked: run.refundsChecked,
        openIssues: run.openIssues,
        newIssues: run.newIssues,
        error: run.error,
      }
    );
  })
);

/** POST /api/admin/reconciliation/run: "Run now". Never sends the owner email. */
router.post(
  '/run',
  asyncHandler(async (_req, res) => {
    const outcome = await runReconciliation({ trigger: 'manual' });
    sendSuccess(res, outcome, 'Reconciliation finished');
  })
);

export default router;
