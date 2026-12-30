import { createHash } from 'crypto';
import { prisma } from '../../config/prisma';
import { AppError } from '../../errors/AppError';
import { getOtpWidget } from '../../services/sms';
import { linkProvenPhone, loginWithProvenPhone, type PhoneProof } from './otp.service';

/** How long a verified token may wait for the rest of the sign-up form. */
export const WIDGET_PENDING_TTL_MS = 10 * 60 * 1000;

const USED = 'This verification was already used or has expired. Request a new OTP.';

/**
 * Turns a widget access token into a proven phone number. MSG91 verifies a token only once, so the answer is kept
 * (hashed token, number) until it is acted on; that row also stops the token from ever being accepted again.
 * A pending token is bound to who presented it first: `userId` for signed-in use, none for login.
 */
export async function proveWidgetToken(accessToken: string, userId?: string): Promise<PhoneProof & { phone: string }> {
  const tokenHash = createHash('sha256').update(accessToken).digest('hex');
  let row = await prisma.widgetToken.findUnique({ where: { tokenHash } });

  if (!row) {
    const phone = await getOtpWidget().verifyAccessToken(accessToken);
    // Forget numbers of sign-ups that were never finished (the hashes stay, to refuse reuse).
    await prisma.widgetToken.updateMany({ where: { expiresAt: { lt: new Date() }, phone: { not: null } }, data: { phone: null } });
    await prisma.widgetToken.createMany({
      data: [{ tokenHash, phone, userId: userId ?? null, expiresAt: new Date(Date.now() + WIDGET_PENDING_TTL_MS) }],
      skipDuplicates: true,
    });
    row = await prisma.widgetToken.findUniqueOrThrow({ where: { tokenHash } });
  }

  const { phone } = row;
  if (row.consumedAt || !phone || row.expiresAt <= new Date() || row.userId !== (userId ?? null)) {
    throw AppError.badRequest(USED);
  }

  return {
    phone,
    consume: async (tx) => {
      const done = await tx.widgetToken.updateMany({
        where: { tokenHash, consumedAt: null },
        data: { consumedAt: new Date(), phone: null },
      });
      if (done.count !== 1) throw AppError.badRequest(USED);
    },
    // Nothing is spent until consume() commits.
    keep: async () => undefined,
  };
}

export async function widgetLogin(input: { accessToken: string; name?: string; email?: string }) {
  const proof = await proveWidgetToken(input.accessToken);
  return loginWithProvenPhone(proof.phone, input, proof);
}

export async function widgetLink(userId: string, accessToken: string) {
  const proof = await proveWidgetToken(accessToken, userId);
  return linkProvenPhone(userId, proof.phone, proof);
}

/** Confirms the signed-in user still holds their verified number (used to confirm account deletion). */
export async function verifyWidgetForUser(userId: string, phone: string, accessToken: string): Promise<void> {
  const proof = await proveWidgetToken(accessToken, userId);
  if (proof.phone !== phone) throw AppError.badRequest('Verify the phone number that is on your account.');
  await prisma.$transaction((tx) => proof.consume(tx));
}
