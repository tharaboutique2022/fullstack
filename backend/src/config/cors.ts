import type { CorsOptions } from 'cors';
import { AppError } from '../errors/AppError';
import { env } from './env';

const allowedOrigins = new Set(env.corsOrigins);

export const corsOptions: CorsOptions = {
  credentials: true,
  origin(origin, callback) {
    // No Origin header: native mobile app, curl, server-to-server (Razorpay webhook). Not a browser cross-origin call.
    if (!origin) {
      callback(null, true);
      return;
    }

    // Only the local dev server is open; staging, production and tests use the allowlist.
    if (env.nodeEnv === 'development' || allowedOrigins.has(origin)) {
      callback(null, true);
      return;
    }

    // Passed to the error handler, which answers with a 403 JSON envelope (not a 500 and not the origin echoed back).
    callback(AppError.forbidden('Origin not allowed'));
  },
};
