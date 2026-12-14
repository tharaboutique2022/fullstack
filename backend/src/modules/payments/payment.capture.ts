import { captureRazorpayPayment, fetchRazorpayPayment } from './razorpay.service';

type RazorpayPaymentLike = {
  id: string;
  status: string;
  amount: number | string;
  currency: string;
};

/**
 * Money is only ours once Razorpay reports `captured`.
 *
 * - `captured`   -> returned as is.
 * - `authorized` -> capture the exact authorized amount, then re-fetch to confirm.
 *                   (If auto-capture is off Razorpay auto-refunds authorized payments after a few
 *                   days, so treating them as paid would leave a "paid" order with no money.)
 * - anything else -> not paid.
 *
 * Returns the payment only when it is captured, otherwise `null`. Never throws for a failed
 * capture: the caller reports "payment not completed" and the customer can retry or sync later.
 */
export async function ensurePaymentCaptured<T extends RazorpayPaymentLike>(
  payment: T
): Promise<RazorpayPaymentLike | null> {
  if (payment.status === 'captured') {
    return payment;
  }

  if (payment.status !== 'authorized') {
    return null;
  }

  try {
    await captureRazorpayPayment(payment.id, Number(payment.amount), payment.currency);
  } catch (error) {
    // Capture can fail because auto-capture or the webhook captured it a moment ago, so the
    // re-fetch below decides the outcome, not the error.
    console.error(`[payments] capture failed for ${payment.id}:`, error);
  }

  try {
    const refreshed = await fetchRazorpayPayment(payment.id);
    return refreshed.status === 'captured' ? refreshed : null;
  } catch (error) {
    console.error(`[payments] re-fetch after capture failed for ${payment.id}:`, error);
    return null;
  }
}

/**
 * From a Razorpay order's payments, return the first one that ends up captured for exactly
 * `expectedAmountPaise` INR. Authorized payments are captured on the way.
 */
export async function findCapturedPayment(
  payments: RazorpayPaymentLike[],
  expectedAmountPaise: number
): Promise<RazorpayPaymentLike | null> {
  for (const payment of payments) {
    if (
      (payment.status === 'captured' || payment.status === 'authorized') &&
      Number(payment.amount) === expectedAmountPaise &&
      payment.currency === 'INR'
    ) {
      const captured = await ensurePaymentCaptured(payment);
      if (captured) {
        return captured;
      }
    }
  }
  return null;
}
