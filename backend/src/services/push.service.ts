import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { reportError } from '../observability/sentry';
import { logger } from '../utils/logger';

/** What the app receives with a push: enough to open the right screen. */
export type PushData = { entityType?: string; entityId?: string; type?: string };

export type PushMessage = { to: string; title: string; body: string; data: PushData };

export type PushTicketResult =
  | { status: 'ok'; ticketId: string }
  | { status: 'error'; error?: string; message?: string };

export type PushReceiptResult = { status: 'ok' } | { status: 'error'; error?: string; message?: string };

/** The part of Expo's push service we use. A fake implements it in tests. */
export interface PushClient {
  send(messages: PushMessage[]): Promise<PushTicketResult[]>;
  getReceipts(ticketIds: string[]): Promise<Record<string, PushReceiptResult>>;
}

/** Expo accepts at most 100 messages per request and 1000 receipt ids per request. */
export const PUSH_BATCH_SIZE = 100;
const RECEIPT_BATCH_SIZE = 300;
const EXPO_SEND_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';
const REQUEST_TIMEOUT_MS = 10_000;
/** Android notification channel created by the mobile app (see mobile/src/lib/pushNotifications.ts). */
export const ANDROID_CHANNEL_ID = 'default';

/** Never log a full push token: keep the type and the last few characters. */
export function maskToken(token: string): string {
  return token.length <= 8 ? '***' : `***${token.slice(-6)}`;
}

/** Expo sometimes repeats the token in its error text; never let it reach logs or Sentry. */
export function redactTokens(text: string): string {
  return text.replace(/Expo(nent)?PushToken\[[^\]]+\]/g, '[push-token]');
}

export function isExpoPushToken(token: string): boolean {
  return /^(Expo|Exponent)PushToken\[[^\]\s]+\]$/.test(token);
}

class ExpoPushClient implements PushClient {
  private headers(): Record<string, string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (env.push.expoAccessToken) headers.Authorization = `Bearer ${env.push.expoAccessToken}`;
    return headers;
  }

  private async post<T>(url: string, body: unknown): Promise<T> {
    const response = await fetch(url, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Expo push service answered HTTP ${response.status}`);
    return (await response.json()) as T;
  }

  async send(messages: PushMessage[]): Promise<PushTicketResult[]> {
    const payload = messages.map((m) => ({
      to: m.to,
      title: m.title,
      body: m.body,
      data: m.data,
      sound: 'default',
      channelId: ANDROID_CHANNEL_ID,
      priority: 'high',
    }));
    const json = await this.post<{ data?: Array<{ status: string; id?: string; details?: { error?: string }; message?: string }> }>(
      EXPO_SEND_URL,
      payload
    );
    const tickets = json.data ?? [];
    if (tickets.length !== messages.length) throw new Error('Expo push service returned an unexpected number of tickets');
    return tickets.map((t) =>
      t.status === 'ok' && t.id
        ? { status: 'ok' as const, ticketId: t.id }
        : { status: 'error' as const, error: t.details?.error, message: t.message }
    );
  }

  async getReceipts(ticketIds: string[]): Promise<Record<string, PushReceiptResult>> {
    const json = await this.post<{
      data?: Record<string, { status: string; message?: string; details?: { error?: string } }>;
    }>(EXPO_RECEIPTS_URL, { ids: ticketIds });
    const out: Record<string, PushReceiptResult> = {};
    for (const [id, receipt] of Object.entries(json.data ?? {})) {
      out[id] =
        receipt.status === 'ok'
          ? { status: 'ok' }
          : { status: 'error', error: receipt.details?.error, message: receipt.message };
    }
    return out;
  }
}

/** Development: prints a masked line, sends nothing. */
class LogPushClient implements PushClient {
  async send(messages: PushMessage[]): Promise<PushTicketResult[]> {
    for (const m of messages) logger.info(`[push:dev] would send "${m.title}" to ${maskToken(m.to)}`);
    return messages.map(() => ({ status: 'error' as const, error: 'LoggedOnly' }));
  }
  async getReceipts(): Promise<Record<string, PushReceiptResult>> {
    return {};
  }
}

let client: PushClient | null = null;

export function getPushClient(): PushClient {
  if (!client) client = env.push.provider === 'expo' ? new ExpoPushClient() : new LogPushClient();
  return client;
}

/** Test helper: replace (or, with null, reset) the client. */
export function setPushClientForTests(next: PushClient | null): void {
  client = next;
}

/** Errors that mean the device token is dead and must be forgotten. */
const DEAD_TOKEN = 'DeviceNotRegistered';

export type PushPayload = { title: string; body: string; data: PushData };

/**
 * Sends one notification to every device of a user, in batches of up to 100 messages.
 * Never throws: failures are reported (Sentry) and swallowed so a push problem can never fail the caller.
 * Tokens Expo reports as dead are deleted at once; accepted messages leave a ticket for the receipts job.
 */
export async function sendPushToUsers(userIds: string[], payload: PushPayload): Promise<void> {
  try {
    if (!userIds.length) return;
    const sendStartedAt = new Date();
    const tokens = await prisma.pushToken.findMany({ where: { userId: { in: userIds } }, select: { token: true } });
    const messages: PushMessage[] = tokens
      .filter((t) => isExpoPushToken(t.token))
      .map((t) => ({ to: t.token, title: payload.title, body: payload.body, data: payload.data }));

    for (let i = 0; i < messages.length; i += PUSH_BATCH_SIZE) {
      const batch = messages.slice(i, i + PUSH_BATCH_SIZE);
      try {
        const tickets = await getPushClient().send(batch);
        const dead: string[] = [];
        const accepted: Array<{ ticketId: string; token: string }> = [];
        tickets.forEach((ticket, index) => {
          if (ticket.status === 'ok') accepted.push({ ticketId: ticket.ticketId, token: batch[index].to });
          else if (ticket.error === DEAD_TOKEN) dead.push(batch[index].to);
          else if (ticket.error !== 'LoggedOnly') {
            reportError(new Error(`Expo rejected a push: ${redactTokens(ticket.error ?? ticket.message ?? 'unknown')}`), {
              area: 'push',
              extra: { token: maskToken(batch[index].to) },
            });
          }
        });
        if (dead.length) await prisma.pushToken.deleteMany({ where: { token: { in: dead }, lastSeenAt: { lte: sendStartedAt } } });
        if (accepted.length) await prisma.pushTicket.createMany({ data: accepted, skipDuplicates: true });
      } catch (error) {
        reportError(error, { area: 'push', extra: { batchSize: batch.length } });
      }
    }
  } catch (error) {
    reportError(error, { area: 'push' });
  }
}

/** Tickets older than this are dropped: Expo keeps receipts for 24 hours only. */
export const TICKET_MAX_AGE_MS = 24 * 3600_000;

export type ReceiptsResult = { checked: number; removedTokens: number; expired: number };

/**
 * Every 15 minutes: fetch the receipts of pending tickets, delete tokens reported as DeviceNotRegistered,
 * and forget tickets that are settled or older than 24 hours.
 */
export async function processPushReceipts(now: Date = new Date()): Promise<ReceiptsResult> {
  const result: ReceiptsResult = { checked: 0, removedTokens: 0, expired: 0 };

  const expired = await prisma.pushTicket.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - TICKET_MAX_AGE_MS) } } });
  result.expired = expired.count;

  const pending = await prisma.pushTicket.findMany({ orderBy: { createdAt: 'asc' }, take: 1000 });
  for (let i = 0; i < pending.length; i += RECEIPT_BATCH_SIZE) {
    const chunk = pending.slice(i, i + RECEIPT_BATCH_SIZE);
    let receipts: Record<string, PushReceiptResult>;
    try {
      receipts = await getPushClient().getReceipts(chunk.map((t) => t.ticketId));
    } catch (error) {
      reportError(error, { area: 'push', extra: { step: 'receipts' } });
      continue; // keep the tickets; the next run retries
    }

    const settled: string[] = [];
    const dead: Array<{ token: string; createdAt: Date }> = [];
    for (const ticket of chunk) {
      const receipt = receipts[ticket.ticketId];
      if (!receipt) continue; // not ready yet
      settled.push(ticket.id);
      if (receipt.status === 'error') {
        if (receipt.error === DEAD_TOKEN) dead.push({ token: ticket.token, createdAt: ticket.createdAt });
        else reportError(new Error(`Push delivery failed: ${redactTokens(receipt.error ?? receipt.message ?? 'unknown')}`), {
          area: 'push',
          extra: { token: maskToken(ticket.token) },
        });
      }
    }
    result.checked += settled.length;
    if (dead.length) {
      // A token re-registered after the ticket was created is alive again: keep it.
      for (const d of dead) {
        const removed = await prisma.pushToken.deleteMany({ where: { token: d.token, lastSeenAt: { lte: d.createdAt } } });
        result.removedTokens += removed.count;
      }
    }
    if (settled.length) await prisma.pushTicket.deleteMany({ where: { id: { in: settled } } });
  }
  return result;
}

export const RECEIPTS_INTERVAL_MS = 15 * 60_000;

/** Starts the 15-minute receipts job; returns a stop function (used by graceful shutdown). */
export function startPushReceiptsJob(): () => void {
  const timer = setInterval(() => {
    processPushReceipts().catch((error) => reportError(error, { area: 'push', extra: { step: 'receipts-job' } }));
  }, RECEIPTS_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
