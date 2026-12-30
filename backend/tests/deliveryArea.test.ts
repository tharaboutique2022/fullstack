import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { addAddress, createProduct, createUser, fillCart, resetDb } from './helpers/db';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const address = (pincode: string) => ({ line1: '1 Test Street', city: 'Town', state: 'Tamil Nadu', pincode });

describe('delivery area', () => {
  it.each([
    ['600001', 201],
    ['641001', 201],
    ['605602', 201],
    ['560001', 400],
    ['605001', 400],
    ['609602', 400],
  ])('saving an address with pincode %s answers %i', async (pincode, status) => {
    const { auth } = await createUser();
    const res = await request(app).post('/api/addresses').set(auth).send(address(pincode));
    expect(res.status).toBe(status);
  });

  it('rejects changing a saved address to a pincode outside the area', async () => {
    const { user, auth } = await createUser();
    const saved = await addAddress(user.id);
    const res = await request(app).put(`/api/addresses/${saved.id}`).set(auth).send({ pincode: '560001' });
    expect(res.status).toBe(400);
  });

  it('rejects an order to an address saved before the limit, keeping the cart and stock', async () => {
    const { user, auth } = await createUser();
    const saved = await addAddress(user.id);
    await prisma.address.update({ where: { id: saved.id }, data: { pincode: '560001' } });
    const product = await createProduct(500);
    await fillCart(user.id, product.id, 1);

    const res = await request(app).post('/api/orders').set(auth).send({ contactPhone: '9876543210', paymentMethod: 'online' });

    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain('Tamil Nadu');
    expect(await prisma.order.count()).toBe(0);
    expect(await prisma.cartItem.count()).toBe(1);
  });

  it('accepts a list typed one per line, and refuses to save one it cannot read', async () => {
    const owner = await createUser('owner');
    const put = (value: string) =>
      request(app).put('/api/admin/settings').set(owner.auth).send({ deliveryPincodePrefixes: value });
    expect((await put('60-64')).status).toBe(400);
    expect((await put('60\n64')).status).toBe(200);
    const res = await request(app).post('/api/addresses').set(owner.auth).send(address('560001'));
    expect(res.status).toBe(400);
  });

  it('follows the admin setting', async () => {
    await prisma.appSetting.create({ data: { key: 'deliveryPincodePrefixes', value: '56' } });
    const { auth } = await createUser();
    const res = await request(app).post('/api/addresses').set(auth).send(address('560001'));
    expect(res.status).toBe(201);
  });
});
