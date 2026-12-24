import type { Prisma } from '@prisma/client';
import { AppError } from '../../errors/AppError';
import { prisma } from '../../config/prisma';
import { markAssetsAttached } from '../media/media.service';

export const REVIEW_EDIT_WINDOW_MS = 30 * 24 * 3600_000;
export const REVIEW_MAX_PHOTOS = 3;

type Db = Prisma.TransactionClient;

const reviewInclude = {
  user: { select: { name: true } },
  images: { orderBy: { sortOrder: 'asc' as const } },
} satisfies Prisma.ReviewInclude;

type ReviewRow = Prisma.ReviewGetPayload<{ include: typeof reviewInclude }>;

function serializeReview(review: ReviewRow) {
  return {
    id: review.id,
    userId: review.userId,
    targetType: review.targetType,
    productId: review.productId,
    providerId: review.providerId,
    orderId: review.orderId,
    bookingId: review.bookingId,
    rating: review.rating,
    comment: review.comment,
    status: review.status,
    photos: review.images.map((image) => image.url),
    authorName: review.user?.name ?? 'Customer',
    createdAt: review.createdAt.toISOString(),
    updatedAt: review.updatedAt.toISOString(),
  };
}

/**
 * The one place that recalculates a product's or provider's rating and review count. Hidden reviews do not count.
 * Call it inside the same transaction as every create, edit, delete and hide/restore.
 */
export async function recalculateRating(
  db: Db,
  target: { productId?: string | null; providerId?: string | null }
): Promise<void> {
  if (target.productId) {
    const stats = await db.review.aggregate({
      where: { productId: target.productId, targetType: 'product', status: 'visible' },
      _avg: { rating: true },
      _count: { rating: true },
    });
    await db.product.update({
      where: { id: target.productId },
      data: { ratingAverage: stats._avg.rating === null ? null : Math.round(stats._avg.rating * 10) / 10, reviewCount: stats._count.rating },
    });
  }
  if (target.providerId) {
    const stats = await db.review.aggregate({
      where: { providerId: target.providerId, targetType: 'service', status: 'visible' },
      _avg: { rating: true },
      _count: { rating: true },
    });
    await db.serviceProvider.update({
      where: { id: target.providerId },
      data: { rating: stats._avg.rating === null ? null : Math.round(stats._avg.rating * 10) / 10, reviewCount: stats._count.rating },
    });
  }
}

async function validatePhotos(userId: string, urls: string[] | undefined): Promise<string[]> {
  const unique = [...new Set(urls ?? [])];
  if (!unique.length) return [];
  if (unique.length > REVIEW_MAX_PHOTOS) throw AppError.badRequest(`You can add up to ${REVIEW_MAX_PHOTOS} photos`);
  // Only images this customer uploaded for a review: we never trust a URL sent by the client.
  const assets = await prisma.mediaAsset.findMany({
    where: { url: { in: unique }, uploadedBy: userId, purpose: 'review', deletedAt: null },
    select: { url: true },
  });
  if (assets.length !== unique.length) throw AppError.badRequest('One of the photos was not uploaded for a review. Please upload it again.');
  return unique;
}

function isUniqueViolation(error: unknown) {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002';
}

export async function createProductReview(
  userId: string,
  input: { productId: string; orderId: string; rating: number; comment?: string; photoUrls?: string[] }
) {
  const orderItem = await prisma.orderItem.findFirst({
    where: { orderId: input.orderId, productId: input.productId, order: { userId, status: 'delivered' } },
    select: { id: true },
  });
  if (!orderItem) throw AppError.badRequest('You can review a product only after the order has been delivered');
  const photos = await validatePhotos(userId, input.photoUrls);

  try {
    const review = await prisma.$transaction(async (tx) => {
      const created = await tx.review.create({
        data: {
          userId,
          targetType: 'product',
          productId: input.productId,
          orderId: input.orderId,
          rating: input.rating,
          comment: input.comment || null,
          images: { create: photos.map((url, sortOrder) => ({ url, sortOrder })) },
        },
        include: reviewInclude,
      });
      await markAssetsAttached(photos, tx);
      await recalculateRating(tx, { productId: input.productId });
      return created;
    });
    return serializeReview(review);
  } catch (error) {
    if (isUniqueViolation(error)) throw AppError.conflict('You have already reviewed this item');
    throw error;
  }
}

export async function createServiceReview(
  userId: string,
  input: { providerId: string; bookingId: string; rating: number; comment?: string; photoUrls?: string[] }
) {
  const booking = await prisma.booking.findFirst({
    where: { id: input.bookingId, userId, providerId: input.providerId, status: 'completed' },
    select: { id: true },
  });
  if (!booking) throw AppError.badRequest('You can review a service only after the booking is completed');
  const photos = await validatePhotos(userId, input.photoUrls);

  try {
    const review = await prisma.$transaction(async (tx) => {
      const created = await tx.review.create({
        data: {
          userId,
          targetType: 'service',
          providerId: input.providerId,
          bookingId: input.bookingId,
          rating: input.rating,
          comment: input.comment || null,
          images: { create: photos.map((url, sortOrder) => ({ url, sortOrder })) },
        },
        include: reviewInclude,
      });
      await markAssetsAttached(photos, tx);
      await recalculateRating(tx, { providerId: input.providerId });
      return created;
    });
    return serializeReview(review);
  } catch (error) {
    if (isUniqueViolation(error)) throw AppError.conflict('You have already reviewed this item');
    throw error;
  }
}

async function loadOwnEditable(userId: string, id: string, now: Date) {
  const review = await prisma.review.findUnique({ where: { id } });
  // Someone else's review looks the same as a missing one.
  if (!review || review.userId !== userId) throw AppError.notFound('Review not found');
  if (now.getTime() - review.createdAt.getTime() > REVIEW_EDIT_WINDOW_MS) {
    throw AppError.badRequest('Reviews can be changed or deleted only within 30 days');
  }
  return review;
}

export async function updateReview(
  userId: string,
  id: string,
  input: { rating?: number; comment?: string; photoUrls?: string[] },
  now = new Date()
) {
  const existing = await loadOwnEditable(userId, id, now);
  const photos = input.photoUrls === undefined ? undefined : await validatePhotos(userId, input.photoUrls);

  const review = await prisma.$transaction(async (tx) => {
    if (photos) await tx.reviewImage.deleteMany({ where: { reviewId: id } });
    const updated = await tx.review.update({
      where: { id },
      data: {
        ...(input.rating !== undefined ? { rating: input.rating } : {}),
        ...(input.comment !== undefined ? { comment: input.comment || null } : {}),
        ...(photos ? { images: { create: photos.map((url, sortOrder) => ({ url, sortOrder })) } } : {}),
      },
      include: reviewInclude,
    });
    if (photos) await markAssetsAttached(photos, tx);
    await recalculateRating(tx, { productId: existing.productId, providerId: existing.providerId });
    return updated;
  });
  return serializeReview(review);
}

export async function deleteReview(userId: string, id: string, now = new Date()) {
  const existing = await loadOwnEditable(userId, id, now);
  await prisma.$transaction(async (tx) => {
    await tx.review.delete({ where: { id } });
    await recalculateRating(tx, { productId: existing.productId, providerId: existing.providerId });
  });
}

export async function reportReview(userId: string, id: string, reason?: string) {
  const review = await prisma.review.findUnique({ where: { id }, select: { id: true, userId: true, status: true } });
  if (!review || review.status !== 'visible') throw AppError.notFound('Review not found');
  if (review.userId === userId) throw AppError.badRequest('You cannot report your own review');
  try {
    await prisma.reviewReport.create({ data: { reviewId: id, userId, reason: reason || null } });
  } catch (error) {
    if (isUniqueViolation(error)) throw AppError.conflict('You have already reported this review');
    throw error;
  }
}

/** The signed-in customer's reviews, so the app can show "Rate" or "Edit" on each order item and booking. */
export async function listMyReviews(userId: string) {
  const reviews = await prisma.review.findMany({
    where: { userId },
    include: reviewInclude,
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  return reviews.map((review) => ({
    ...serializeReview(review),
    editableUntil: new Date(review.createdAt.getTime() + REVIEW_EDIT_WINDOW_MS).toISOString(),
  }));
}

export async function listProductReviews(productId: string) {
  const reviews = await prisma.review.findMany({
    where: { productId, targetType: 'product', status: 'visible' },
    include: reviewInclude,
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return reviews.map(serializeReview);
}

export async function listProviderReviews(providerId: string) {
  const reviews = await prisma.review.findMany({
    where: { providerId, targetType: 'service', status: 'visible' },
    include: reviewInclude,
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return reviews.map(serializeReview);
}

// ---------- Admin ----------

export async function listAdminReviews(
  filter: 'all' | 'reported' | 'hidden',
  page: number,
  pageSize: number,
  search?: string
) {
  const filterWhere: Prisma.ReviewWhereInput =
    filter === 'reported' ? { reports: { some: {} } } : filter === 'hidden' ? { status: 'hidden' } : {};
  const where: Prisma.ReviewWhereInput = search
    ? {
        AND: [
          filterWhere,
          {
            OR: [
              { comment: { contains: search, mode: 'insensitive' } },
              { product: { name: { contains: search, mode: 'insensitive' } } },
              { provider: { name: { contains: search, mode: 'insensitive' } } },
              { user: { name: { contains: search, mode: 'insensitive' } } },
            ],
          },
        ],
      }
    : filterWhere;
  const [rows, total] = await Promise.all([
    prisma.review.findMany({
      where,
      include: {
        ...reviewInclude,
        product: { select: { name: true } },
        provider: { select: { name: true } },
        _count: { select: { reports: true } },
      },
      orderBy: [{ createdAt: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.review.count({ where }),
  ]);
  return {
    total,
    page,
    pageSize,
    items: rows.map((row) => ({
      ...serializeReview(row),
      targetName: row.product?.name ?? row.provider?.name ?? '',
      reportCount: row._count.reports,
    })),
  };
}

async function setStatus(id: string, status: 'visible' | 'hidden') {
  const review = await prisma.review.findUnique({ where: { id } });
  if (!review) throw AppError.notFound('Review not found');
  await prisma.$transaction(async (tx) => {
    await tx.review.update({ where: { id }, data: { status } });
    await recalculateRating(tx, { productId: review.productId, providerId: review.providerId });
  });
}

export const hideReview = (id: string) => setStatus(id, 'hidden');
export const restoreReview = (id: string) => setStatus(id, 'visible');
