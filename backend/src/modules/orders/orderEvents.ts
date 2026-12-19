import type { OrderEventActor, OrderEventType, OrderStatus, Prisma } from '@prisma/client';

export type EventActor = { actor: OrderEventActor; actorId?: string | null };

export const SYSTEM_ACTOR: EventActor = { actor: 'system' };

export type OrderEventInput = EventActor & {
  type: OrderEventType;
  fromStatus?: OrderStatus | null;
  toStatus?: OrderStatus | null;
  note?: string | null;
  /** Internal admin notes pass false. */
  customerVisible?: boolean;
};

/** Plain data for a nested `events: { create }` or `tx.orderEvent.create`. */
export function orderEventData(input: OrderEventInput) {
  return {
    type: input.type,
    fromStatus: input.fromStatus ?? null,
    toStatus: input.toStatus ?? null,
    note: input.note ?? null,
    actor: input.actor,
    actorId: input.actorId ?? null,
    customerVisible: input.customerVisible ?? true,
    createdAt: new Date(),
  };
}

/**
 * Writes one history row. Always call it with the SAME transaction client as the change it describes, so a
 * change and its event either both exist or neither does.
 */
export async function recordOrderEvent(tx: Prisma.TransactionClient, orderId: string, input: OrderEventInput): Promise<void> {
  await tx.orderEvent.create({ data: { orderId, ...orderEventData(input) } });
}
