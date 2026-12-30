import type { NextFunction, Request, Response } from 'express';
import type { ApiErrorResponse, ApiSuccessResponse } from '@ecomm/shared';
import { logger } from '../utils/logger';

// Every auth route carries passwords, reset codes or refresh tokens: never log their bodies.
const SENSITIVE_PATHS = ['/api/auth', '/api/users/me/delete']; // the second carries a password, SMS code or widget token

type ApiPayload = ApiSuccessResponse | ApiErrorResponse;

/** Path without the query string (queries can carry ids and tokens). */
const pathOf = (req: Request): string => req.originalUrl.split('?')[0];

function shouldLogBody(path: string): boolean {
  return !SENSITIVE_PATHS.some((item) => path.startsWith(item));
}

function summarizeBody(body: unknown): unknown {
  if (!body || typeof body !== 'object') {
    return body;
  }

  const record = { ...(body as Record<string, unknown>) };
  for (const key of ['password', 'passwordHash', 'token', 'refreshToken', 'accessToken', 'otp', 'currentPassword', 'newPassword']) {
    if (key in record) {
      record[key] = '[redacted]';
    }
  }

  return record;
}

function captureResponsePayload(res: Response): void {
  const originalJson = res.json.bind(res);

  res.json = function jsonWithCapture(body: ApiPayload) {
    res.locals.responsePayload = body;
    return originalJson(body);
  };
}

function getErrorDetails(payload: ApiPayload | undefined) {
  if (!payload || payload.success !== false || !payload.error) {
    return undefined;
  }

  return {
    code: payload.error.code,
    message: payload.error.message,
    details: payload.error.details,
  };
}

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  // Assigned by the requestId middleware, which runs first.
  const requestId = req.requestId;
  const startedAt = Date.now();

  captureResponsePayload(res);

  logger.http(`→ ${req.method} ${pathOf(req)}`, {
    requestId,
    ip: req.ip,
    userAgent: req.get('user-agent') ?? undefined,
    body: shouldLogBody(req.originalUrl) ? summarizeBody(req.body) : '[redacted]',
  });

  res.on('finish', () => {
    const durationMs = Date.now() - startedAt;
    const errorDetails = getErrorDetails(res.locals.responsePayload);
    const status = res.statusCode;
    // Route pattern (/api/orders/:id), not the raw URL, so logs group by endpoint and carry no ids or query strings.
    const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : undefined;
    const baseMeta = {
      requestId,
      method: req.method,
      route,
      status,
      durationMs,
      userId: req.user?.id,
      role: req.user?.role,
    };

    if (status >= 500) {
      logger.error(`✗ ${req.method} ${pathOf(req)}`, {
        ...baseMeta,
        ...errorDetails,
      });
      return;
    }

    if (status >= 400) {
      logger.warn(`✗ ${req.method} ${pathOf(req)}`, {
        ...baseMeta,
        ...errorDetails,
      });
      return;
    }

    logger.http(`← ${req.method} ${pathOf(req)}`, baseMeta);
  });

  next();
}
