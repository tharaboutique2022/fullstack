import type { NextFunction, Request, Response } from 'express';
import type { UserRole } from '@ecomm/shared';
import { AppError } from '../errors/AppError';
import { prisma } from '../config/prisma';
import { verifyToken } from '../utils/jwt';

export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader?.startsWith('Bearer ')) {
      throw AppError.unauthorized();
    }

    const token = authHeader.split(' ')[1];
    const decoded = verifyToken(token);

    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        createdAt: true,
        tokenVersion: true,
        deactivatedAt: true,
      },
    });

    if (!user) {
      throw AppError.unauthorized('User not found');
    }

    if (user.deactivatedAt) {
      throw AppError.unauthorized('This account has been deactivated');
    }

    if (user.tokenVersion !== (decoded.tokenVersion ?? 0)) {
      throw AppError.unauthorized('Session expired. Please sign in again.');
    }

    const { tokenVersion: _tokenVersion, deactivatedAt: _deactivatedAt, ...safeUser } = user;
    req.user = safeUser;
    next();
  } catch (error) {
    if (error instanceof AppError) {
      next(error);
      return;
    }
    next(AppError.unauthorized('Invalid or expired token'));
  }
}

export function authorize(...roles: UserRole[]) {
  const guard = (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(AppError.unauthorized());
      return;
    }

    if (!roles.includes(req.user.role)) {
      next(AppError.forbidden());
      return;
    }

    next();
  };

  // Named and tagged so the route-list security tests (tests/security) can see which roles a route requires.
  Object.defineProperty(guard, 'name', { value: 'authorize' });
  return Object.assign(guard, { roles });
}
