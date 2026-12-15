import crypto from 'crypto';

export const KEY_SECRET = 'test_secret_dummy';
export const WEBHOOK_SECRET = 'test_webhook_secret';

export function sign(razorpayOrderId: string, razorpayPaymentId: string, secret = KEY_SECRET) {
  return crypto.createHmac('sha256', secret).update(`${razorpayOrderId}|${razorpayPaymentId}`).digest('hex');
}

export function webhookSignature(rawBody: string, secret = WEBHOOK_SECRET) {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}
