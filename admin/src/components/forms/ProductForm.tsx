import type {
  Product,
  ProductCategory,
  ProductInput,
  ProductOptionInput,
  ProductVariantInput,
} from '@ecomm/shared/api.types';
import { getErrorMessage } from '@/lib/apiClient';
import { ProductVariantsBuilder } from '@/components/forms/ProductVariantsBuilder';
import { GalleryUploader, type GalleryItem } from '@/components/ImageUploader';

export const MAX_PRODUCT_IMAGES = 8;

type VariantFormValues = ProductVariantInput & { loadedStockQuantity?: number };

export interface ProductFormValues {
  categoryId: string;
  brand: string;
  name: string;
  slug: string;
  description: string;
  price: string;
  stockQuantity: string;
  /** What the server had when the form was opened; undefined for a new product. */
  loadedStockQuantity?: string;
  lowStockThreshold: string;
  isActive: boolean;
  /** Ordered gallery; the first image is the cover. */
  images: GalleryItem[];
  hasVariants: boolean;
  options: ProductOptionInput[];
  variants: VariantFormValues[];
}

export const emptyProductForm: ProductFormValues = {
  categoryId: '',
  brand: '',
  name: '',
  slug: '',
  description: '',
  price: '',
  stockQuantity: '0',
  lowStockThreshold: '5',
  isActive: true,
  images: [],
  hasVariants: false,
  options: [],
  variants: [],
};

export function productToFormValues(product: Product): ProductFormValues {
  return {
    categoryId: product.categoryId,
    brand: product.brand ?? '',
    name: product.name,
    slug: product.slug,
    description: product.description ?? '',
    price: product.price,
    stockQuantity: String(product.stockQuantity),
    // Always sent when a variant product is switched to a plain one.
    loadedStockQuantity: product.hasVariants ? undefined : String(product.stockQuantity),
    lowStockThreshold: String(product.lowStockThreshold),
    isActive: product.isActive,
    images: product.images?.length
      ? product.images.map((image) => ({ mediaId: image.mediaId ?? undefined, url: image.url }))
      : product.imageUrl
        ? [{ url: product.imageUrl }]
        : [],
    hasVariants: product.hasVariants,
    options:
      product.options?.map((option) => ({
        name: option.name,
        values: option.values.map((value) => ({
          value: value.value,
          imageUrl: value.imageUrl ?? '',
        })),
      })) ?? [],
    variants:
      product.variants?.map((variant) => ({
        // In option order, which is how the server matches them.
        optionValues: (product.options ?? []).map(
          (option) => variant.selections.find((selection) => selection.optionId === option.id)?.value ?? ''
        ),
        price: Number(variant.price),
        stockQuantity: variant.stockQuantity,
        loadedStockQuantity: variant.stockQuantity,
        lowStockThreshold: variant.lowStockThreshold,
        sku: variant.sku,
        imageUrl: variant.imageUrl,
        isActive: variant.isActive,
      })) ?? [],
  };
}

export function formValuesToProductInput(values: ProductFormValues): ProductInput {
  const payload: ProductInput = {
    categoryId: values.categoryId,
    brand: values.brand.trim() || null,
    name: values.name.trim(),
    slug: values.slug.trim() || undefined,
    description: values.description.trim() || null,
    price: Number(values.price),
    stockQuantity:
      values.stockQuantity === values.loadedStockQuantity
        ? undefined
        : Math.max(0, Math.floor(Number(values.stockQuantity) || 0)),
    expectedStockQuantity:
      values.loadedStockQuantity === undefined || values.stockQuantity === values.loadedStockQuantity
        ? undefined
        : Number(values.loadedStockQuantity),
    lowStockThreshold: Math.max(0, Math.floor(Number(values.lowStockThreshold) || 0)),
    isActive: values.isActive,
    // The server resolves uploaded images by id and keeps imageUrl (the cover) equal to the first one.
    images: values.images.map((image) => (image.mediaId ? { mediaId: image.mediaId } : { url: image.url })),
    imageUrl: values.images[0]?.url ?? null,
    hasVariants: values.hasVariants,
  };

  if (values.hasVariants) {
    payload.options = values.options.map((option) => ({
      name: option.name.trim(),
      values: option.values
        .map((entry) => ({
          value: entry.value.trim(),
          imageUrl: entry.imageUrl?.trim() || null,
        }))
        .filter((entry) => entry.value),
    }));
    payload.variants = values.variants.map((variant) => ({
      optionValues: variant.optionValues,
      price: variant.price,
      // Unchanged stock is not sent, so sales made while this form was open are kept.
      stockQuantity:
        variant.loadedStockQuantity === (variant.stockQuantity ?? 0) ? undefined : (variant.stockQuantity ?? 0),
      expectedStockQuantity:
        variant.loadedStockQuantity === (variant.stockQuantity ?? 0) ? undefined : variant.loadedStockQuantity,
      lowStockThreshold: variant.lowStockThreshold ?? 5,
      sku: variant.sku ?? null,
      imageUrl: variant.imageUrl ?? null,
      isActive: variant.isActive ?? true,
    }));
  }

  return payload;
}

interface ProductFormProps {
  values: ProductFormValues;
  categories: ProductCategory[];
  onChange: (values: ProductFormValues) => void;
  error?: unknown;
}

export function ProductForm({ values, categories, onChange, error }: ProductFormProps) {
  function update<K extends keyof ProductFormValues>(key: K, value: ProductFormValues[K]) {
    onChange({ ...values, [key]: value });
  }

  function formatCategoryLabel(category: ProductCategory): string {
    const parts = [category.name];
    let current = category;
    while (current.parentId) {
      const parent = categories.find((item) => item.id === current.parentId);
      if (!parent) break;
      parts.unshift(parent.name);
      current = parent;
    }
    return parts.join(' / ');
  }

  const leafCategories = categories.filter((category) => category.kind === 'leaf');

  function toggleVariants(enabled: boolean) {
    onChange({
      ...values,
      hasVariants: enabled,
      options: enabled && !values.options.length
        ? [{ name: 'Size', values: [{ value: '', imageUrl: '' }] }]
        : values.options,
      variants: enabled ? values.variants : [],
    });
  }

  return (
    <>
      {error ? <div className="error-box">{getErrorMessage(error)}</div> : null}

      <label className="form-field">
        Category (leaf) *
        <select
          value={values.categoryId}
          onChange={(e) => update('categoryId', e.target.value)}
          required
        >
          <option value="">Select leaf category</option>
          {leafCategories.map((cat) => (
            <option key={cat.id} value={cat.id}>
              {formatCategoryLabel(cat)}
            </option>
          ))}
        </select>
      </label>

      <label className="form-field">
        Brand
        <input
          value={values.brand}
          onChange={(e) => update('brand', e.target.value)}
          placeholder="e.g. Adidas, Lakme"
        />
      </label>

      <label className="form-field">
        Name *
        <input
          value={values.name}
          onChange={(e) => update('name', e.target.value)}
          placeholder="e.g. Silk Saree"
          required
        />
      </label>

      <label className="form-field">
        Slug
        <input
          value={values.slug}
          onChange={(e) => update('slug', e.target.value)}
          placeholder="Auto-generated if empty"
        />
      </label>

      <label className="form-field">
        Base price (₹) *
        <input
          type="number"
          min="0"
          step="0.01"
          value={values.price}
          onChange={(e) => update('price', e.target.value)}
          required
        />
      </label>

      <label className="form-field">
        Description
        <textarea
          rows={3}
          value={values.description}
          onChange={(e) => update('description', e.target.value)}
          placeholder="Product description"
        />
      </label>

      {!values.hasVariants ? (
        <>
          <label className="form-field">
            Stock quantity
            <input
              type="number"
              min="0"
              step="1"
              value={values.stockQuantity}
              onChange={(e) => update('stockQuantity', e.target.value)}
            />
          </label>
          <label className="form-field">
            Low-stock alert at
            <input
              type="number"
              min="0"
              step="1"
              value={values.lowStockThreshold}
              onChange={(e) => update('lowStockThreshold', e.target.value)}
            />
          </label>
        </>
      ) : null}

      <GalleryUploader
        items={values.images}
        onChange={(images) => update('images', images)}
        purpose="product"
        max={MAX_PRODUCT_IMAGES}
        label="Product images"
      />

      <label className="form-field form-checkbox">
        <input
          type="checkbox"
          checked={values.isActive}
          onChange={(e) => update('isActive', e.target.checked)}
        />
        Active
      </label>

      <label className="form-field form-checkbox">
        <input
          type="checkbox"
          checked={values.hasVariants}
          onChange={(e) => toggleVariants(e.target.checked)}
        />
        This product has variants (size, color, etc.)
      </label>

      {values.hasVariants ? (
        <ProductVariantsBuilder
          basePrice={Number(values.price) || 0}
          options={values.options}
          variants={values.variants}
          onChange={(options, variants) => onChange({ ...values, options, variants })}
        />
      ) : null}
    </>
  );
}
