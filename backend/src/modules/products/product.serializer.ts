import type { Prisma } from '@prisma/client';

export const productWithVariantsInclude = {
  category: true,
  images: { orderBy: { sortOrder: 'asc' as const } },
  options: {
    orderBy: { position: 'asc' as const },
    include: {
      values: {
        orderBy: { position: 'asc' as const },
      },
    },
  },
  variants: {
    // Hides retired variants: inactive, with no option values, kept only for old orders.
    where: { OR: [{ isActive: true }, { optionValues: { some: {} } }] },
    orderBy: { createdAt: 'asc' as const },
    include: {
      optionValues: {
        include: {
          optionValue: {
            include: {
              option: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.ProductInclude;

export type ProductWithVariants = Prisma.ProductGetPayload<{
  include: typeof productWithVariantsInclude;
}>;

export function serializeProduct(product: ProductWithVariants) {
  const variants = product.variants.map((variant) => {
    const selections = variant.optionValues
      .map((link) => ({
        optionId: link.optionValue.option.id,
        optionName: link.optionValue.option.name,
        position: link.optionValue.option.position,
        valueId: link.optionValue.id,
        value: link.optionValue.value,
        imageUrl: link.optionValue.imageUrl,
      }))
      .sort((a, b) => a.position - b.position);

    return {
      id: variant.id,
      productId: variant.productId,
      sku: variant.sku,
      price: variant.price.toString(),
      stockStatus: variant.stockStatus,
      stockQuantity: variant.stockQuantity,
      lowStockThreshold: variant.lowStockThreshold,
      imageUrl: variant.imageUrl,
      isActive: variant.isActive,
      title: selections.map((item) => item.value).join(' / '),
      optionValueIds: selections.map((item) => item.valueId),
      selections: selections.map(({ position: _position, ...selection }) => selection),
    };
  });

  const activePrices = variants
    .filter((variant) => variant.isActive)
    .map((variant) => Number(variant.price));

  const priceFrom =
    product.hasVariants && activePrices.length
      ? Math.min(...activePrices)
      : Number(product.price);

  return {
    id: product.id,
    categoryId: product.categoryId,
    brand: product.brand,
    name: product.name,
    slug: product.slug,
    description: product.description,
    price: product.price.toString(),
    priceFrom: priceFrom.toString(),
    imageUrl: product.imageUrl,
    images: product.images.map((image) => ({
      id: image.id,
      mediaId: image.mediaId,
      url: image.url,
      sortOrder: image.sortOrder,
    })),
    stockStatus: product.stockStatus,
    stockQuantity: product.stockQuantity,
    lowStockThreshold: product.lowStockThreshold,
    isActive: product.isActive,
    hasVariants: product.hasVariants,
    ratingAverage: product.ratingAverage === null ? null : Number(product.ratingAverage),
    reviewCount: product.reviewCount,
    createdAt: product.createdAt.toISOString(),
    updatedAt: product.updatedAt.toISOString(),
    category: product.category
      ? {
          ...product.category,
          createdAt: product.category.createdAt.toISOString(),
          updatedAt: product.category.updatedAt.toISOString(),
        }
      : undefined,
    options: product.options.map((option) => ({
      id: option.id,
      productId: option.productId,
      name: option.name,
      position: option.position,
      values: option.values.map((value) => ({
        id: value.id,
        optionId: value.optionId,
        value: value.value,
        imageUrl: value.imageUrl,
        position: value.position,
      })),
    })),
    variants,
  };
}
