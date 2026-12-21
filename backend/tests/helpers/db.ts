import { prisma } from '../../src/config/prisma';
import { signToken } from '../../src/utils/jwt';
import { generateOrderNumber } from '../../src/utils/helpers';

/** Empty every table (test database only; guarded in tests/setup.ts). */
export async function resetDb() {
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (rows.length === 0) return;
  const list = rows.map((r) => `"public"."${r.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}

let seq = 0;
const uid = () => `${Date.now()}${++seq}`;

/** 'admin' is the old name for the owner account, still used by earlier tests. */
export async function createUser(as: 'user' | 'admin' | 'owner' | 'manager' | 'staff' = 'user') {
  const role = as === 'admin' ? 'owner' : as;
  const n = uid();
  const user = await prisma.user.create({
    data: { name: `Test ${n}`, email: `u${n}@test.local`, phone: '9876543210', passwordHash: 'x', role },
  });
  const token = signToken({ userId: user.id, role: user.role });
  return { user, token, auth: { Authorization: `Bearer ${token}` } };
}

export async function createPaidOrder(userId: string, overrides: Record<string, unknown> = {}) {
  return prisma.order.create({
    data: {
      userId,
      orderNumber: generateOrderNumber(),
      status: 'confirmed',
      paymentStatus: 'paid',
      paymentTxnId: 'order_rzp_1',
      paymentRef: 'pay_1',
      paidAt: new Date(),
      totalAmount: 1180,
      ...overrides,
    },
  });
}

export async function createBooking(userId: string, overrides: Record<string, unknown> = {}) {
  const n = uid();
  const category = await prisma.serviceCategory.create({ data: { name: `Cat ${n}`, slug: `cat-${n}` } });
  const provider = await prisma.serviceProvider.create({
    data: { categoryId: category.id, name: `Provider ${n}`, slug: `prov-${n}`, priceFrom: 1000 },
  });
  const pkg = await prisma.servicePackage.create({
    data: { providerId: provider.id, name: `Package ${n}`, priceMin: 1000 },
  });
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 3);
  return prisma.booking.create({
    data: {
      userId,
      bookingNumber: `BK-${n}`,
      providerId: provider.id,
      packageId: pkg.id,
      bookingDate: new Date(tomorrow.toISOString().slice(0, 10)),
      bookingTime: '10:00 AM',
      totalAmount: 1000,
      paymentTxnId: 'order_rzp_b1',
      ...overrides,
    },
  });
}

export async function createProduct(price = 500, overrides: Record<string, unknown> = {}) {
  const n = uid();
  const category = await prisma.productCategory.create({ data: { name: `PCat ${n}`, slug: `pcat-${n}` } });
  return prisma.product.create({
    data: {
      categoryId: category.id,
      name: `Product ${n}`,
      slug: `prod-${n}`,
      price,
      stockQuantity: 100,
      stockStatus: 'in_stock',
      ...overrides,
    },
  });
}

export async function addAddress(userId: string) {
  return prisma.address.create({
    data: { userId, line1: '1 Test Street', city: 'Chennai', state: 'Tamil Nadu', pincode: '600001', isDefault: true },
  });
}

/** Puts `qty` of a product in the user's cart (creating the cart if needed). */
export async function fillCart(userId: string, productId: string, qty = 1) {
  const cart = await prisma.cart.upsert({ where: { userId }, update: {}, create: { userId } });
  await prisma.cartItem.create({
    data: { cartId: cart.id, productId, cartLineKey: `${productId}:default`, quantity: qty },
  });
  return cart;
}

export async function createCoupon(overrides: Record<string, unknown> = {}) {
  return prisma.coupon.create({
    data: { code: `SAVE${uid()}`, discountType: 'fixed', discountValue: 50, ...overrides },
  });
}

export async function createVariantProduct(price = 500, stockQuantity = 5) {
  const product = await createProduct(price, { hasVariants: true });
  const variant = await prisma.productVariant.create({
    data: { productId: product.id, price, stockQuantity, stockStatus: stockQuantity > 0 ? 'in_stock' : 'out_of_stock' },
  });
  return { product, variant };
}
