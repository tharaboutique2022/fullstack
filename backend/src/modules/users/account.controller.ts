import type { Request, Response } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { sendSuccess } from '../../utils/apiResponse';
import { getValidatedBody } from '../../utils/validatedRequest';
import { env } from '../../config/env';
import { escapeHtml, htmlPage, sendHtml } from '../settings/markdown';
import * as deletion from './accountDeletion.service';

export const deletionStatus = asyncHandler(async (req: Request, res: Response) => {
  const blockers = await deletion.getDeletionBlockers(req.user!.id);
  sendSuccess(res, { canDelete: blockers.length === 0, blockers });
});

export const requestDeletionCode = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await deletion.requestDeletionOtp(req.user!.id), 'Code sent');
});

export const deleteMyAccount = asyncHandler(async (req: Request, res: Response) => {
  const result = await deletion.deleteAccount(req.user!.id, getValidatedBody<{ password?: string; code?: string; accessToken?: string }>(req));
  sendSuccess(res, result, 'Your account has been deleted');
});

function deletePageHtml(extra = ''): string {
  return htmlPage(
    'Delete your account',
    `${extra}<p>You can delete your ${escapeHtml(env.appName)} account yourself in the app:</p>
<ol><li>Open the app and sign in.</li><li>Go to <strong>Account</strong>, then <strong>Delete account</strong>.</li><li>Confirm with your password or the code sent to your phone.</li></ol>
<h3>What is deleted</h3>
<p>Your name, email, phone number, saved addresses, cart, wishlist, notifications, device tokens and review text and photos are erased, and you are signed out everywhere. Your star ratings stay without your name.</p>
<h3>What we keep</h3>
<p>Order, payment and invoice records are kept as the law requires for tax, with your name, phone, email and address removed.</p>
<h3>When it is not possible yet</h3>
<p>An account cannot be deleted while an order is not yet delivered or cancelled, a return or refund is in progress, or a booking is upcoming. Finish or cancel it first.</p>
<h3>Lost access to the app?</h3>
<p>Send us your account email and we will contact you at it to confirm, then delete the account.</p>
<form method="post" action="/delete-account">
<label for="email">Account email</label><input id="email" name="email" type="email" required maxlength="200">
<label for="note">Note (optional)</label><textarea id="note" name="note" rows="3" maxlength="500"></textarea>
<button type="submit">Request deletion</button></form>`,
    env.appName
  );
}

export function deleteAccountPage(_req: Request, res: Response): void {
  sendHtml(res, 200, deletePageHtml(), { form: true });
}

export const submitDeletionRequest = asyncHandler(async (req: Request, res: Response) => {
  const parsed = req.validatedBody as { email: string; note?: string };
  const result = await deletion.requestDeletionByEmail(parsed.email, parsed.note);
  sendHtml(res, 200, deletePageHtml(`<blockquote>${escapeHtml(result.message)}</blockquote>`), { form: true });
});
