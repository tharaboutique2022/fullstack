import { randomUUID } from 'crypto';
import type { NextFunction, Request, Response } from 'express';

/** Callers may pass their own id (for tracing); anything else is replaced so it cannot forge or inject log lines. */
const SAFE_ID = /^[A-Za-z0-9_-]{8,64}$/;

export function requestId(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.get('x-request-id');
  const id = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
  req.requestId = id;
  res.locals.requestId = id;
  res.setHeader('X-Request-Id', id);
  next();
}
