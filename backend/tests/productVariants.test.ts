import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { createPaidOrder, createProduct, createUser, resetDb } from './helpers/db';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const options = [
  { name: 'Size', values: [{ value: 'S' }, { value: 'M' }] },
  { name: 'Color', values: [{ value: 'Red' }] },
];
const variant = (size: string, stockQuantity?: number) => ({ optionValues: [size, 'Red'], price: 500, stockQuantity });

async function setup() {
  const owner = await createUser('owner');
  const base = await createProduct(500);
  const save = (body: object) => request(app).put(`/api/admin/products/${base.id}`).set(owner.auth).send(body);
  const res = await save({ hasVariants: true, options, variants: [variant('S', 0), variant('M', 3)] });
  expect(res.status).toBe(200);
  const ids = Object.fromEntries(
    res.body.data.variants.map((v: { id: string; title: string }) => [v.title, v.id])
  ) as Record<string, string>;
  return { owner, product: base, save, ids };
}

/** An order and a cart line that hold the variant. */
async function useVariant(productId: string, variantId: string) {
  const { user } = await createUser();
  const order = await createPaidOrder(user.id);
  await prisma.orderItem.create({
    data: { orderId: order.id, productId, variantId, quantity: 1, priceAtOrder: 500, productName: 'P' },
  });
  const cart = await prisma.cart.create({ data: { userId: user.id } });
  await prisma.cartItem.create({
    data: { cartId: cart.id, productId, variantId, cartLineKey: `${productId}:${variantId}`, quantity: 1 },
  });
}

describe('saving a variant product', () => {
  it('restocks an ordered variant in place, with options not in alphabetical order', async () => {
    const { product, save, ids } = await setup();
    expect(Object.keys(ids).sort()).toEqual(['M / Red', 'S / Red']);
    await useVariant(product.id, ids['S / Red']);

    const res = await save({ hasVariants: true, options, variants: [variant('S', 7), variant('M')] });

    expect(res.status).toBe(200);
    const rows = await prisma.productVariant.findMany({ where: { productId: product.id } });
    expect(rows.find((r) => r.id === ids['S / Red'])?.stockQuantity).toBe(7);
    expect(rows.find((r) => r.id === ids['M / Red'])?.stockQuantity).toBe(3); // omitted: unchanged
    expect(await prisma.cartItem.count()).toBe(1);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(10);
    const log = await prisma.stockAdjustment.findFirst({ where: { variantId: ids['S / Red'] } });
    expect(log).toMatchObject({ change: 7, quantityAfter: 7, reason: 'edit' });
  });

  it('hides a removed variant that was ordered, keeps the order link and clears it from carts', async () => {
    const { product, save, ids } = await setup();
    await useVariant(product.id, ids['S / Red']);

    const res = await save({
      hasVariants: true,
      options: [{ name: 'Size', values: [{ value: 'M' }] }, options[1]],
      variants: [variant('M', 3)],
    });

    expect(res.status).toBe(200);
    expect(res.body.data.variants.map((v: { id: string }) => v.id)).toEqual([ids['M / Red']]);
    expect(await prisma.orderItem.count({ where: { variantId: ids['S / Red'] } })).toBe(1);
    expect(await prisma.cartItem.count()).toBe(0);
  });

  it('keeps the product total in step with adjustments and does not keep it when variants go', async () => {
    const { owner, product, save, ids } = await setup();
    const total = async () => (await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity;
    const adjust = await request(app)
      .post('/api/admin/inventory/adjust')
      .set(owner.auth)
      .send({ productId: product.id, variantId: ids['M / Red'], change: -3, reason: 'damaged' });
    expect(adjust.status).toBeLessThan(300);
    expect(await total()).toBe(0);

    await prisma.product.update({ where: { id: product.id }, data: { stockQuantity: 10 } });
    expect((await save({ hasVariants: false })).status).toBe(200);
    expect(await total()).toBe(0);
  });

  it('refuses a stock edit made against a figure that has changed, and accepts a current one', async () => {
    const { save, ids } = await setup();
    await prisma.productVariant.update({ where: { id: ids['M / Red'] }, data: { stockQuantity: 2 } }); // a sale
    const edit = (expectedStockQuantity: number) =>
      save({ hasVariants: true, options, variants: [variant('S'), { ...variant('M', 8), expectedStockQuantity }] });

    expect((await edit(3)).status).toBe(409);
    expect((await prisma.productVariant.findUniqueOrThrow({ where: { id: ids['M / Red'] } })).stockQuantity).toBe(2);
    expect((await edit(2)).status).toBe(200);
  });

  it('refuses a stale stock edit on a plain product', async () => {
    const owner = await createUser('owner');
    const product = await createProduct(500, { stockQuantity: 5 });
    const res = await request(app)
      .put(`/api/admin/products/${product.id}`)
      .set(owner.auth)
      .send({ stockQuantity: 9, expectedStockQuantity: 8 });
    expect(res.status).toBe(409);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(5);
  });

  it('can switch variants off after an order, and changes nothing when the input is invalid', async () => {
    const { product, save, ids } = await setup();
    await useVariant(product.id, ids['S / Red']);

    const bad = await save({ name: 'Changed', hasVariants: true, options, variants: [variant('XL', 1)] });
    expect(bad.status).toBe(400);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).name).toBe(product.name);

    const res = await save({ hasVariants: false, stockQuantity: 4 });
    expect(res.status).toBe(200);
    expect(res.body.data.variants).toEqual([]);
    expect(res.body.data.stockQuantity).toBe(4);
  });
});
