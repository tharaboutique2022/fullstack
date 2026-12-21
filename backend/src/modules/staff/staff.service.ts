import { Prisma } from '@prisma/client';
import { staffPasswordProblem, type StaffRole } from '@ecomm/shared';
import { prisma } from '../../config/prisma';
import { AppError } from '../../errors/AppError';
import { hashPassword } from '../../utils/password';
import { revokeAllForUser } from '../auth/refreshToken.service';

const select = { id: true, name: true, email: true, role: true, deactivatedAt: true, createdAt: true } as const;

export async function listStaff(query: { page: number; limit: number; search?: string }) {
  const where: Prisma.UserWhereInput = {
    role: { not: 'user' },
    ...(query.search
      ? { OR: [{ name: { contains: query.search, mode: 'insensitive' } }, { email: { contains: query.search, mode: 'insensitive' } }] }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.user.findMany({ where, select, orderBy: { createdAt: 'asc' }, skip: (query.page - 1) * query.limit, take: query.limit }),
    prisma.user.count({ where }),
  ]);
  return { items: rows, pagination: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) || 1 } };
}

function assertStrong(password: string) {
  const problem = staffPasswordProblem(password);
  if (problem) throw AppError.badRequest(problem);
}

export async function createStaff(input: { name: string; email: string; password: string; role: StaffRole }) {
  assertStrong(input.password);
  const existing = await prisma.user.findUnique({ where: { email: input.email }, select: { id: true } });
  if (existing) throw AppError.conflict('That email already has an account');
  const passwordHash = await hashPassword(input.password);
  return prisma.user.create({ data: { name: input.name, email: input.email, role: input.role, passwordHash }, select });
}

async function findStaff(db: Prisma.TransactionClient, id: string) {
  const user = await db.user.findFirst({ where: { id, role: { not: 'user' }, deletedAt: null }, select });
  if (!user) throw AppError.notFound('Staff account not found');
  return user;
}

export async function updateStaff(id: string, input: { role?: StaffRole; active?: boolean; name?: string }) {
  const updated = await prisma.$transaction(async (tx) => {
    // Lock the owner rows so two requests cannot each remove "the other" owner.
    await tx.$queryRaw`SELECT id FROM users WHERE role = 'owner' FOR UPDATE`;
    const user = await findStaff(tx, id);
    const losesOwner =
      user.role === 'owner' && !user.deactivatedAt && ((input.role && input.role !== 'owner') || input.active === false);
    if (losesOwner) {
      const others = await tx.user.count({ where: { role: 'owner', deactivatedAt: null, deletedAt: null, id: { not: id } } });
      if (others === 0) throw AppError.badRequest('This is the last owner. Make someone else an owner first.');
    }
    const roleChanged = input.role !== undefined && input.role !== user.role;
    return tx.user.update({
      where: { id },
      data: {
        name: input.name,
        role: input.role,
        ...(input.active === undefined ? {} : { deactivatedAt: input.active ? null : (user.deactivatedAt ?? new Date()) }),
        // Any change of access signs the person out everywhere.
        ...(roleChanged || input.active === false ? { tokenVersion: { increment: 1 } } : {}),
      },
      select,
    });
  });
  if (input.active === false || input.role) await revokeAllForUser(id);
  return updated;
}

export async function resetStaffPassword(id: string, password: string) {
  assertStrong(password);
  await findStaff(prisma, id);
  const passwordHash = await hashPassword(password);
  await prisma.user.update({ where: { id }, data: { passwordHash, tokenVersion: { increment: 1 } } });
  await revokeAllForUser(id);
  return { id };
}
