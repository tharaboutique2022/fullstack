/** Couriers the admin picks from most often. The tracking link is built for these; anything else needs a link typed in. */
const COURIER_TRACKING_URLS: ReadonlyArray<{ match: RegExp; build: (number: string) => string }> = [
  { match: /delhivery/i, build: (n) => `https://www.delhivery.com/track-v2/package/${encodeURIComponent(n)}` },
  { match: /blue\s*dart/i, build: (n) => `https://www.bluedart.com/tracking?trackfor=${encodeURIComponent(n)}` },
  { match: /dtdc/i, build: (n) => `https://www.dtdc.in/tracking/shipment-tracking.asp?strCnno=${encodeURIComponent(n)}` },
  { match: /india\s*post|speed\s*post/i, build: (n) => `https://www.indiapost.gov.in/_layouts/15/dop.portal.tracking/trackconsignment.aspx?consignmentno=${encodeURIComponent(n)}` },
  { match: /xpress\s*bees/i, build: (n) => `https://www.xpressbees.com/shipment/tracking?awbNo=${encodeURIComponent(n)}` },
  { match: /ecom\s*express/i, build: (n) => `https://ecomexpress.in/tracking/?awb_field=${encodeURIComponent(n)}` },
];

/** The tracking link for a known courier, or null when we do not know that courier. */
export function buildTrackingUrl(courierName: string | null | undefined, trackingNumber: string | null | undefined): string | null {
  const courier = courierName?.trim();
  const number = trackingNumber?.trim();
  if (!courier || !number) return null;
  const known = COURIER_TRACKING_URLS.find((entry) => entry.match.test(courier));
  return known ? known.build(number) : null;
}

/** True only for http(s) links, so a "javascript:" or "file:" URL typed into the admin can never reach a customer's phone. */
export function isSafeTrackingUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}
