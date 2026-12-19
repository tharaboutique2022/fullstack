import { prisma } from '../../config/prisma';
import { getPreferences } from '../../services/notificationPreferences';
import type { RegisterDeviceInput, UpdatePreferencesInput } from './notification.validation';

export { getPreferences };

function serializeNotification(row: {
  id: string;
  type: string;
  title: string;
  body: string;
  entityType: string | null;
  entityId: string | null;
  readAt: Date | null;
  createdAt: Date;
}) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    entityType: row.entityType,
    entityId: row.entityId,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listNotifications(userId: string) {
  const rows = await prisma.notification.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  return rows.map(serializeNotification);
}

export async function markNotificationRead(userId: string, notificationId: string) {
  const row = await prisma.notification.updateMany({
    where: { id: notificationId, userId },
    data: { readAt: new Date() },
  });

  if (!row.count) {
    return null;
  }

  const notification = await prisma.notification.findUnique({ where: { id: notificationId } });
  return notification ? serializeNotification(notification) : null;
}

export async function markAllNotificationsRead(userId: string) {
  await prisma.notification.updateMany({
    where: { userId, readAt: null },
    data: { readAt: new Date() },
  });
}

export async function getUnreadCount(userId: string) {
  const count = await prisma.notification.count({
    where: { userId, readAt: null },
  });
  return { count };
}

/**
 * Registers the device for the signed-in user. A token is unique: if the same phone was used by another account
 * (logout/login), the token moves to the current user, so the previous user stops receiving pushes on it.
 */
export async function registerDevice(userId: string, input: RegisterDeviceInput) {
  await prisma.pushToken.upsert({
    where: { token: input.token },
    create: { userId, token: input.token, platform: input.platform, deviceName: input.deviceName ?? null },
    update: { userId, platform: input.platform, deviceName: input.deviceName ?? null, lastSeenAt: new Date() },
  });
  return { registered: true };
}

/** Removes the device for this user only; another user's token is never touched. */
export async function unregisterDevice(userId: string, token: string) {
  const { count } = await prisma.pushToken.deleteMany({ where: { userId, token } });
  return { removed: count > 0 };
}

export async function updatePreferences(userId: string, input: UpdatePreferencesInput) {
  await prisma.notificationPreference.upsert({
    where: { userId },
    create: { userId, ...input },
    update: input,
  });
  return getPreferences(userId);
}
