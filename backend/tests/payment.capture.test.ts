import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/modules/payments/razorpay.service', () => ({
  captureRazorpayPayment: vi.fn(),
  fetchRazorpayPayment: vi.fn(),
}));

import { ensurePaymentCaptured, findCapturedPayment } from '../src/modules/payments/payment.capture';
import {
  captureRazorpayPayment,
  fetchRazorpayPayment,
} from '../src/modules/payments/razorpay.service';

const capture = vi.mocked(captureRazorpayPayment);
const fetchPayment = vi.mocked(fetchRazorpayPayment);

const pay = (status: string, extra: Record<string, unknown> = {}) => ({
  id: 'pay_1',
  status,
  amount: 50000,
  currency: 'INR',
  ...extra,
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('ensurePaymentCaptured', () => {
  it('accepts a captured payment without calling capture', async () => {
    const result = await ensurePaymentCaptured(pay('captured'));
    expect(result?.status).toBe('captured');
    expect(capture).not.toHaveBeenCalled();
  });

  it('captures an authorized payment for the exact amount, then accepts it once re-fetched as captured', async () => {
    capture.mockResolvedValue({} as never);
    fetchPayment.mockResolvedValue(pay('captured') as never);

    const result = await ensurePaymentCaptured(pay('authorized'));

    expect(capture).toHaveBeenCalledWith('pay_1', 50000, 'INR');
    expect(result?.status).toBe('captured');
  });

  it('rejects an authorized payment when the capture call fails and it is still not captured', async () => {
    capture.mockRejectedValue(new Error('capture failed'));
    fetchPayment.mockResolvedValue(pay('authorized') as never);

    expect(await ensurePaymentCaptured(pay('authorized'))).toBeNull();
  });

  it('accepts it if the capture call errors only because it was captured meanwhile', async () => {
    capture.mockRejectedValue(new Error('already captured'));
    fetchPayment.mockResolvedValue(pay('captured') as never);

    expect((await ensurePaymentCaptured(pay('authorized')))?.status).toBe('captured');
  });

  it('rejects when the re-fetch after capture fails', async () => {
    capture.mockResolvedValue({} as never);
    fetchPayment.mockRejectedValue(new Error('network'));

    expect(await ensurePaymentCaptured(pay('authorized'))).toBeNull();
  });

  it.each(['failed', 'created', 'refunded'])('rejects a %s payment without calling capture', async (status) => {
    expect(await ensurePaymentCaptured(pay(status))).toBeNull();
    expect(capture).not.toHaveBeenCalled();
  });
});

describe('findCapturedPayment', () => {
  it('returns null when only failed payments exist', async () => {
    expect(await findCapturedPayment([pay('failed')], 50000)).toBeNull();
  });

  it('ignores payments with the wrong amount or currency, even if captured', async () => {
    const items = [pay('captured', { amount: 100 }), pay('captured', { currency: 'USD' })];
    expect(await findCapturedPayment(items, 50000)).toBeNull();
  });

  it('captures an authorized match and returns it', async () => {
    capture.mockResolvedValue({} as never);
    fetchPayment.mockResolvedValue(pay('captured') as never);

    const result = await findCapturedPayment([pay('failed', { id: 'pay_0' }), pay('authorized')], 50000);

    expect(capture).toHaveBeenCalledTimes(1);
    expect(result?.id).toBe('pay_1');
  });

  it('does not report an authorized payment as paid when capture does not succeed', async () => {
    capture.mockRejectedValue(new Error('nope'));
    fetchPayment.mockResolvedValue(pay('authorized') as never);

    expect(await findCapturedPayment([pay('authorized')], 50000)).toBeNull();
  });
});
