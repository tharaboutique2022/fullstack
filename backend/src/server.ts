import { networkInterfaces } from 'os';
import { describeEnv, env } from './config/env';
import { initSentry } from './observability/sentry';

// Sentry first, before Express is loaded, so it can instrument it.
initSentry();

import app from './app';
import { prisma } from './config/prisma';
import { startOrderExpiryJob } from './services/orderExpiry.service';
import { createShutdown, registerProcessHandlers } from './lifecycle';
import { startReconciliationJob } from './services/reconciliation.service';
import { startMediaCleanupJob } from './services/mediaCleanup.service';
import { startPushReceiptsJob } from './services/push.service';
import { startAuditPruneJob } from './modules/audit/audit.service';
import { startLowStockJob } from './modules/inventory/inventory.service';
import { failInterruptedBroadcasts } from './modules/broadcasts/broadcast.service';
import { startReminderJob } from './services/reminder.service';
import { startDailyDigestJob } from './modules/bookings/bookingAlerts.service';

function getLanAddresses(): string[] {
  const addresses = new Set<string>();

  for (const interfaces of Object.values(networkInterfaces())) {
    for (const iface of interfaces ?? []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        addresses.add(iface.address);
      }
    }
  }

  return [...addresses];
}

async function startServer(): Promise<void> {
  try {
    console.log('Starting with config:', JSON.stringify(describeEnv(env)));
    await prisma.$connect();
    console.log('Connected to PostgreSQL');

    const expiryTimer = startOrderExpiryJob();
    const stopReconciliation = startReconciliationJob();
    const stopMediaCleanup = startMediaCleanupJob();
    const stopPushReceipts = startPushReceiptsJob();
    const stopDigest = startDailyDigestJob();
    await failInterruptedBroadcasts();
    const stopReminders = startReminderJob();
    const stopLowStock = startLowStockJob();
    const stopAuditPrune = startAuditPruneJob();

    const server = app.listen(env.port, '0.0.0.0', () => {
      const lanAddresses = getLanAddresses();

      console.log(`Server running on http://localhost:${env.port}`);
      console.log(`Listening on all interfaces (0.0.0.0:${env.port})`);

      if (lanAddresses.length) {
        console.log('Mobile API URLs (use one of these in mobile/.env):');
        for (const address of lanAddresses) {
          console.log(`  http://${address}:${env.port}`);
        }
      } else {
        console.log('No LAN IPv4 address detected for mobile testing.');
      }
    });

    // Render's load balancer closes idle connections after 60 s; stay open slightly longer to avoid sporadic 502s.
    server.keepAliveTimeout = 65_000;
    server.headersTimeout = 66_000;

    registerProcessHandlers(
      createShutdown({
        server,
        stopJobs: () => {
          clearInterval(expiryTimer);
          stopReconciliation();
          stopMediaCleanup();
          stopPushReceipts();
          stopDigest();
          stopReminders();
          stopLowStock();
          stopAuditPrune();
        },
        disconnect: () => prisma.$disconnect(),
        exit: (code) => process.exit(code),
      })
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('Failed to start server:', message);
    process.exit(1);
  }
}

startServer();
