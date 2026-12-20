import type { FeeConfig } from '../settings/settings.service';

export interface OrderFees {
  platformFee: number;
  shippingFee: number;
}

/** Fees for an order, from the admin settings. Free shipping applies when the discounted subtotal reaches the threshold. */
export function calculateFees(subtotal: number, discount: number, config: FeeConfig): OrderFees {
  const discounted = Math.max(subtotal - discount, 0);
  const free = config.freeShippingAbove !== null && discounted >= config.freeShippingAbove;
  return { platformFee: config.platformFee, shippingFee: free ? 0 : config.flatShippingFee };
}

export function calculateOrderTotal(subtotal: number, discount: number, fees: OrderFees): number {
  const discountedSubtotal = Math.max(subtotal - discount, 0);
  return Math.round((discountedSubtotal + fees.platformFee + fees.shippingFee) * 100) / 100;
}
