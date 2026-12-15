import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';
import http, { type Server } from 'http';
import type { AddressInfo } from 'net';

vi.mock('razorpay', () => ({
  default: class {
    payments = { refund: vi.fn(), fetch: vi.fn(), capture: vi.fn() };
    orders = { create: vi.fn(), fetchPayments: vi.fn() };
  },
}));

import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { createShutdown, isShuttingDown, registerProcessHandlers, resetLifecycleForTests } from '../src/lifecycle';

beforeEach(() => resetLifecycleForTests());
afterEach(() => vi.restoreAllMocks());

describe('/health and /ready', () => {
  it('/health is liveness: 200 without touching the database', async () => {
    const spy = vi.spyOn(prisma, '$queryRaw');
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(spy).not.toHaveBeenCalled();
  });

  it('/ready is 200 when the database answers SELECT 1', async () => {
    const res = await request(app).get('/ready');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ status: 'ready', database: 'up' });
  });

  it('/ready is 503 when the database is down, without leaking the cause', async () => {
    vi.spyOn(prisma, '$queryRaw').mockRejectedValue(new Error('connect ECONNREFUSED 10.1.2.3:5432'));
    const res = await request(app).get('/ready');
    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(JSON.stringify(res.body)).not.toContain('10.1.2.3');
    // liveness is unaffected
    expect((await request(app).get('/health')).status).toBe(200);
  });

  it('/ready turns 503 as soon as shutdown starts', async () => {
    const server = http.createServer();
    const shutdown = createShutdown({ server, stopJobs: () => undefined, disconnect: async () => undefined, exit: () => undefined });
    await shutdown('test');
    expect(isShuttingDown()).toBe(true);
    expect((await request(app).get('/ready')).status).toBe(503);
  });
});

function listen(handler: http.RequestListener): Promise<Server> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}
const portOf = (server: Server) => (server.address() as AddressInfo).port;

describe('graceful shutdown', () => {
  it('finishes in-flight requests, then disconnects, then exits 0, in that order', async () => {
    const order: string[] = [];
    const server = await listen((_req, res) => {
      setTimeout(() => {
        order.push('response');
        res.end('done');
      }, 250);
    });
    const port = portOf(server);
    const inFlight = fetch(`http://127.0.0.1:${port}/`).then((r) => r.text());
    await new Promise((r) => setTimeout(r, 50));

    const exit = vi.fn((code: number) => void order.push(`exit:${code}`));
    const shutdown = createShutdown({
      server,
      stopJobs: () => void order.push('stopJobs'),
      disconnect: async () => void order.push('disconnect'),
      exit,
      drainTimeoutMs: 5000,
    });
    await shutdown('SIGTERM');

    expect(await inFlight).toBe('done');
    expect(order).toEqual(['stopJobs', 'response', 'disconnect', 'exit:0']);
    // the port is closed: new connections are refused
    await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow();
  });

  it('force-closes stuck connections after the drain timeout and exits non-zero, still disconnecting the database', async () => {
    const server = await listen(() => {
      /* never responds */
    });
    const hung = fetch(`http://127.0.0.1:${portOf(server)}/`).catch(() => 'aborted');
    await new Promise((r) => setTimeout(r, 50));

    const disconnect = vi.fn(async () => undefined);
    const exit = vi.fn();
    const shutdown = createShutdown({ server, stopJobs: () => undefined, disconnect, exit, drainTimeoutMs: 150 });
    await shutdown('SIGTERM');

    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
    expect(await hung).toBe('aborted');
  });

  it('runs only once even if signalled twice, and still exits when the database disconnect fails', async () => {
    const server = await listen((_req, res) => res.end('ok'));
    const stopJobs = vi.fn();
    const exit = vi.fn();
    const shutdown = createShutdown({
      server,
      stopJobs,
      disconnect: async () => {
        throw new Error('boom');
      },
      exit,
    });
    await Promise.all([shutdown('SIGTERM'), shutdown('SIGINT')]);
    expect(stopJobs).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
  });
});

describe('process handlers', () => {
  function setup() {
    const target = new EventEmitter();
    const shutdown = vi.fn(async () => undefined);
    registerProcessHandlers(shutdown, target as unknown as NodeJS.Process);
    return { target, shutdown };
  }

  it('SIGTERM and SIGINT shut down cleanly (exit 0)', () => {
    const { target, shutdown } = setup();
    target.emit('SIGTERM');
    target.emit('SIGINT');
    expect(shutdown).toHaveBeenNthCalledWith(1, 'SIGTERM', 0);
    expect(shutdown).toHaveBeenNthCalledWith(2, 'SIGINT', 0);
  });

  it('unhandledRejection and uncaughtException are logged and end the process with code 1', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { target, shutdown } = setup();
    target.emit('unhandledRejection', new Error('lost promise'));
    target.emit('uncaughtException', new Error('bug'));
    expect(shutdown).toHaveBeenNthCalledWith(1, 'unhandledRejection', 1, expect.any(Number));
    expect(shutdown).toHaveBeenNthCalledWith(2, 'uncaughtException', 1, expect.any(Number));
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});
