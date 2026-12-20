/**
 * Starting text for the public pages and the FAQ. DRAFT, REVIEW BEFORE LAUNCH: the owner (ideally with a lawyer)
 * must read and edit these in the admin "Content & Settings" page. Used whenever a page has not been saved yet.
 */
export const DRAFT_NOTICE = '> **Draft, review before launch.** This text is a starting point and has not been checked by a lawyer.';

export interface DefaultPage {
  slug: string;
  title: string;
  body: string;
}

export const CONTENT_SLUGS = ['privacy', 'terms', 'refund', 'shipping', 'about'] as const;
export type ContentSlug = (typeof CONTENT_SLUGS)[number];

export const DEFAULT_PAGES: Record<ContentSlug, DefaultPage> = {
  privacy: {
    slug: 'privacy',
    title: 'Privacy Policy',
    body: `${DRAFT_NOTICE}

## What we collect
We collect your name, email address, phone number and delivery addresses so we can process orders and service bookings. If you allow notifications we store a device token to send order and booking updates. If you upload photos with a return request or a review, we store those photos.

## Payments
Payments are handled by Razorpay. We never see or store your card, UPI or bank details. We keep the payment reference and amount so we can match payments and refunds.

## How we use your data
- To deliver orders and confirm bookings.
- To send order, booking and payment messages by app notification, email or SMS.
- To prevent fraud and fix problems.

We do not sell your personal data.

## Who we share it with
Delivery partners (name, phone, address), service providers for your booking, Razorpay for payment, and email, SMS and notification services that send our messages.

## How long we keep it
Account data is kept while your account is open. Order and invoice records are kept for as long as tax law requires, with your name, phone, email and address removed if you delete your account.

## Your choices
You can edit your profile and addresses in the app, switch notification types off, and delete your account in the app under Account, Delete account, or at /delete-account on our website. When you delete your account your personal data is erased.

## Contact
Questions about privacy: see Help & Support in the app.
`,
  },
  terms: {
    slug: 'terms',
    title: 'Terms of Service',
    body: `${DRAFT_NOTICE}

## Using the app
By using Thara Boutique you agree to give accurate details when you order or book, and to keep your login private.

## Orders and prices
Prices are in Indian rupees and include applicable taxes unless stated. Prices, stock and service slots can change without notice. An order is confirmed only after payment succeeds.

## Payment
Online payment through Razorpay is required for orders and bookings. Cash on delivery is not available.

## Bookings
Appointment times are in Indian Standard Time. Cancellation and rescheduling rules are shown when you book.

## Cancellations and refunds
See the Refund and Return Policy. Approved refunds go back to the original payment method.

## Acceptable use
Do not misuse the app, attempt to break it, or post unlawful or abusive reviews. We may suspend accounts that do.

## Changes
We may update these terms. Continued use after an update means you accept it.

## Governing law
These terms are governed by the laws of India. (Add your city for courts' jurisdiction before launch.)
`,
  },
  refund: {
    slug: 'refund',
    title: 'Refund and Return Policy',
    body: `${DRAFT_NOTICE}

## Returns
You can request a return within 7 days of delivery from Account, My Orders. Items must be unused, in original packaging, and not marked non-returnable. Add photos if the item arrived damaged or wrong.

## How a return works
1. You request a return in the app.
2. We review it and may ask for more details.
3. Once approved and the item reaches us, we refund the item amount.

## Refunds
Refunds go to the original payment method within 5 to 7 business days after approval. Shipping and platform fees are not refunded unless the item was wrong, damaged or defective, or the whole order was cancelled before it shipped.

## Cancelled orders
Orders can be cancelled before they ship. A paid order that is cancelled is refunded in full.

## Services
Booking cancellation and refund terms are shown at booking time.
`,
  },
  shipping: {
    slug: 'shipping',
    title: 'Shipping Policy',
    body: `${DRAFT_NOTICE}

## Where we deliver
We deliver across India to serviceable pin codes. (Edit this to match your courier coverage.)

## Delivery time
Most orders are delivered in 3 to 7 working days after dispatch. Remote areas can take longer.

## Charges
A flat shipping fee and a small platform fee are shown at checkout before you pay. Free shipping may apply above a minimum order value, shown in the app.

## Tracking
Once your order ships you get the courier name and tracking link in the app under My Orders.

## Delivery problems
If your order is delayed, damaged or missing, contact us through Help & Support.
`,
  },
  about: {
    slug: 'about',
    title: 'About Thara Boutique',
    body: `${DRAFT_NOTICE}

Thara Boutique brings beauty products and salon and beauty services together in one app. Shop products, book appointments with trusted providers, and pay securely online.

Add your story, address and registered business details here before launch.
`,
  },
};

export const DEFAULT_FAQ: Array<{ q: string; a: string }> = [
  { q: 'How do I track my order?', a: 'Open Account, My Orders and tap your order to see its latest status and tracking link.' },
  { q: 'Can I cancel a booking?', a: 'Yes, from Services Booked, open the booking and choose Cancel, if the appointment has not started.' },
  { q: 'Which payment methods are supported?', a: 'Online payment through Razorpay (UPI, cards, net banking). Cash on delivery is not available.' },
  { q: 'How do I return an item?', a: 'Within 7 days of delivery, open the order in My Orders and tap Request return.' },
  { q: 'How do I delete my account?', a: 'Account, Delete account. You can also use the Delete account page on our website.' },
];
