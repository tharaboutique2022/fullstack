import type { NotificationType } from '@prisma/client';
import { prisma } from '../config/prisma';
import { reportError } from '../observability/sentry';
import { sendBookingUpdateEmail, sendOrderUpdateEmail } from './email.service';
import { getPreferences, preferenceKeyFor } from './notificationPreferences';
import { sendPushToUsers } from './push.service';

export { getPreferences, preferenceKeyFor };

export async function createNotification(input: {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  entityType?: string;
  entityId?: string;
}) {
  return prisma.notification.create({
    data: input,
  });
}

export type DispatchInput = {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  entityType?: string;
  entityId?: string;
  /** Optional email, sent last. Pass a function so only the caller knows how to build it. */
  email?: () => Promise<unknown>;
};

/**
 * The one way to tell a customer something:
 *  1. save the in-app notification,
 *  2. send a push to their devices if their preference allows it,
 *  3. send the email, where one exists.
 * Call it only AFTER the database change has committed (never inside a transaction). It never throws and never
 * blocks the caller for long: every step is isolated, failures go to Sentry, and a failed step does not stop the next.
 */
export async function dispatchNotification(input: DispatchInput): Promise<void> {
  try {
    await createNotification({
      userId: input.userId,
      type: input.type,
      title: input.title,
      body: input.body,
      entityType: input.entityType,
      entityId: input.entityId,
    });
  } catch (error) {
    reportError(error, { area: 'notification', userId: input.userId, extra: { step: 'in-app', type: input.type } });
  }

  try {
    const preferences = await getPreferences(input.userId);
    if (preferences[preferenceKeyFor(input.type, input.entityType)]) {
      await sendPushToUsers([input.userId], {
        title: input.title,
        body: input.body,
        data: { entityType: input.entityType, entityId: input.entityId, type: input.type },
      });
    }
  } catch (error) {
    reportError(error, { area: 'notification', userId: input.userId, extra: { step: 'push', type: input.type } });
  }

  if (input.email) {
    try {
      await input.email();
    } catch (error) {
      reportError(error, { area: 'email', userId: input.userId, extra: { type: input.type } });
    }
  }
}

export async function notifyOrderUpdate(
  userId: string,
  email: string,
  orderNumber: string,
  title: string,
  body: string,
  orderId: string
) {
  await dispatchNotification({
    userId,
    type: 'order',
    title,
    body,
    entityType: 'order',
    entityId: orderId,
    email: () => sendOrderUpdateEmail(email, orderNumber, body),
  });
}

export async function notifyBookingUpdate(
  userId: string,
  email: string,
  bookingNumber: string,
  title: string,
  body: string,
  bookingId: string
) {
  await dispatchNotification({
    userId,
    type: 'booking',
    title,
    body,
    entityType: 'booking',
    entityId: bookingId,
    email: () => sendBookingUpdateEmail(email, bookingNumber, body),
  });
}

export async function notifyBookingReminder(
  userId: string,
  email: string,
  bookingNumber: string,
  title: string,
  body: string,
  bookingId: string
) {
  await dispatchNotification({
    userId,
    type: 'reminder',
    title,
    body,
    entityType: 'booking',
    entityId: bookingId,
    email: () => sendBookingUpdateEmail(email, bookingNumber, body),
  });
}

export async function notifyPaymentSuccess(
  userId: string,
  title: string,
  body: string,
  entityType: 'order' | 'booking',
  entityId: string
) {
  await dispatchNotification({ userId, type: 'payment', title, body, entityType, entityId });
}
