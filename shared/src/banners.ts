export const BANNER_LINK_TYPES = ['none', 'product', 'category', 'provider', 'coupon'] as const;
export type BannerLinkType = (typeof BANNER_LINK_TYPES)[number];

/** A banner as the app receives it. `linkValue` is an id, or the code for coupons. */
export interface PublicBanner {
  id: string;
  title: string;
  imageUrl: string;
  linkType: BannerLinkType;
  linkValue: string | null;
  /** Category links only. */
  departmentId?: string;
  linkTitle?: string;
}
