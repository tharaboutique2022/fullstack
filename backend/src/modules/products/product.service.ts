import type { Prisma } from '@prisma/client';
import { AppError } from '../../errors/AppError';
import { prisma } from '../../config/prisma';
import { slugify } from '../../utils/helpers';
import type { CategoryInput, ListCategoriesQuery, PaginationQuery, ProductInput } from '../catalog/catalog.validation';
import {
  buildCategoryProductFilter,
  enrichCategoriesWithDisplayImages,
  getDescendantIds,
  loadCategoryRows,
  serializeCategory,
} from './category.utils';
import {
  productWithVariantsInclude,
  serializeProduct,
  type ProductWithVariants,
} from './product.serializer';
import type { ProductOptionInput, ProductVariantInput } from './variant.utils';
import { deriveStockStatus, recordStockChange, syncProductStockFromVariants } from '../stock/stock.service';
import { getOptionValueText } from './variant.utils';
import { markAssetsAttached } from '../media/media.service';
import { rankProductIds } from './product.search';
import { resolveGallery, syncCoverToGallery, writeGallery } from './product.images';

function productImageUrls(data: Partial<ProductInput>): string[] {
  return [
    data.imageUrl,
    ...(data.options ?? []).flatMap((o) => o.values.map((v) => v.imageUrl)),
    ...(data.variants ?? []).map((v) => v.imageUrl),
  ].filter((u): u is string => Boolean(u));
}

interface ListOptions extends Partial<PaginationQuery> {
  categoryId?: string;
  departmentId?: string;
  search?: string;
  sort?: 'newest' | 'price_asc' | 'price_desc';
  brand?: string;
  stockStatus?: 'in_stock' | 'out_of_stock';
  minPrice?: number;
  maxPrice?: number;
  activeOnly?: boolean;
}

type Tx = Prisma.TransactionClient;

function assertStockUnchanged(current: number, next: number | undefined, expected: number | undefined, label: string) {
  if (next !== undefined && expected !== undefined && current !== expected) {
    throw AppError.conflict(
      `Stock of ${label} changed to ${current} while you were editing. Close the form, open it again and re-enter it.`
    );
  }
}

/** A variant is identified by its option values, in option order. */
const combinationKey = (values: string[]) => JSON.stringify(values.map((value) => value.trim()));

/** Creates or updates options and their values by name, so ids survive a save, and drops the removed ones. */
async function syncOptions(tx: Tx, productId: string, options: ProductOptionInput[]) {
  const existing = await tx.productOption.findMany({ where: { productId }, include: { values: true } });
  const valueIds: Map<string, string>[] = [];
  const keptOptions: string[] = [];

  for (const [position, option] of options.entries()) {
    const name = option.name.trim();
    const current = existing.find((o) => o.name === name);
    const optionId = current
      ? (await tx.productOption.update({ where: { id: current.id }, data: { position } })).id
      : (await tx.productOption.create({ data: { productId, name, position } })).id;
    keptOptions.push(optionId);

    const ids = new Map<string, string>();
    for (const [valuePosition, entry] of option.values.entries()) {
      const value = getOptionValueText(entry);
      const data = { imageUrl: entry.imageUrl ?? null, position: valuePosition };
      const row = await tx.productOptionValue.upsert({
        where: { optionId_value: { optionId, value } },
        create: { optionId, value, ...data },
        update: data,
      });
      ids.set(value, row.id);
    }
    await tx.productOptionValue.deleteMany({ where: { optionId, id: { notIn: [...ids.values()] } } });
    valueIds.push(ids);
  }

  await tx.productOption.deleteMany({ where: { productId, id: { notIn: keptOptions } } });
  return valueIds;
}

/**
 * Brings the product's variants in line with the input without changing the ids of the ones that stay:
 * carts and orders point at them. A removed variant is deleted, or, when an order holds it, kept as an
 * inactive variant with no option values (hidden from every listing).
 */
async function syncProductVariants(
  tx: Tx,
  productId: string,
  hasVariants: boolean,
  options: ProductOptionInput[],
  variants: ProductVariantInput[],
  basePrice: number
) {
  if (hasVariants && (!options.length || !variants.length)) {
    throw AppError.badRequest('Variant products require options and variants');
  }
  if (!hasVariants) {
    options = [];
    variants = [];
  }

  const existing = await tx.productVariant.findMany({
    where: { productId },
    include: {
      optionValues: { include: { optionValue: { include: { option: true } } } },
      _count: { select: { orderItems: true } },
    },
  });
  const byKey = new Map(
    existing
      .filter((variant) => variant.optionValues.length)
      .map((variant) => {
        const links = [...variant.optionValues].sort((a, b) => a.optionValue.option.position - b.optionValue.option.position);
        return [combinationKey(links.map((link) => link.optionValue.value)), variant] as const;
      })
  );

  const seen = new Set<string>();
  const planned = variants.map((variant) => {
    if (variant.optionValues.length !== options.length) {
      throw AppError.badRequest('Each variant must include a value for every option');
    }
    const key = combinationKey(variant.optionValues);
    if (seen.has(key)) {
      throw AppError.badRequest(`Duplicate variant: ${variant.optionValues.join(' / ')}`);
    }
    seen.add(key);
    return { variant, current: byKey.get(key) };
  });

  const kept = new Set(planned.flatMap(({ current }) => (current ? [current.id] : [])));
  const removed = existing.filter((variant) => !kept.has(variant.id));
  await tx.productVariantValue.deleteMany({ where: { variant: { productId } } });
  if (removed.length) {
    await tx.cartItem.deleteMany({ where: { variantId: { in: removed.map((v) => v.id) } } });
    await tx.productVariant.deleteMany({ where: { id: { in: removed.filter((v) => !v._count.orderItems).map((v) => v.id) } } });
    await tx.productVariant.updateMany({
      where: { id: { in: removed.filter((v) => v._count.orderItems).map((v) => v.id) } },
      data: { isActive: false },
    });
  }

  const valueIds = await syncOptions(tx, productId, options);

  for (const { variant, current } of planned) {
    const links = variant.optionValues.map((value, index) => {
      const optionValueId = valueIds[index]?.get(value.trim());
      if (!optionValueId) {
        throw AppError.badRequest(`Invalid variant option value: ${value}`);
      }
      return { optionValueId };
    });
    if (current) {
      assertStockUnchanged(current.stockQuantity, variant.stockQuantity, variant.expectedStockQuantity, variant.optionValues.join(' / '));
    }
    // An omitted stock quantity leaves the current stock alone (orders may have changed it since the form loaded).
    const quantity = variant.stockQuantity ?? current?.stockQuantity ?? 0;
    const data = {
      sku: variant.sku ?? null,
      price: variant.price ?? basePrice,
      stockQuantity: quantity,
      stockStatus: deriveStockStatus(quantity),
      lowStockThreshold: variant.lowStockThreshold,
      imageUrl: variant.imageUrl ?? null,
      isActive: variant.isActive ?? true,
      optionValues: { create: links },
    };
    if (!current) {
      await tx.productVariant.create({ data: { productId, ...data } });
      continue;
    }
    await tx.productVariant.update({ where: { id: current.id }, data });
    if (quantity !== current.stockQuantity) {
      await recordStockChange(tx, {
        productId,
        variantId: current.id,
        change: quantity - current.stockQuantity,
        quantityAfter: quantity,
        reason: 'edit',
      });
    }
  }
}

async function fetchProductWithVariants(id: string, activeOnly = false) {
  const product = await prisma.product.findFirst({
    where: {
      id,
      ...(activeOnly ? { isActive: true } : {}),
    },
    include: productWithVariantsInclude,
  });

  if (!product) {
    throw AppError.notFound('Product not found');
  }

  return serializeProduct(product);
}

export async function listProductCategories(
  {
    activeOnly = false,
    parentId,
    rootsOnly = false,
    kind,
  }: {
    activeOnly?: boolean;
  } & Partial<ListCategoriesQuery> = {}
) {
  const where = {
    ...(activeOnly ? { isActive: true } : {}),
    ...(rootsOnly ? { parentId: null } : {}),
    ...(parentId !== undefined && !rootsOnly ? { parentId } : {}),
    ...(kind ? { kind } : {}),
  };

  const categories = await prisma.productCategory.findMany({
    where,
    include: { parent: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });

  const serialized = categories.map(serializeCategory);
  if (!activeOnly) {
    return serialized;
  }

  return enrichCategoriesWithDisplayImages(serialized);
}

async function assertValidCategoryParent(data: {
  parentId?: string | null;
  kind?: CategoryInput['kind'];
  categoryId?: string;
}) {
  if (data.parentId) {
    const parent = await prisma.productCategory.findUnique({ where: { id: data.parentId } });
    if (!parent) {
      throw AppError.badRequest('Parent category not found');
    }
    if (data.kind === 'department') {
      throw AppError.badRequest('Department categories cannot have a parent');
    }
    if (data.categoryId && data.parentId === data.categoryId) {
      throw AppError.badRequest('Category cannot be its own parent');
    }
  } else if (data.kind && data.kind !== 'department') {
    throw AppError.badRequest('Only department categories can be root-level');
  }
}

export async function createProductCategory(data: CategoryInput) {
  const slug = data.slug || slugify(data.name);
  const kind = data.kind ?? (data.parentId ? 'group' : 'department');

  await assertValidCategoryParent({ parentId: data.parentId, kind });

  const created = await prisma.productCategory.create({
      data: {
        name: data.name,
        slug,
        parentId: data.parentId ?? null,
        kind,
        imageUrl: data.imageUrl,
        isActive: data.isActive ?? true,
        sortOrder: data.sortOrder ?? 0,
      },
      include: { parent: true },
    });
  await markAssetsAttached([created.imageUrl]);
  return serializeCategory(created);
}

export async function updateProductCategory(id: string, data: Partial<CategoryInput>) {
  const existing = await prisma.productCategory.findUnique({ where: { id } });
  if (!existing) {
    throw AppError.notFound('Category not found');
  }

  const nextParentId = data.parentId !== undefined ? data.parentId : existing.parentId;
  const nextKind = data.kind ?? existing.kind;

  await assertValidCategoryParent({ parentId: nextParentId, kind: nextKind, categoryId: id });

  if (data.parentId !== undefined && data.parentId) {
    const rows = await loadCategoryRows(false);
    const descendants = getDescendantIds(id, rows);
    if (descendants.includes(data.parentId)) {
      throw AppError.badRequest('Category cannot be moved under its own descendant');
    }
  }

  const updated = await prisma.productCategory.update({
      where: { id },
      data: {
        name: data.name,
        slug: data.slug ? slugify(data.slug) : data.slug,
        parentId: data.parentId !== undefined ? data.parentId : undefined,
        kind: data.kind,
        imageUrl: data.imageUrl,
        isActive: data.isActive,
        sortOrder: data.sortOrder,
      },
      include: { parent: true },
    });
  await markAssetsAttached([updated.imageUrl]);
  return serializeCategory(updated);
}

export async function deleteProductCategory(id: string) {
  const [productCount, childCount] = await Promise.all([
    prisma.product.count({ where: { categoryId: id } }),
    prisma.productCategory.count({ where: { parentId: id } }),
  ]);

  if (childCount > 0) {
    throw AppError.badRequest('Cannot delete category with sub-categories');
  }

  if (productCount > 0) {
    throw AppError.badRequest('Cannot delete category with existing products');
  }

  return prisma.productCategory.delete({ where: { id } });
}

export async function listProducts({
  categoryId,
  departmentId,
  search,
  sort = 'newest',
  brand,
  stockStatus,
  minPrice,
  maxPrice,
  activeOnly = false,
  page = 1,
  limit = 10,
}: ListOptions = {}) {
  // Ranked search: candidates come from SQL (exact, prefix, then similarity), other filters apply on top.
  const rankedIds = search?.trim() ? await rankProductIds(search) : null;
  const categoryFilter = categoryId
    ? await buildCategoryProductFilter(categoryId, departmentId)
    : {};

  const where = {
    ...categoryFilter,
    ...(activeOnly ? { isActive: true } : {}),
    ...(brand ? { brand: { equals: brand, mode: 'insensitive' as const } } : {}),
    ...(stockStatus ? { stockStatus } : {}),
    ...(minPrice !== undefined || maxPrice !== undefined
      ? {
          price: {
            ...(minPrice !== undefined ? { gte: minPrice } : {}),
            ...(maxPrice !== undefined ? { lte: maxPrice } : {}),
          },
        }
      : {}),
    ...(rankedIds ? { id: { in: rankedIds } } : {}),
  };

  const orderBy =
    sort === 'price_asc'
      ? { price: 'asc' as const }
      : sort === 'price_desc'
        ? { price: 'desc' as const }
        : { createdAt: 'desc' as const };

  if (rankedIds && sort === 'newest') {
    // Relevance order: fetch matches, order by rank, then slice the requested page.
    const matches = await prisma.product.findMany({ where, include: productWithVariantsInclude });
    const rank = new Map(rankedIds.map((id, i) => [id, i]));
    matches.sort((x, y) => (rank.get(x.id) ?? 0) - (rank.get(y.id) ?? 0));
    const pageItems = matches.slice((page - 1) * limit, page * limit);
    return {
      items: pageItems.map((product) => serializeProduct(product as ProductWithVariants)),
      pagination: { page, limit, total: matches.length, totalPages: Math.ceil(matches.length / limit) || 1 },
    };
  }

  const [rawItems, total] = await Promise.all([
    prisma.product.findMany({
      where,
      include: productWithVariantsInclude,
      orderBy,
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.product.count({ where }),
  ]);

  const items = rawItems.map((product) => serializeProduct(product as ProductWithVariants));

  return {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };
}

export async function getProductById(id: string, { activeOnly = false }: { activeOnly?: boolean } = {}) {
  return fetchProductWithVariants(id, activeOnly);
}

export async function createProduct(data: ProductInput) {
  const slug = data.slug || slugify(data.name);
  const hasVariants = data.hasVariants ?? false;

  if (hasVariants && (!data.options?.length || !data.variants?.length)) {
    throw AppError.badRequest('Variant products require options and variants');
  }

  // Validate the gallery first so a bad image never leaves a half-created product behind.
  if (data.images !== undefined) await resolveGallery(prisma, data.images);

  const product = await prisma.$transaction(async (tx) => {
    const created = await tx.product.create({
      data: {
        categoryId: data.categoryId,
        brand: data.brand?.trim() || null,
        name: data.name,
        slug,
        description: data.description,
        price: data.price,
        imageUrl: data.imageUrl,
        stockQuantity: data.stockQuantity ?? 0,
        stockStatus: deriveStockStatus(data.stockQuantity ?? 0),
        ...(data.lowStockThreshold !== undefined ? { lowStockThreshold: data.lowStockThreshold } : {}),
        isActive: data.isActive ?? true,
        hasVariants,
      },
    });
    if (hasVariants) {
      await syncProductVariants(tx, created.id, true, data.options!, data.variants!, data.price);
      await syncProductStockFromVariants(tx, created.id);
    }
    return created;
  });

  if (data.images !== undefined) {
    await prisma.$transaction((tx) => writeGallery(tx, product.id, data.images!));
  } else if (data.imageUrl) {
    await prisma.$transaction((tx) => syncCoverToGallery(tx, product.id, data.imageUrl ?? null));
  }
  await markAssetsAttached(productImageUrls(data));

  return fetchProductWithVariants(product.id);
}

export async function updateProduct(id: string, data: Partial<ProductInput>) {
  const existing = await prisma.product.findUnique({ where: { id } });
  if (!existing) {
    throw AppError.notFound('Product not found');
  }

  const hasVariants = data.hasVariants ?? existing.hasVariants;
  const price = data.price ?? Number(existing.price);

  if (hasVariants && data.options !== undefined && (!data.options.length || !data.variants?.length)) {
    throw AppError.badRequest('Variant products require options and variants');
  }

  if (data.images !== undefined) await resolveGallery(prisma, data.images);

  // One transaction with the rows locked, so an order placed during the save cannot be overwritten.
  await prisma.$transaction(async (tx) => {
    // Variants before the product: the same lock order as orders and stock adjustments.
    await tx.$queryRaw`SELECT "id" FROM "product_variants" WHERE "product_id" = ${id} ORDER BY "id" FOR UPDATE`;
    const [current] = await tx.$queryRaw<Array<{ quantity: number }>>`
      SELECT "stock_quantity" AS quantity FROM "products" WHERE "id" = ${id} FOR UPDATE`;

    // The total of the old variants means nothing once they are switched off, so it is never carried over.
    const stockQuantity = hasVariants ? undefined : (data.stockQuantity ?? (existing.hasVariants ? 0 : undefined));
    assertStockUnchanged(current.quantity, stockQuantity, data.expectedStockQuantity, 'this product');
    if (stockQuantity !== undefined && stockQuantity !== current.quantity) {
      await recordStockChange(tx, {
        productId: id,
        variantId: null,
        change: stockQuantity - current.quantity,
        quantityAfter: stockQuantity,
        reason: 'edit',
      });
    }

    await tx.product.update({
      where: { id },
      data: {
        categoryId: data.categoryId,
        brand: data.brand !== undefined ? data.brand?.trim() || null : undefined,
        name: data.name,
        slug: data.slug ? slugify(data.slug) : data.slug,
        description: data.description,
        price: data.price,
        imageUrl: data.imageUrl,
        ...(stockQuantity !== undefined ? { stockQuantity, stockStatus: deriveStockStatus(stockQuantity) } : {}),
        lowStockThreshold: data.lowStockThreshold,
        isActive: data.isActive,
        hasVariants,
      },
    });

    if (!hasVariants) {
      await syncProductVariants(tx, id, false, [], [], price);
    } else if (data.options !== undefined) {
      await syncProductVariants(tx, id, true, data.options, data.variants ?? [], price);
      await syncProductStockFromVariants(tx, id);
    }
  });

  if (data.images !== undefined) {
    await prisma.$transaction((tx) => writeGallery(tx, id, data.images!));
  } else if (data.imageUrl !== undefined) {
    await prisma.$transaction((tx) => syncCoverToGallery(tx, id, data.imageUrl ?? null));
  }
  await markAssetsAttached(productImageUrls(data));

  return fetchProductWithVariants(id);
}

export async function deleteProduct(id: string) {
  return prisma.product.delete({ where: { id } });
}
