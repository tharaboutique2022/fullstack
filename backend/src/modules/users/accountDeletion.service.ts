import { randomBytes } from 'crypto';
import { todayDateOnly } from '@ecomm/shared';
import { prisma } from '../../config/prisma';
import { AppError } from '../../errors/AppError';
import { comparePassword, hashPassword } from '../../utils/password';
import { verifyOtpForUser, requestOtp } from '../auth/otp.service';
import { verifyWidgetForUser } from '../auth/otpWidget.service';
import { sendEmail } from '../../services/email.service';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { scrubBuyerForUser } from '../invoices/invoice.service';

/** What stops an account from being deleted right now (empty list = it can be deleted). */
export async function getDeletionBlockers(userId: string): Promise<string[]> {
  const today = new Date(todayDateOnly());
  const [orders, returns, bookings, refunds] = await Promise.all([
    prisma.order.count({ where: { userId, status: { notIn: ['delivered', 'cancelled'] } } }),
    prisma.returnRequest.count({ where: { userId, status: { in: ['requested', 'approved', 'received'] } } }),
    prisma.booking.count({ where: { userId, status: { in: ['pending', 'confirmed'] }, bookingDate: { gte: today } } }),
    prisma.refund.count({ where: { status: 'pending', OR: [{ order: { userId } }, { booking: { userId } }] } }),
  ]);
  const blockers: string[] = [];
  if (orders) blockers.push(`You have ${orders} order${orders > 1 ? 's' : ''} that ${orders > 1 ? 'are' : 'is'} not delivered or cancelled yet.`);
  if (returns) blockers.push('You have a return that is still being processed.');
  if (refunds) blockers.push('A refund is still being processed.');
  if (bookings) blockers.push(`You have ${bookings} upcoming booking${bookings > 1 ? 's' : ''}.`);
  return blockers;
}

export async function requestDeletionOtp(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (!user.phone || !user.phoneVerifiedAt) {
    throw AppError.badRequest('Add and verify a phone number first, or use your password to confirm.');
  }
  return requestOtp(user.phone, userId);
}

/**
 * Erases a customer's personal data. The user row stays (orders, bookings and invoices keep their link for tax law)
 * but holds no name, email, phone or address. Everything personal elsewhere is deleted or blanked in one transaction.
 */
export async function deleteAccount(userId: string, proof: { password?: string; code?: string; accessToken?: string }) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.deletedAt) throw AppError.notFound('User not found');
  if (user.role !== 'user') throw AppError.forbidden('Staff accounts cannot be deleted here.');

  // Re-authenticate before anything else, so the blocker list is not shown to someone holding only a stolen token.
  if (proof.password !== undefined) {
    if (!(await comparePassword(proof.password, user.passwordHash))) throw AppError.unauthorized('Password is incorrect');
  } else if (proof.code !== undefined || proof.accessToken !== undefined) {
    if (!user.phone || !user.phoneVerifiedAt) throw AppError.badRequest('No verified phone number on this account.');
    if (proof.accessToken !== undefined) await verifyWidgetForUser(userId, user.phone, proof.accessToken);
    else await verifyOtpForUser(userId, user.phone, proof.code!);
  } else {
    throw AppError.badRequest('Enter your password or the code we sent to your phone.');
  }

  const blockers = await getDeletionBlockers(userId);
  if (blockers.length) {
    throw AppError.conflict(`Your account cannot be deleted yet. ${blockers.join(' ')} Finish or cancel these first.`);
  }

  const randomHash = await hashPassword(randomBytes(32).toString('hex'));
  await prisma.$transaction(async (tx) => {
    await tx.address.deleteMany({ where: { userId } });
    await tx.pushToken.deleteMany({ where: { userId } });
    await tx.notificationPreference.deleteMany({ where: { userId } });
    await tx.notification.deleteMany({ where: { userId } });
    await tx.wishlistItem.deleteMany({ where: { userId } });
    await tx.cart.deleteMany({ where: { userId } }); // items cascade
    await tx.refreshToken.deleteMany({ where: { userId } });
    await tx.phoneOtp.deleteMany({ where: { OR: [{ userId }, ...(user.phone ? [{ phone: user.phone }] : [])] } });
    // Token hashes stay (they refuse reuse); any number still waiting on them goes.
    await tx.widgetToken.updateMany({ where: { OR: [{ userId }, ...(user.phone ? [{ phone: user.phone }] : [])] }, data: { phone: null } });
    await tx.reviewReport.deleteMany({ where: { userId } });
    // Reviews keep their rating (shop statistics) but lose the text and photos.
    await tx.reviewImage.deleteMany({ where: { review: { userId } } });
    await tx.review.updateMany({ where: { userId }, data: { comment: null } });
    // Order, booking and return records stay without personal details.
    await tx.order.updateMany({ where: { userId }, data: { shippingAddress: null, contactPhone: null, notes: null } });
    await tx.booking.updateMany({ where: { userId }, data: { contactPhone: null, alternatePhone: null, notes: null } });
    await tx.returnRequestPhoto.deleteMany({ where: { returnRequest: { userId } } });
    await scrubBuyerForUser(tx, userId);
    await tx.user.update({
      where: { id: userId },
      data: {
        name: 'Deleted user',
        email: `deleted-${userId}@deleted.invalid`,
        phone: null,
        phoneVerifiedAt: null,
        emailVerifiedAt: null,
        passwordHash: randomHash,
        resetOtpHash: null,
        resetOtpExpiresAt: null,
        resetOtpAttempts: 0,
        deletedAt: new Date(),
        // Every access token issued so far stops working.
        tokenVersion: { increment: 1 },
      },
    });
  });
  logger.info('account deleted', { userId });
  return { deleted: true as const };
}

/** Public form for people who lost the app: tells the owner, who handles it by hand. Never reveals whether the email has an account. */
export async function requestDeletionByEmail(email: string, note?: string) {
  if (env.ownerEmail) {
    try {
      await sendEmail({
        to: env.ownerEmail,
        subject: 'Account deletion request',
        text: `Someone asked to delete the account for ${email}.\n\nNote: ${note?.slice(0, 500) || '(none)'}\n\nVerify they own this email (reply to it) before deleting. Do not delete on this message alone.`,
      });
    } catch (error) {
      logger.error('account deletion request email failed', { error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { message: 'Thank you. If an account exists for this email we will contact you at it to confirm, then delete the account.' };
}
