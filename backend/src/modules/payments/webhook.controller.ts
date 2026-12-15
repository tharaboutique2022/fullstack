import { reportError } from '../../observability/sentry';
import type { Request, Response } from 'express';
import { sendError, sendSuccess } from '../../utils/apiResponse';
import { logger } from '../../utils/logger';
import { verifyRazorpayWebhookSignature } from './razorpay.service';
import { processRazorpayWebhook, type RazorpayWebhookEvent } from './webhook.service';

/** Mounted with express.raw() so the HMAC is computed over the exact bytes Razorpay sent. */
export async function razorpayWebhook(req: Request, res: Response) {
  const raw = req.body;
  const signature = req.header('x-razorpay-signature');

  if (!Buffer.isBuffer(raw) || !verifyRazorpayWebhookSignature(raw, signature)) {
    sendError(res, 'Invalid webhook signature', 400, 'BAD_REQUEST');
    return;
  }

  let event: RazorpayWebhookEvent;
  try {
    event = JSON.parse(raw.toString('utf8')) as RazorpayWebhookEvent;
  } catch {
    sendError(res, 'Invalid webhook payload', 400, 'BAD_REQUEST');
    return;
  }

  try {
    await processRazorpayWebhook(event);
    sendSuccess(res, { received: true }, 'Webhook processed');
  } catch (error) {
    // Unexpected failure (e.g. DB down): non-2xx makes Razorpay retry. Handlers are idempotent.
    reportError(error, { area: 'webhook', extra: { event: event.event } });
    sendError(res, 'Webhook processing failed', 500, 'INTERNAL_ERROR');
  }
}
