import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'crypto';
import { Prisma, type User } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { env } from '../../config/env';
import { AppError } from '../../errors/AppError';
import { hashPassword } from '../../utils/password';
import { getSms } from '../../services/sms';
import { issueSession } from './refreshToken.service';
import { sanitizeUser } from './auth.service';

export const OTP_LENGTH = 6;
export const OTP_TTL_MS = 5 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_SECONDS = 30;
export const OTP_MAX_PER_DAY = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

const REQUEST_MESSAGE = 'If this number can receive SMS, a code has been sent.';

function hashCode(phone: string, code: string): Buffer {
  return createHmac('sha256', env.jwtSecret).update(`phone-otp:${phone}:${code}`).digest();
}

function codeMatches(phone: string, code: string, storedHash: string): boolean {
  const expected = Buffer.from(storedHash, 'hex');
  const actual = hashCode(phone, code);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function tooMany(message: string): AppError {
  return new AppError(message, 429, 'TOO_MANY_REQUESTS');
}

/**
 * Sends a code. The answer never depends on whether the number belongs to an account.
 * `userId` is set only when a signed-in user is linking the number.
 */
export async function requestOtp(phone: string, userId?: string) {
  if (env.sms.provider === 'widget') {
    throw AppError.badRequest('This server does not send codes itself. Update the app and verify with the OTP widget.');
  }
  const now = Date.now();
  const recent = await prisma.phoneOtp.findMany({
    where: { phone, createdAt: { gt: new Date(now - DAY_MS) } },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  if (recent.length >= OTP_MAX_PER_DAY) {
    throw tooMany('Too many codes requested for this number today. Try again tomorrow.');
  }
  if (recent[0]) {
    const wait = OTP_RESEND_SECONDS * 1000 - (now - recent[0].createdAt.getTime());
    if (wait > 0) throw tooMany(`Please wait ${Math.ceil(wait / 1000)} seconds before requesting another code.`);
  }

  const code = String(randomInt(10 ** (OTP_LENGTH - 1), 10 ** OTP_LENGTH));
  // Housekeeping, then invalidate older codes so only the newest one works.
  await prisma.phoneOtp.deleteMany({ where: { phone, createdAt: { lt: new Date(now - DAY_MS) } } });
  await prisma.phoneOtp.updateMany({ where: { phone, consumedAt: null }, data: { consumedAt: new Date(now) } });
  await prisma.phoneOtp.create({
    data: { phone, userId: userId ?? null, codeHash: hashCode(phone, code).toString('hex'), expiresAt: new Date(now + OTP_TTL_MS) },
  });

  try {
    await getSms().sendOtp(phone, code);
  } catch {
    throw AppError.badRequest('We could not send the SMS right now. Please try again shortly.');
  }

  return {
    message: REQUEST_MESSAGE,
    resendAfterSeconds: OTP_RESEND_SECONDS,
    // Development console provider only; never in production.
    ...(env.sms.provider === 'console' && !env.isProduction ? { devOtp: code } : {}),
  };
}

const INVALID = 'Invalid or expired code';

/**
 * Checks a code. Each check spends one try (atomically); the code is locked after OTP_MAX_ATTEMPTS.
 * Returns the OTP row when correct (not yet consumed); `refund` gives the try back (used when the caller still needs more input).
 */
async function checkCode(phone: string, code: string, userId?: string) {
  const otp = await prisma.phoneOtp.findFirst({
    where: { phone, consumedAt: null, expiresAt: { gt: new Date() }, userId: userId ?? null },
    orderBy: { createdAt: 'desc' },
  });
  if (!otp) throw AppError.badRequest(INVALID);

  const claimed = await prisma.phoneOtp.updateMany({
    where: { id: otp.id, consumedAt: null, attempts: { lt: OTP_MAX_ATTEMPTS } },
    data: { attempts: { increment: 1 } },
  });
  if (claimed.count !== 1) throw AppError.badRequest('Too many wrong codes. Request a new code.');

  if (!codeMatches(phone, code, otp.codeHash)) {
    if (otp.attempts + 1 >= OTP_MAX_ATTEMPTS) {
      await prisma.phoneOtp.update({ where: { id: otp.id }, data: { consumedAt: new Date() } });
      throw AppError.badRequest('Too many wrong codes. Request a new code.');
    }
    throw AppError.badRequest(INVALID);
  }
  return {
    otp,
    refund: () => prisma.phoneOtp.update({ where: { id: otp.id }, data: { attempts: { decrement: 1 } } }),
  };
}

async function consume(tx: Prisma.TransactionClient, id: string) {
  const done = await tx.phoneOtp.updateMany({ where: { id, consumedAt: null }, data: { consumedAt: new Date() } });
  if (done.count !== 1) throw AppError.badRequest(INVALID);
}

async function session(user: User) {
  return { status: 'ok' as const, user: sanitizeUser(user), ...(await issueSession(user)) };
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/** Single-use proof that the caller holds a phone number (our own code, or an MSG91 widget token). */
export interface PhoneProof {
  /** Spends the proof inside the transaction that acts on it; throws if it was already spent. */
  consume: (tx: Prisma.TransactionClient) => Promise<void>;
  /** Called when the caller must send more input or fix a clash: the proof has to stay usable. */
  keep: () => Promise<unknown>;
}

/** Account rules for phone sign-in, whichever way the number was proved. */
export async function loginWithProvenPhone(phone: string, profile: { name?: string; email?: string }, proof: PhoneProof) {
  // Only a verified number opens an account. A number someone merely typed in proves nothing about them: signing in
  // by it would put this caller inside an account whose email and password another person may control.
  const verified = await prisma.user.findFirst({ where: { phone, phoneVerifiedAt: { not: null } } });

  if (!verified && (!profile.name || !profile.email)) {
    await proof.keep();
    return { status: 'profile_required' as const };
  }

  try {
    const user = await prisma.$transaction(async (tx) => {
      await proof.consume(tx);
      if (verified) return verified;
      const email = profile.email!.trim().toLowerCase();
      if (await tx.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true } })) {
        throw AppError.conflict('Email already registered. Sign in with it (use Forgot password if needed) and add your phone from your profile.');
      }
      const created = await tx.user.create({
        data: {
          name: profile.name!.trim(),
          email,
          phone,
          phoneVerifiedAt: new Date(),
          // Random, never shown: phone accounts can set a password later through "forgot password".
          passwordHash: await hashPassword(randomBytes(32).toString('hex')),
          role: 'user',
        },
      });
      await tx.cart.create({ data: { userId: created.id } });
      return created;
    });
    return session(user);
  } catch (error) {
    // The proof was right; a clash with another account must not use it up.
    const failure = isUniqueViolation(error)
      ? AppError.conflict('This phone number is already linked to another account')
      : error;
    if (failure instanceof AppError && failure.statusCode === 409) await proof.keep();
    throw failure;
  }
}

/** Puts a proven number on the signed-in user's account. Never merges accounts. */
export async function linkProvenPhone(userId: string, phone: string, proof: PhoneProof) {
  try {
    const user = await prisma.$transaction(async (tx) => {
      await proof.consume(tx);
      return tx.user.update({ where: { id: userId }, data: { phone, phoneVerifiedAt: new Date() } });
    });
    return sanitizeUser(user);
  } catch (error) {
    if (isUniqueViolation(error)) throw AppError.conflict('This phone number is already linked to another account');
    throw error;
  }
}

export async function verifyOtpLogin(input: { phone: string; code: string; name?: string; email?: string }) {
  const checked = await checkCode(input.phone, input.code);
  return loginWithProvenPhone(input.phone, input, { consume: (tx) => consume(tx, checked.otp.id), keep: checked.refund });
}

/** Signed-in user adds and verifies a phone number. */
export async function verifyOtpLink(userId: string, input: { phone: string; code: string }) {
  const checked = await checkCode(input.phone, input.code, userId);
  return linkProvenPhone(userId, input.phone, { consume: (tx) => consume(tx, checked.otp.id), keep: checked.refund });
}

/** Checks a code the signed-in user asked for on their own verified number (used to confirm account deletion). */
export async function verifyOtpForUser(userId: string, phone: string, code: string): Promise<void> {
  const checked = await checkCode(phone, code, userId);
  await prisma.$transaction((tx) => consume(tx, checked.otp.id));
}
