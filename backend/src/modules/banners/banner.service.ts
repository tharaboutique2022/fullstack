import type { Banner } from '@prisma/client';
import { addDaysToDateOnly, appointmentStartsAt, type BannerLinkType } from '@ecomm/shared';
import { prisma } from '../../config/prisma';
import { AppError } from '../../errors/AppError';
import { markAssetsAttached } from '../media/media.service';

export interface BannerInput {
  title: string;
  imageUrl: string;
  linkType: BannerLinkType;
  linkValue?: string | null;
  /** India calendar days, both included. */
  startDate?: string | null;
  endDate?: string | null;
  isActive: boolean;
}

const istMidnight = (day: string) => appointmentStartsAt(day, '00:00');
const istDay = (instant: Date) => new Date(instant.getTime() + 330 * 60_000).toISOString().slice(0, 10);

function serializeAdmin(b: Banner) {
  return {
    id: b.id,
    title: b.title,
    imageUrl: b.imageUrl,
    linkType: b.linkType as BannerLinkType,
    linkValue: b.linkValue,
    startDate: b.startsAt ? istDay(b.startsAt) : null,
    endDate: b.endsAt ? istDay(new Date(b.endsAt.getTime() - 1)) : null,
    isActive: b.isActive,
    sortOrder: b.sortOrder,
  };
}

async function checkLink(type: BannerLinkType, value: string | null | undefined): Promise<string | null> {
  if (type === 'none') return null;
  if (!value) throw AppError.badRequest('Choose what the banner links to');
  if (type === 'coupon') {
    const coupon = await prisma.coupon.findUnique({ where: { code: value.toUpperCase() }, select: { code: true } });
    if (!coupon) throw AppError.badRequest('No coupon has that code');
    return coupon.code;
  }
  const where = { where: { id: value }, select: { id: true } };
  const found =
    type === 'product'
      ? await prisma.product.findUnique(where)
      : type === 'category'
        ? await prisma.productCategory.findUnique(where)
        : await prisma.serviceProvider.findUnique(where);
  if (!found) throw AppError.badRequest(`No ${type} has that id`);
  return value;
}

async function toData(input: BannerInput) {
  const startsAt = input.startDate ? istMidnight(input.startDate) : null;
  const endsAt = input.endDate ? istMidnight(addDaysToDateOnly(input.endDate, 1)) : null;
  if (startsAt && endsAt && endsAt <= startsAt) throw AppError.badRequest('The end date is before the start date');
  return {
    title: input.title,
    imageUrl: input.imageUrl,
    linkType: input.linkType,
    linkValue: await checkLink(input.linkType, input.linkValue),
    startsAt,
    endsAt,
    isActive: input.isActive,
  };
}

export async function listAdminBanners() {
  const rows = await prisma.banner.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  return rows.map(serializeAdmin);
}

export async function createBanner(input: BannerInput) {
  const data = await toData(input);
  const last = await prisma.banner.aggregate({ _max: { sortOrder: true } });
  const banner = await prisma.banner.create({ data: { ...data, sortOrder: (last._max.sortOrder ?? -1) + 1 } });
  await markAssetsAttached([banner.imageUrl]);
  return serializeAdmin(banner);
}

export async function updateBanner(id: string, input: BannerInput) {
  if (!(await prisma.banner.findUnique({ where: { id }, select: { id: true } }))) throw AppError.notFound('Banner not found');
  const banner = await prisma.banner.update({ where: { id }, data: await toData(input) });
  await markAssetsAttached([banner.imageUrl]);
  return serializeAdmin(banner);
}

export async function deleteBanner(id: string) {
  const { count } = await prisma.banner.deleteMany({ where: { id } });
  if (!count) throw AppError.notFound('Banner not found');
  return { id };
}

export async function reorderBanners(ids: string[]) {
  await prisma.$transaction(ids.map((id, sortOrder) => prisma.banner.updateMany({ where: { id }, data: { sortOrder } })));
  return listAdminBanners();
}

/** Top-level category of a category, which the app needs to open its screens. */
async function departmentOf(categoryId: string) {
  const find = (id: string) =>
    prisma.productCategory.findUnique({ where: { id }, select: { id: true, name: true, parentId: true } });
  let current = await find(categoryId);
  const name = current?.name ?? '';
  for (let depth = 0; current?.parentId && depth < 6; depth += 1) current = await find(current.parentId);
  return current ? { departmentId: current.id, linkTitle: name } : null;
}

/** What the app shows right now: active banners inside their dates, in the chosen order. */
export async function listPublicBanners(now: Date = new Date()) {
  const rows = await prisma.banner.findMany({
    where: {
      isActive: true,
      AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }],
    },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    take: 20,
  });
  return Promise.all(
    rows.map(async (b) => ({
      id: b.id,
      title: b.title,
      imageUrl: b.imageUrl,
      linkType: b.linkType as BannerLinkType,
      linkValue: b.linkValue,
      ...(b.linkType === 'category' && b.linkValue ? await departmentOf(b.linkValue) : null),
    }))
  );
}
