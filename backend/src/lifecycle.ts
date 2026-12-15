import type { Server } from 'http';
import { logger } from './utils/logger';

let shuttingDown = false;

/** True once a shutdown has begun. /ready reports 503 from then on so the load balancer stops routing here. */
export function isShuttingDown(): boolean {
  return shuttingDown;
}

/** Test helper. */
export function resetLifecycleForTests(): void {
  shuttingDown = false;
}

export const DEFAULT_DRAIN_TIMEOUT_MS = 30_000;

export interface ShutdownDeps {
  server: Server;
  /** Stop timers and background jobs (for example the unpaid-order expiry job). */
  stopJobs: () => void;
  /** Close database connections. Runs after the HTTP server has drained. */
  disconnect: () => Promise<void>;
  exit: (code: number) => void;
  drainTimeoutMs?: number;
}

/**
 * Graceful shutdown, run once:
 *  1. stop background jobs, 2. stop accepting connections and let in-flight requests finish
 *  (up to the drain timeout, then force-close what is left), 3. disconnect Prisma, 4. exit.
 */
export function createShutdown(deps: ShutdownDeps) {
  let promise: Promise<void> | null = null;

  return function shutdown(reason: string, exitCode = 0, drainTimeoutMs?: number): Promise<void> {
    if (promise) return promise;
    shuttingDown = true;
    const timeoutMs = drainTimeoutMs ?? deps.drainTimeoutMs ?? DEFAULT_DRAIN_TIMEOUT_MS;

    promise = (async () => {
      logger.info('Shutting down', { reason, drainTimeoutMs: timeoutMs });

      try {
        deps.stopJobs();
      } catch (error) {
        logger.error('Failed to stop background jobs', { message: error instanceof Error ? error.message : String(error) });
      }

      let code = exitCode;
      let timer: NodeJS.Timeout | undefined;
      const closed = new Promise<boolean>((resolve) => {
        deps.server.close(() => resolve(true));
        // Keep-alive sockets with no request in flight would otherwise hold close() open until they time out.
        deps.server.closeIdleConnections?.();
      });
      const timedOut = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs);
      });

      const drained = await Promise.race([closed, timedOut]);
      if (timer) clearTimeout(timer);
      if (!drained) {
        logger.warn('Drain timeout reached; closing remaining connections', { drainTimeoutMs: timeoutMs });
        deps.server.closeAllConnections?.();
        if (code === 0) code = 1;
      }

      try {
        await deps.disconnect();
      } catch (error) {
        logger.error('Failed to disconnect from the database', { message: error instanceof Error ? error.message : String(error) });
        if (code === 0) code = 1;
      }

      logger.info('Shutdown complete', { exitCode: code });
      deps.exit(code);
    })();

    return promise;
  };
}

function describeError(error: unknown): Record<string, unknown> {
  return error instanceof Error
    ? { name: error.name, message: error.message, stack: error.stack }
    : { value: String(error) };
}

/**
 * A rejected promise nobody handled, or an exception nobody caught, means the process is in an unknown state.
 * Log it, then exit (the platform restarts us) instead of carrying on half broken.
 */
export function registerProcessHandlers(
  shutdown: (reason: string, exitCode?: number, drainTimeoutMs?: number) => Promise<void>,
  target: Pick<NodeJS.Process, 'on'> = process
): void {
  target.on('SIGINT', () => void shutdown('SIGINT', 0));
  target.on('SIGTERM', () => void shutdown('SIGTERM', 0));
  target.on('unhandledRejection', (reason) => {
    logger.error('Unhandled promise rejection', describeError(reason));
    void shutdown('unhandledRejection', 1, 10_000);
  });
  target.on('uncaughtException', (error) => {
    logger.error('Uncaught exception', describeError(error));
    void shutdown('uncaughtException', 1, 5_000);
  });
}
