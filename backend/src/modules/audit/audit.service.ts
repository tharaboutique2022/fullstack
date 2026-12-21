import type { Prisma } from '@prisma/client';
import { scrubValue } from '@ecomm/shared';
import { prisma } from '../../config/prisma';
import { reportError } from '../../observability/sentry';

export const AUDIT_RETENTION_DAYS = 365;

export interface AuditEntry {
  actor: { id: string; name: string; role: string };
  action: string;
  entity: string;
  entityId?: string | null;
  summary?: Record<string, unknown>;
  moneyAction?: boolean;
  ip?: string | null;
}

const MAX_TEXT = 200;

/** Removes secrets and personal data, and keeps long content (product descriptions, pages) short. */
export function auditSafe(value: unknown): unknown {
  const trim = (v: unknown): unknown => {
    if (typeof v === 'string') return v.length > MAX_TEXT ? `${v.slice(0, MAX_TEXT)}…` : v;
    if (Array.isArray(v)) return v.slice(0, 20).map(trim);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trim(x)]));
    return v;
  };
  return trim(scrubValue(JSON.parse(JSON.stringify(value ?? null))));
}

export async function writeAudit(entry: AuditEntry): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        actorId: entry.actor.id,
        actorName: entry.actor.name,
        actorRole: entry.actor.role,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId ?? null,
        summary: auditSafe(entry.summary ?? {}) as Prisma.InputJsonValue,
        moneyAction: entry.moneyAction ?? false,
        ip: entry.ip ?? null,
      },
    });
  } catch (error) {
    // The change already happened: report the gap rather than telling the admin it failed.
    reportError(error, { area: 'audit' });
  }
}

export async function listAudit(query: { page: number; limit: number; entity?: string; search?: string }) {
  const where: Prisma.AuditLogWhereInput = {
    ...(query.entity ? { entity: query.entity } : {}),
    ...(query.search
      ? {
          OR: [
            { actorName: { contains: query.search, mode: 'insensitive' } },
            { action: { contains: query.search, mode: 'insensitive' } },
            { entityId: query.search },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.auditLog.count({ where }),
  ]);
  return {
    items: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
    pagination: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) || 1 },
  };
}

export async function pruneAuditLog(now: Date = new Date()): Promise<number> {
  const before = new Date(now.getTime() - AUDIT_RETENTION_DAYS * 86_400_000);
  const { count } = await prisma.auditLog.deleteMany({ where: { createdAt: { lt: before } } });
  return count;
}

export function startAuditPruneJob(): () => void {
  const tick = () => void pruneAuditLog().catch((error) => reportError(error, { area: 'audit' }));
  const timer = setInterval(tick, 86_400_000);
  timer.unref();
  tick();
  return () => clearInterval(timer);
}
