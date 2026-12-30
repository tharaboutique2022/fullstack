export type UserRole = 'user' | 'owner' | 'manager' | 'staff';
export type StockStatus = 'in_stock' | 'out_of_stock';
export type OrderStatus = 'pending' | 'confirmed' | 'processing' | 'shipped' | 'delivered' | 'cancelled';
export type BookingStatus = 'pending' | 'confirmed' | 'completed' | 'cancelled' | 'no_show';
export type PaymentMethod = 'cod' | 'online';
export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded';
export type NotificationType = 'order' | 'booking' | 'payment' | 'general' | 'return' | 'review' | 'reminder';

/** Push preferences (in-app notifications are always saved). Defaults: orders and bookings on, offers off. */
export interface NotificationPreferences {
  orders: boolean;
  bookings: boolean;
  offers: boolean;
}

export interface RegisterDeviceInput {
  token: string;
  platform: 'ios' | 'android';
  deviceName?: string | null;
}
export type ReviewTargetType = 'product' | 'service';
export type ReviewStatus = 'visible' | 'hidden';

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'BAD_REQUEST'
  | 'TOO_MANY_REQUESTS'
  | 'INTERNAL_ERROR';

export interface ApiMeta {
  timestamp: string;
  requestId?: string;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ApiSuccessResponse<T = unknown> {
  success: true;
  message: string;
  data: T;
  meta?: ApiMeta & {
    pagination?: PaginationMeta;
  };
}

export interface ApiErrorBody {
  code: ErrorCode;
  message: string;
  details?: Record<string, string[]>;
}

export interface ApiErrorResponse {
  success: false;
  error: ApiErrorBody;
  meta?: ApiMeta;
}

export type ApiResponse<T = unknown> = ApiSuccessResponse<T> | ApiErrorResponse;

export interface User {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  phoneVerifiedAt?: string | null;
  role: UserRole;
  createdAt: string;
  updatedAt?: string;
}

export interface UserSummary {
  id: string;
  name: string;
  email: string;
  phone: string | null;
}

export interface AuthPayload {
  user: User;
  /** Short-lived access token (30 minutes). */
  token: string;
  /** Single-use refresh token; swap it at POST /api/auth/refresh for a new pair. */
  refreshToken: string;
}

export type ProductCategoryKind = 'department' | 'group' | 'brand' | 'leaf';

export interface ProductCategory {
  id: string;
  parentId: string | null;
  kind: ProductCategoryKind;
  name: string;
  slug: string;
  imageUrl: string | null;
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  parent?: ProductCategory | null;
  children?: ProductCategory[];
}

export interface ProductImage {
  id: string;
  /** null for images entered as a plain URL (including older seed data) */
  mediaId: string | null;
  url: string;
  sortOrder: number;
}

export type MediaPurpose = 'product' | 'category' | 'variant' | 'provider' | 'package' | 'review' | 'return' | 'banner';

/** Response of POST /api/admin/media and POST /api/media. */
export interface MediaAsset {
  id: string;
  url: string;
  width: number;
  height: number;
  bytes: number;
  purpose: MediaPurpose;
}

export interface Product {
  id: string;
  categoryId: string;
  brand: string | null;
  name: string;
  slug: string;
  description: string | null;
  price: string;
  priceFrom: string;
  /** Cover image: always the first gallery image. */
  imageUrl: string | null;
  images?: ProductImage[];
  stockStatus: StockStatus;
  stockQuantity: number;
  lowStockThreshold: number;
  isActive: boolean;
  hasVariants: boolean;
  ratingAverage?: number | null;
  reviewCount?: number;
  createdAt: string;
  updatedAt: string;
  category?: ProductCategory;
  options?: ProductOption[];
  variants?: ProductVariant[];
}

export interface ProductOption {
  id: string;
  productId: string;
  name: string;
  position: number;
  values: ProductOptionValue[];
}

export interface ProductOptionValue {
  id: string;
  optionId: string;
  value: string;
  imageUrl: string | null;
  position: number;
}

export interface ProductVariant {
  id: string;
  productId: string;
  sku: string | null;
  price: string;
  stockStatus: StockStatus;
  stockQuantity: number;
  lowStockThreshold: number;
  imageUrl: string | null;
  isActive: boolean;
  title: string;
  optionValueIds: string[];
  selections: Array<{
    optionId: string;
    optionName: string;
    valueId: string;
    value: string;
    imageUrl: string | null;
  }>;
}

export interface ServiceCategory {
  id: string;
  name: string;
  slug: string;
  subtitle: string | null;
  imageUrl: string | null;
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface ServicePackageImage {
  id: string;
  packageId: string;
  imageUrl: string;
  sortOrder: number;
}

export interface ServiceProviderImage {
  id: string;
  providerId: string;
  imageUrl: string;
  sortOrder: number;
}

export interface ServiceProviderTimeSlot {
  id: string;
  providerId: string;
  slotTime: string;
  sortOrder: number;
  isActive: boolean;
}

export interface ServicePackage {
  id: string;
  providerId: string;
  name: string;
  description: string | null;
  priceMin: string;
  priceMax: string | null;
  durationMinutes: number;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  gallery?: ServicePackageImage[];
}

export interface ServiceProvider {
  id: string;
  categoryId: string;
  name: string;
  slug: string;
  tagline: string | null;
  description: string | null;
  imageUrl: string | null;
  location: string | null;
  distanceKm: string | null;
  rating: string | null;
  reviewCount: number;
  audienceTag: string | null;
  tags: string[];
  priceFrom: string;
  isActive: boolean;
  sortOrder: number;
  slotCapacity?: number;
  weeklyOffDays?: number[];
  leadTimeMinutes?: number;
  maxAdvanceDays?: number;
  /** Admin-only; never sent to customers. */
  contactEmail?: string | null;
  contactPhone?: string | null;
  createdAt: string;
  updatedAt: string;
  category?: ServiceCategory;
  packages?: ServicePackage[];
  gallery?: ServiceProviderImage[];
  timeSlots?: ServiceProviderTimeSlot[];
}

/** @deprecated Use ServiceProvider */
export type Service = ServiceProvider;

export interface ServicePackageInput {
  name: string;
  description?: string | null;
  priceMin: number;
  priceMax?: number | null;
  durationMinutes?: number;
  sortOrder?: number;
  isActive?: boolean;
  gallery?: string[];
}

export interface ServiceProviderInput {
  categoryId: string;
  name: string;
  slug?: string;
  tagline?: string | null;
  description?: string | null;
  imageUrl?: string | null;
  location?: string | null;
  distanceKm?: number | null;
  rating?: number | null;
  reviewCount?: number;
  audienceTag?: string | null;
  tags?: string[];
  priceFrom: number;
  isActive?: boolean;
  sortOrder?: number;
  gallery?: string[];
  timeSlots?: string[];
  slotCapacity?: number;
  weeklyOffDays?: number[];
  leadTimeMinutes?: number;
  maxAdvanceDays?: number;
  /** Admin-only; never sent to customers. */
  contactEmail?: string | null;
  contactPhone?: string | null;
  packages?: ServicePackageInput[];
}

export interface SlotAvailability {
  time: string;
  available: boolean;
  remaining: number;
}

export interface DayAvailability {
  date: string;
  closedReason: string | null;
  slots: SlotAvailability[];
}

export interface MonthAvailability {
  month: string;
  days: { date: string; available: number }[];
}

export interface BlockedDate {
  id: string;
  date: string;
  reason: string | null;
}

export interface CreateBookingInput {
  providerId: string;
  packageId: string;
  bookingDate: string;
  bookingTime: string;
  contactPhone: string;
  alternatePhone?: string;
  notes?: string;
}

export interface BookingPackageSummary {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
}

export interface BookingProviderSummary {
  id: string;
  name: string;
  slug: string;
  imageUrl: string | null;
  location: string | null;
}

export interface Booking {
  id: string;
  userId: string;
  bookingNumber: string;
  providerId: string;
  packageId: string;
  bookingDate: string;
  bookingTime: string;
  totalAmount: string;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  paymentTxnId: string | null;
  paymentRef: string | null;
  paidAt: string | null;
  refundId: string | null;
  refundedAt: string | null;
  refundError: string | null;
  refundAmount: string | null;
  refundedTotal: string;
  status: BookingStatus;
  contactPhone: string | null;
  alternatePhone: string | null;
  cancelReason: string | null;
  notes: string | null;
  /** Whether the customer may cancel / reschedule in the app (active and at least `changeNoticeHours` ahead). */
  canCancel: boolean;
  canReschedule: boolean;
  rescheduleCount: number;
  changeNoticeHours: number;
  createdAt: string;
  updatedAt: string;
  provider?: BookingProviderSummary;
  package?: BookingPackageSummary;
  user?: UserSummary;
}

export interface PaginatedResult<T> {
  items: T[];
  pagination: PaginationMeta;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface ForgotPasswordInput {
  email: string;
}

export interface ResetPasswordInput {
  email: string;
  otp: string;
  password: string;
}

export interface ForgotPasswordResponse {
  message: string;
  devOtp?: string;
}

export interface OtpRequestResponse {
  message: string;
  resendAfterSeconds: number;
  /** Development console SMS provider only. */
  devOtp?: string;
}

export interface OtpVerifyInput {
  phone: string;
  code: string;
  /** Required only when the number has no account yet. */
  name?: string;
  email?: string;
}

export type OtpVerifyResult = ({ status: 'ok' } & AuthPayload) | { status: 'profile_required' };

/** MSG91 widget sign-in: `name` and `email` only when the server asked for them (`profile_required`). */
export interface WidgetLoginInput {
  accessToken: string;
  name?: string;
  email?: string;
}

export interface RegisterInput {
  name: string;
  email: string;
  phone?: string;
  password: string;
}

export interface CategoryInput {
  name: string;
  slug?: string;
  parentId?: string | null;
  kind?: ProductCategoryKind;
  subtitle?: string | null;
  imageUrl?: string | null;
  isActive?: boolean;
  sortOrder?: number;
}

/** One gallery entry: an uploaded image by id, or a manually entered URL. */
export type ProductImageInput = { mediaId: string; url?: undefined } | { url: string; mediaId?: undefined };

export interface ProductInput {
  images?: ProductImageInput[];
  categoryId: string;
  brand?: string | null;
  name: string;
  slug?: string;
  description?: string | null;
  price: number;
  imageUrl?: string | null;
  /** Source of truth for stock; stockStatus is derived from it on the server. */
  stockQuantity?: number;
  /** What the editor saw; an update is refused (409) if the stock has changed since. */
  expectedStockQuantity?: number;
  lowStockThreshold?: number;
  isActive?: boolean;
  hasVariants?: boolean;
  options?: ProductOptionInput[];
  variants?: ProductVariantInput[];
}

export interface ProductOptionValueInput {
  value: string;
  imageUrl?: string | null;
}

export interface ProductOptionInput {
  name: string;
  values: ProductOptionValueInput[];
}

export interface ProductVariantInput {
  optionValues: string[];
  price: number;
  stockQuantity?: number;
  expectedStockQuantity?: number;
  lowStockThreshold?: number;
  sku?: string | null;
  imageUrl?: string | null;
  isActive?: boolean;
}

export interface ServiceInput {
  categoryId: string;
  name: string;
  slug?: string;
  description?: string | null;
  price: number;
  durationMinutes?: number;
  imageUrl?: string | null;
  isActive?: boolean;
}

/** @deprecated Use ServiceProviderInput */
export type LegacyServiceInput = ServiceInput;

export interface HealthData {
  status: 'ok';
}

export interface CartProductSummary {
  id: string;
  name: string;
  slug: string;
  imageUrl: string | null;
  hasVariants: boolean;
  ratingAverage?: number | null;
  reviewCount?: number;
}

export interface CartVariantSummary {
  id: string;
  title: string;
  price: string;
  stockStatus: StockStatus;
  imageUrl: string | null;
  sku: string | null;
}

export interface CartItem {
  id: string;
  productId: string;
  variantId: string | null;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
  isAvailable: boolean;
  /** Units currently in stock for this line (product or variant). */
  availableQuantity: number;
  lowStockThreshold: number;
  imageUrl: string | null;
  product: CartProductSummary;
  variant: CartVariantSummary | null;
}

export interface Cart {
  id: string;
  userId: string;
  itemCount: number;
  subtotal: string;
  items: CartItem[];
  updatedAt: string;
}

export interface AddCartItemInput {
  productId: string;
  variantId?: string | null;
  quantity?: number;
}

export interface UpdateCartItemInput {
  quantity: number;
}

export interface OrderItem {
  id: string;
  orderId: string;
  productId: string;
  variantId: string | null;
  quantity: number;
  priceAtOrder: string;
  productName: string;
  variantTitle: string | null;
  imageUrl?: string | null;
}

export type OrderEventType =
  | 'created'
  | 'paid'
  | 'status_changed'
  | 'tracking_added'
  | 'cancelled'
  | 'expired'
  | 'refunded'
  | 'note';

export type OrderEventActor = 'customer' | 'admin' | 'system';

export interface OrderEvent {
  id: string;
  type: OrderEventType;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus | null;
  note: string | null;
  actor: OrderEventActor;
  customerVisible: boolean;
  createdAt: string;
  /** Admin responses only. */
  actorId?: string | null;
}

export interface Order {
  id: string;
  userId: string;
  orderNumber: string;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  paymentTxnId: string | null;
  paymentRef: string | null;
  paidAt: string | null;
  refundId: string | null;
  refundedAt: string | null;
  refundError: string | null;
  refundAmount: string | null;
  /** Running total refunded so far (a return can refund part of an order). */
  refundedTotal: string;
  couponCode: string | null;
  /** The courier's tracking (consignment) number. */
  trackingId: string | null;
  courierName: string | null;
  trackingUrl: string | null;
  shippedAt: string | null;
  deliveredAt: string | null;
  /** Oldest first. Customers only get the events meant for them; admins get all of them. */
  events: OrderEvent[];
  totalAmount: string;
  subtotal: string;
  platformFee: string;
  shippingCharge: string;
  discount: string;
  shippingAddress: string | null;
  contactPhone: string | null;
  cancelReason: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  items: OrderItem[];
  user?: UserSummary;
}

export interface CheckoutQuote {
  subtotal: string;
  platformFee: string;
  shippingCharge: string;
  discount: string;
  totalAmount: string;
  couponCode?: string | null;
}

export interface CreateOrderInput {
  notes?: string;
  shippingOption?: 'standard';
  addressId?: string;
  contactPhone: string;
  paymentMethod: 'online';
  couponCode?: string;
}

export interface PaymentInitResponse {
  gateway: 'razorpay';
  entityType: 'order' | 'booking';
  entityId: string;
  keyId: string;
  razorpayOrderId: string;
  amount: number;
  currency: 'INR';
  name: string;
  description: string;
  callbackUrl: string;
  prefill: {
    name: string;
    email: string;
    contact: string;
  };
}

export interface VerifyPaymentInput {
  orderId?: string;
  bookingId?: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}

export interface CreateOrderResponse {
  order: Order;
  payment: PaymentInitResponse | null;
  paymentError?: string;
}

export interface CancelOrderInput {
  reason: string;
}

export interface CancelBookingInput {
  reason: string;
}

export interface UpdateOrderStatusInput {
  status: OrderStatus;
  /** Tracking number. Moving to `shipped` needs this and `courierName` (sent now or already saved). */
  trackingId?: string | null;
  courierName?: string | null;
  /** Optional; built automatically for well-known couriers. Must be an http(s) link. */
  trackingUrl?: string | null;
  /** Optional note stored on the status event. */
  note?: string | null;
}

export interface AddOrderNoteInput {
  note: string;
  /** Show the note on the customer's timeline. Default false (internal). */
  visibleToCustomer?: boolean;
}

export interface UpdateBookingStatusInput {
  status: BookingStatus;
}

export interface UpdateProfileInput {
  name?: string;
  phone?: string | null;
}

export interface Address {
  id: string;
  userId: string;
  label: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  pincode: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AddressInput {
  label?: string;
  line1: string;
  line2?: string | null;
  city: string;
  state: string;
  pincode: string;
  isDefault?: boolean;
}

export interface Review {
  id: string;
  userId: string;
  targetType: ReviewTargetType;
  productId: string | null;
  providerId: string | null;
  orderId: string | null;
  bookingId: string | null;
  rating: number;
  comment: string | null;
  authorName: string;
  status: ReviewStatus;
  photos: string[];
  updatedAt: string;
  /** Only on "my reviews": last moment the customer may edit or delete it. */
  editableUntil?: string;
  createdAt: string;
}

export interface CreateProductReviewInput {
  productId: string;
  orderId: string;
  rating: number;
  comment?: string;
  photoUrls?: string[];
}

export interface CreateServiceReviewInput {
  providerId: string;
  bookingId: string;
  rating: number;
  comment?: string;
  photoUrls?: string[];
}

export interface WishlistItem {
  id: string;
  productId: string;
  createdAt: string;
  product: Product;
}

export interface Coupon {
  id: string;
  code: string;
  description: string | null;
  discountType: 'percent' | 'fixed';
  discountValue: string;
  minOrderAmount: string;
  maxUses: number | null;
  perUserLimit: number;
  usedCount: number;
  expiresAt: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CouponValidationResult {
  code: string;
  description: string | null;
  discountType: 'percent' | 'fixed';
  discountValue: string;
  discountAmount: string;
}

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  entityType: string | null;
  entityId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface CustomerSummary {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  createdAt: string;
  orderCount: number;
  bookingCount: number;
}

export interface ChangePasswordInput {
  currentPassword: string;
  newPassword: string;
}

export interface RescheduleBookingInput {
  bookingDate: string;
  bookingTime: string;
}

export interface UpdateBookingPaymentInput {
  paymentStatus: PaymentStatus;
  totalAmount?: number;
  notes?: string | null;
}

export interface CreateBookingResponse {
  booking: Booking;
  payment: PaymentInitResponse | null;
  paymentError?: string;
}

export interface MergeCartInput {
  items: Array<{ productId: string; variantId?: string | null; quantity: number }>;
}

export interface UpdateReviewInput {
  rating?: number;
  comment?: string;
  photoUrls?: string[];
}

export interface AdminReview extends Review {
  targetName: string;
  reportCount: number;
}

export interface AdminReviewList {
  total: number;
  page: number;
  pageSize: number;
  items: AdminReview[];
}

// ---- Settings, content pages and app config (Phase 4) ----

export interface FaqItem {
  q: string;
  a: string;
}

export interface PublicSettings {
  supportEmail: string;
  supportPhone: string;
  supportWhatsapp: string;
  supportHours: string;
  flatShippingFee: string;
  platformFee: string;
  /** Empty string = no free-shipping threshold. */
  freeShippingAbove: string;
  faq: FaqItem[];
  pages: Array<{ slug: string; title: string }>;
}

export interface ContentPageView {
  slug: string;
  title: string;
  body: string;
  updatedAt: string | null;
  /** True while the owner has not saved their own text yet (still the built-in draft). */
  isDraftDefault: boolean;
}

export interface AdminSettingsResponse {
  settings: Record<string, string>;
  defaults: Record<string, string>;
}

export interface InvoiceSummary {
  id: string;
  number: string;
  kind: 'invoice' | 'credit_note';
  /** False means a plain receipt (no GSTIN configured when it was issued). */
  taxInvoice: boolean;
  orderId: string;
  issuedAt: string;
  amount: string;
}
