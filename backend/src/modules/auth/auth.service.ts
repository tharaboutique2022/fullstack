import type { User } from '@prisma/client';
import { isStaffRole, staffPasswordProblem } from '@ecomm/shared';
import { AppError } from '../../errors/AppError';
import { prisma } from '../../config/prisma';
import { hashPassword, comparePassword } from '../../utils/password';
import { issueSession, revokeAllForUser, revokeRefreshToken, rotateRefreshToken } from './refreshToken.service';
import type {
  ForgotPasswordInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
} from './auth.validation';

export function sanitizeUser(user: User) {
  const {
    passwordHash: _passwordHash,
    resetOtpHash: _resetOtpHash,
    resetOtpExpiresAt: _resetOtpExpiresAt,
    resetOtpAttempts: _resetOtpAttempts,
    tokenVersion: _tokenVersion,
    ...safeUser
  } = user;
  return safeUser;
}

import { sendPasswordResetEmail } from '../../services/email.service';

const MAX_OTP_ATTEMPTS = 5;

/** Staff accounts keep strong passwords however they are changed. */
function assertPasswordFor(role: User['role'], password: string) {
  const problem = isStaffRole(role) ? staffPasswordProblem(password) : null;
  if (problem) throw AppError.badRequest(problem);
}

function generateOtp(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

export async function registerUser(data: RegisterInput) {
  const existingUser = await prisma.user.findUnique({
    where: { email: data.email },
  });

  if (existingUser) {
    throw AppError.conflict('Email already registered');
  }

  const passwordHash = await hashPassword(data.password);

  const user = await prisma.user.create({
    data: {
      name: data.name,
      email: data.email,
      phone: data.phone,
      passwordHash,
      role: 'user',
    },
  });

  await prisma.cart.create({
    data: { userId: user.id },
  });

  const session = await issueSession(user);

  return {
    user: sanitizeUser(user),
    ...session,
  };
}

export async function loginUser(data: LoginInput) {
  const user = await prisma.user.findUnique({
    where: { email: data.email },
  });

  if (!user) {
    throw AppError.unauthorized('Invalid email or password');
  }

  const isValidPassword = await comparePassword(data.password, user.passwordHash);

  if (!isValidPassword) {
    throw AppError.unauthorized('Invalid email or password');
  }

  const session = await issueSession(user);

  return {
    user: sanitizeUser(user),
    ...session,
  };
}

export async function refreshSession(refreshToken: string) {
  const { user, token, refreshToken: nextRefreshToken } = await rotateRefreshToken(refreshToken);
  return { user: sanitizeUser(user), token, refreshToken: nextRefreshToken };
}

export async function logoutSession(refreshToken: string) {
  await revokeRefreshToken(refreshToken);
}

export async function getCurrentUser(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
  });

  if (!user) {
    throw AppError.notFound('User not found');
  }

  return sanitizeUser(user);
}

export async function updateProfile(userId: string, data: { name?: string; phone?: string | null }) {
  // A different number is unverified until it is confirmed with a code.
  const current = data.phone !== undefined ? await prisma.user.findUnique({ where: { id: userId }, select: { phone: true } }) : null;
  const phoneChanged = data.phone !== undefined && current?.phone !== data.phone;
  const user = await prisma.user.update({
    where: { id: userId },
    data: {
      name: data.name,
      phone: data.phone,
      ...(phoneChanged ? { phoneVerifiedAt: null } : {}),
    },
  });

  return sanitizeUser(user);
}

export async function requestPasswordReset(data: ForgotPasswordInput) {
  const user = await prisma.user.findUnique({ where: { email: data.email } });

  if (!user) {
    return { message: 'If an account exists for this email, a reset code has been sent.' };
  }

  const otp = generateOtp();
  const resetOtpHash = await hashPassword(otp);
  const resetOtpExpiresAt = new Date(Date.now() + 15 * 60 * 1000);

  await prisma.user.update({
    where: { id: user.id },
    data: { resetOtpHash, resetOtpExpiresAt, resetOtpAttempts: 0 },
  });

  const emailResult = await sendPasswordResetEmail(user.email, otp);

  return {
    message: 'If an account exists for this email, a reset code has been sent.',
    ...(!emailResult.sent && process.env.NODE_ENV !== 'production' ? { devOtp: otp } : {}),
  };
}

export async function resetPasswordWithOtp(data: ResetPasswordInput) {
  const user = await prisma.user.findUnique({ where: { email: data.email } });

  if (!user?.resetOtpHash || !user.resetOtpExpiresAt) {
    throw AppError.badRequest('Invalid or expired reset code');
  }

  if (user.resetOtpExpiresAt.getTime() < Date.now()) {
    throw AppError.badRequest('Reset code has expired. Request a new one.');
  }

  const otpValid = await comparePassword(data.otp, user.resetOtpHash);
  if (!otpValid) {
    // Count the miss atomically; after MAX_OTP_ATTEMPTS the code is destroyed and a new one must be requested.
    const { resetOtpAttempts } = await prisma.user.update({
      where: { id: user.id },
      data: { resetOtpAttempts: { increment: 1 } },
      select: { resetOtpAttempts: true },
    });
    if (resetOtpAttempts >= MAX_OTP_ATTEMPTS) {
      await prisma.user.update({
        where: { id: user.id },
        data: { resetOtpHash: null, resetOtpExpiresAt: null, resetOtpAttempts: 0 },
      });
      throw AppError.badRequest('Too many wrong codes. Request a new reset code.');
    }
    throw AppError.badRequest('Invalid reset code');
  }

  assertPasswordFor(user.role, data.password);
  const passwordHash = await hashPassword(data.password);

  const updated = await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash,
      // The code was sent to this address, so using it proves the person owns it.
      emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
      // On the first proof, whoever set the account up may not be this person: their number must stop opening it.
      ...(user.emailVerifiedAt ? {} : { phoneVerifiedAt: null }),
      resetOtpHash: null,
      resetOtpExpiresAt: null,
      resetOtpAttempts: 0,
      tokenVersion: { increment: 1 },
    },
  });
  await revokeAllForUser(updated.id);

  return sanitizeUser(updated);
}

export async function changePassword(
  userId: string,
  data: { currentPassword: string; newPassword: string }
) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw AppError.notFound('User not found');
  }

  const valid = await comparePassword(data.currentPassword, user.passwordHash);
  if (!valid) {
    throw AppError.unauthorized('Current password is incorrect');
  }

  assertPasswordFor(user.role, data.newPassword);
  const passwordHash = await hashPassword(data.newPassword);
  const updated = await prisma.user.update({
    where: { id: userId },
    data: { passwordHash, tokenVersion: { increment: 1 } },
  });
  // Every other device is signed out; this one continues with a fresh session.
  await revokeAllForUser(updated.id);
  const session = await issueSession(updated);

  return { user: sanitizeUser(updated), ...session };
}
