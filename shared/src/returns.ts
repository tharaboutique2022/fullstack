/** Customers may request a return this many days after the order was delivered. */
export const RETURN_WINDOW_DAYS = 7;
export const RETURN_MAX_PHOTOS = 3;
export const REVIEW_MAX_PHOTOS = 3;

export type ReturnStatus = 'requested' | 'approved' | 'rejected' | 'received' | 'refunded' | 'closed';
export type ReturnReasonType = 'customer_remorse' | 'defective' | 'wrong_item';

export const RETURN_REASON_LABELS: Record<ReturnReasonType, string> = {
  customer_remorse: 'I changed my mind',
  defective: 'Damaged or defective',
  wrong_item: 'Wrong item received',
};

export const RETURN_STATUS_LABELS: Record<ReturnStatus, string> = {
  requested: 'Return requested',
  approved: 'Return approved',
  rejected: 'Return rejected',
  received: 'Return received',
  refunded: 'Refunded',
  closed: 'Closed',
};

/** Defective and wrong-item returns may also get the shipping and platform fee back. */
export function reasonAllowsShippingRefund(reasonType: ReturnReasonType): boolean {
  return reasonType === 'defective' || reasonType === 'wrong_item';
}

/** Statuses that still hold quantity: a rejected or closed request frees its items again. */
export const RETURN_ACTIVE_STATUSES: readonly ReturnStatus[] = ['requested', 'approved', 'received', 'refunded'];

export interface ReturnItem {
  id: string;
  orderItemId: string;
  productName: string;
  variantTitle: string | null;
  imageUrl: string | null;
  quantity: number;
  /** Rupees, after the item's share of any coupon discount. */
  refundAmount: string;
}

export interface ReturnRequest {
  id: string;
  orderId: string;
  orderNumber: string;
  status: ReturnStatus;
  reasonType: ReturnReasonType;
  reason: string;
  adminNote: string | null;
  restock: boolean;
  photos: string[];
  items: ReturnItem[];
  /** Sum of the items, before any shipping refund. */
  itemsAmount: string;
  /** Shipping and platform fee refunded with this return. */
  shippingRefund: string;
  /** Set once the refund is issued. */
  refundAmount: string | null;
  /** Failed refund waiting for an admin retry (admin responses only). */
  refundError?: string | null;
  approvedAt: string | null;
  receivedAt: string | null;
  refundedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Admin responses only. */
  customer?: { id: string; name: string; email: string };
  /** Admin responses only: what a refund would be if triggered now. */
  refundPreview?: ReturnRefundPreview;
}

export interface ReturnRefundPreview {
  itemsAmount: string;
  /** Fees that can be added for a defective or wrong item. Zero when not allowed or already refunded. */
  shippingAvailable: string;
  /** Still refundable on the order (paid minus refunded). */
  remainingRefundable: string;
}

export interface ReturnEligibilityItem {
  orderItemId: string;
  productName: string;
  variantTitle: string | null;
  imageUrl: string | null;
  ordered: number;
  /** Ordered minus already requested or returned. */
  available: number;
  /** Refund for one unit, after its share of the coupon discount. */
  unitRefund: string;
}

export interface ReturnEligibility {
  orderId: string;
  canRequest: boolean;
  /** Why not, in words the customer can read. */
  reason: string | null;
  /** End of the return window, when the order was delivered. */
  deadline: string | null;
  items: ReturnEligibilityItem[];
}

export interface CreateReturnInput {
  orderId: string;
  items: { orderItemId: string; quantity: number }[];
  reasonType: ReturnReasonType;
  reason: string;
  photoUrls?: string[];
}
