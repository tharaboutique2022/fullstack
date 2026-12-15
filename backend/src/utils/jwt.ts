import jwt, { type SignOptions } from 'jsonwebtoken';
import type { UserRole } from '@ecomm/shared';
import { env } from '../config/env';

export interface JwtPayload {
  userId: string;
  role: UserRole;
  /** Matches User.tokenVersion; bumping the column invalidates every access token issued before. */
  tokenVersion?: number;
}

interface JwtClaims {
  userId: string;
  role: UserRole;
  tv?: number;
}

export function signToken({ userId, role, tokenVersion = 0 }: JwtPayload): string {
  const payload: JwtClaims = { userId, role, tv: tokenVersion };
  const options: SignOptions = { expiresIn: env.jwtExpiresIn as SignOptions['expiresIn'] };
  return jwt.sign(payload, env.jwtSecret, options);
}

export function verifyToken(token: string): JwtPayload {
  const claims = jwt.verify(token, env.jwtSecret) as JwtClaims;
  // Tokens issued before versioning existed have no claim and count as version 0.
  return { userId: claims.userId, role: claims.role, tokenVersion: claims.tv ?? 0 };
}
