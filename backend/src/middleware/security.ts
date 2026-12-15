import type { NextFunction, Request, RequestHandler, Response } from 'express';
import helmet from 'helmet';
import { env } from '../config/env';

/**
 * This is a JSON API, so it never needs to load scripts, frames, images or fonts.
 * Anything that is not explicitly needed is blocked. (The payment result page sets its own,
 * slightly wider policy: see payment.controller.ts.)
 */
export const API_CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export const PERMISSIONS_POLICY =
  'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()';

export const securityHeaders: RequestHandler[] = [
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    // Send HSTS only where the API is really served over https.
    strictTransportSecurity: env.isProduction ? { maxAge: 15552000, includeSubDomains: true } : false,
    referrerPolicy: { policy: 'no-referrer' },
    // The admin SPA lives on another origin and reads our JSON via CORS; CORP only affects no-cors embeds.
    crossOriginResourcePolicy: { policy: 'same-site' },
  }),
  (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
    next();
  },
];
