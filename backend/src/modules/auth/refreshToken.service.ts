import { createHash, randomBytes, randomUUID } from 'crypto';
import type { User } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { AppError } from '../../errors/AppError';
import { logger } from '../../utils/logger';
import { signToken } from '../../utils/jwt';

/** Refresh-token lifetime by role: admins re-authenticate weekly, customers monthly. */
export const REFRESH_TTL_DAYS = { admin: 7, user: 30 } as const; // admin = any staff role
const DAY_MS = 24 * 60 * 60 * 1000;

export function hashRefreshToken(raw: string): string {
  // The token is 384 random bits, so a fast hash is enough (no password-style stretching needed).
  return createHash('sha256').update(raw).digest('hex');
}

function newRawToken(): string {
  return randomBytes(48).toString('base64url');
}

export interface IssuedSession {
  token: string;
  refreshToken: string;
}

async function createRefreshToken(user: Pick<User, 'id' | 'role'>, familyId: string): Promise<string> {
  const raw = newRawToken();
  const ttlDays = user.role !== 'user' ? REFRESH_TTL_DAYS.admin : REFRESH_TTL_DAYS.user;
  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      familyId,
      tokenHash: hashRefreshToken(raw),
      expiresAt: new Date(Date.now() + ttlDays * DAY_MS),
    },
  });
  return raw;
}

/** New login: a new token family plus a fresh access token. */
export async function issueSession(
  user: Pick<User, 'id' | 'role' | 'tokenVersion'> & { deactivatedAt?: Date | null }
): Promise<IssuedSession> {
  // Every sign-in path (password, phone code) ends here.
  if (user.deactivatedAt) throw AppError.unauthorized('This account has been deactivated');
  // Housekeeping: drop this user's long-dead tokens so the table does not grow forever.
  await prisma.refreshToken.deleteMany({
    where: { userId: user.id, expiresAt: { lt: new Date(Date.now() - DAY_MS) } },
  });
  const refreshToken = await createRefreshToken(user, randomUUID());
  return { token: signToken({ userId: user.id, role: user.role, tokenVersion: user.tokenVersion }), refreshToken };
}

/**
 * Exchange a refresh token for a new pair. Every token is single use:
 * presenting one that was already used (or revoked) means it was copied, so the whole family is revoked.
 */
export async function rotateRefreshToken(raw: string): Promise<IssuedSession & { user: User }> {
  const row = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashRefreshToken(raw) },
    include: { user: true },
  });
  if (!row) throw AppError.unauthorized('Invalid refresh token');

  if (row.usedAt || row.revokedAt) {
    await revokeFamily(row.familyId);
    logger.warn('Refresh token reuse detected; token family revoked', { userId: row.userId, familyId: row.familyId });
    throw AppError.unauthorized('Invalid refresh token');
  }
  if (row.expiresAt.getTime() <= Date.now()) throw AppError.unauthorized('Refresh token expired');

  // Atomic claim: only one concurrent request can flip usedAt from null.
  const claimed = await prisma.refreshToken.updateMany({
    where: { id: row.id, usedAt: null, revokedAt: null },
    data: { usedAt: new Date() },
  });
  if (claimed.count !== 1) {
    await revokeFamily(row.familyId);
    logger.warn('Concurrent refresh token reuse; token family revoked', { userId: row.userId, familyId: row.familyId });
    throw AppError.unauthorized('Invalid refresh token');
  }

  const refreshToken = await createRefreshToken(row.user, row.familyId);
  return {
    user: row.user,
    token: signToken({ userId: row.user.id, role: row.user.role, tokenVersion: row.user.tokenVersion }),
    refreshToken,
  };
}

export async function revokeFamily(familyId: string): Promise<void> {
  await prisma.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } });
}

/** Logout: revoke the session the token belongs to. Unknown tokens are ignored (logout never fails). */
export async function revokeRefreshToken(raw: string): Promise<void> {
  const row = await prisma.refreshToken.findUnique({ where: { tokenHash: hashRefreshToken(raw) } });
  if (row) await revokeFamily(row.familyId);
}

/** Password change/reset: kill every session of the user. */
export async function revokeAllForUser(userId: string): Promise<void> {
  await prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
}
