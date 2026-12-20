import type { ServiceCategory, ServiceProviderInput } from '@ecomm/shared/api.types';
import { getErrorMessage } from '@/lib/apiClient';
import { ProviderAvailability } from './ProviderAvailability';
import { GalleryUploader, ImageUploader, type GalleryItem } from '@/components/ImageUploader';

export interface ServiceFormValues {
  categoryId: string;
  name: string;
  slug: string;
  tagline: string;
  description: string;
  priceFrom: string;
  location: string;
  isActive: boolean;
  imageUrl: string;
  gallery: GalleryItem[];
  slotCapacity: string;
  weeklyOffDays: number[];
  leadTimeMinutes: string;
  maxAdvanceDays: string;
  contactEmail: string;
  contactPhone: string;
}

export const emptyServiceForm: ServiceFormValues = {
  categoryId: '',
  name: '',
  slug: '',
  tagline: '',
  description: '',
  priceFrom: '',
  location: '',
  isActive: true,
  imageUrl: '',
  gallery: [],
  slotCapacity: '1',
  weeklyOffDays: [],
  leadTimeMinutes: '120',
  maxAdvanceDays: '60',
  contactEmail: '',
  contactPhone: '',
};

export function serviceToFormValues(service: {
  categoryId: string;
  name: string;
  slug: string;
  tagline: string | null;
  description: string | null;
  priceFrom: string;
  location: string | null;
  isActive: boolean;
  imageUrl: string | null;
  gallery?: { imageUrl: string }[];
  slotCapacity?: number;
  weeklyOffDays?: number[];
  leadTimeMinutes?: number;
  maxAdvanceDays?: number;
  contactEmail?: string | null;
  contactPhone?: string | null;
}): ServiceFormValues {
  return {
    categoryId: service.categoryId,
    name: service.name,
    slug: service.slug,
    tagline: service.tagline ?? '',
    description: service.description ?? '',
    priceFrom: service.priceFrom,
    location: service.location ?? '',
    isActive: service.isActive,
    imageUrl: service.imageUrl ?? '',
    gallery: (service.gallery ?? []).map((image) => ({ url: image.imageUrl })),
    slotCapacity: String(service.slotCapacity ?? 1),
    weeklyOffDays: service.weeklyOffDays ?? [],
    leadTimeMinutes: String(service.leadTimeMinutes ?? 120),
    maxAdvanceDays: String(service.maxAdvanceDays ?? 60),
    contactEmail: service.contactEmail ?? '',
    contactPhone: service.contactPhone ?? '',
  };
}

export function formValuesToServiceInput(values: ServiceFormValues): ServiceProviderInput {
  return {
    categoryId: values.categoryId,
    name: values.name.trim(),
    slug: values.slug.trim() || undefined,
    tagline: values.tagline.trim() || null,
    description: values.description.trim() || null,
    priceFrom: Number(values.priceFrom),
    location: values.location.trim() || null,
    isActive: values.isActive,
    imageUrl: values.imageUrl.trim() || null,
    gallery: values.gallery.map((image) => image.url),
    slotCapacity: Number(values.slotCapacity) || 1,
    weeklyOffDays: values.weeklyOffDays,
    leadTimeMinutes: Number(values.leadTimeMinutes) || 0,
    maxAdvanceDays: Number(values.maxAdvanceDays) || 60,
    contactEmail: values.contactEmail.trim() || null,
    contactPhone: values.contactPhone.trim() || null,
  };
}

interface ServiceFormProps {
  values: ServiceFormValues;
  categories: ServiceCategory[];
  onChange: (values: ServiceFormValues) => void;
  error?: unknown;
  /** Set when editing a saved provider: enables blocked dates and per-slot bookings. */
  providerId?: string;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function ServiceForm({ values, categories, onChange, error, providerId }: ServiceFormProps) {
  function update<K extends keyof ServiceFormValues>(key: K, value: ServiceFormValues[K]) {
    onChange({ ...values, [key]: value });
  }

  return (
    <>
      {error ? <div className="error-box">{getErrorMessage(error)}</div> : null}

      <label className="form-field">
        Category *
        <select
          value={values.categoryId}
          onChange={(e) => update('categoryId', e.target.value)}
          required
        >
          <option value="">Select category</option>
          {categories.map((cat) => (
            <option key={cat.id} value={cat.id}>
              {cat.name}
            </option>
          ))}
        </select>
      </label>

      <label className="form-field">
        Name *
        <input
          value={values.name}
          onChange={(e) => update('name', e.target.value)}
          placeholder="e.g. Nandhini Mehandi"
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
        Tagline
        <input
          value={values.tagline}
          onChange={(e) => update('tagline', e.target.value)}
          placeholder="Short headline"
        />
      </label>

      <label className="form-field">
        Price from (₹) *
        <input
          type="number"
          min="0"
          step="0.01"
          value={values.priceFrom}
          onChange={(e) => update('priceFrom', e.target.value)}
          required
        />
      </label>

      <label className="form-field">
        Location
        <input
          value={values.location}
          onChange={(e) => update('location', e.target.value)}
          placeholder="Area, City"
        />
      </label>

      <label className="form-field">
        Description
        <textarea
          rows={3}
          value={values.description}
          onChange={(e) => update('description', e.target.value)}
          placeholder="Provider description"
        />
      </label>

      <ImageUploader
        value={values.imageUrl}
        onChange={(url) => update('imageUrl', url)}
        purpose="provider"
        label="Main image"
      />

      <GalleryUploader
        items={values.gallery}
        onChange={(gallery) => update('gallery', gallery)}
        purpose="provider"
        max={12}
        label="Gallery"
      />

      <label className="form-field">
        Capacity per slot
        <input type="number" min="1" max="50" value={values.slotCapacity} onChange={(e) => update('slotCapacity', e.target.value)} />
      </label>

      <div className="form-field">
        Weekly days off
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {WEEKDAYS.map((label, index) => (
            <label key={label} className="form-checkbox">
              <input
                type="checkbox"
                checked={values.weeklyOffDays.includes(index)}
                onChange={(e) =>
                  update(
                    'weeklyOffDays',
                    e.target.checked ? [...values.weeklyOffDays, index] : values.weeklyOffDays.filter((d) => d !== index)
                  )
                }
              />
              {label}
            </label>
          ))}
        </div>
      </div>

      <label className="form-field">
        Lead time (minutes)
        <input type="number" min="0" value={values.leadTimeMinutes} onChange={(e) => update('leadTimeMinutes', e.target.value)} />
      </label>

      <label className="form-field">
        Book up to (days ahead)
        <input type="number" min="1" max="365" value={values.maxAdvanceDays} onChange={(e) => update('maxAdvanceDays', e.target.value)} />
      </label>

      <label className="form-field">
        Provider alert email
        <input type="email" value={values.contactEmail} onChange={(e) => update('contactEmail', e.target.value)} />
      </label>

      <label className="form-field">
        Provider contact phone
        <input type="tel" value={values.contactPhone} onChange={(e) => update('contactPhone', e.target.value)} />
      </label>

      {providerId ? <ProviderAvailability providerId={providerId} /> : null}

      <label className="form-field form-checkbox">
        <input
          type="checkbox"
          checked={values.isActive}
          onChange={(e) => update('isActive', e.target.checked)}
        />
        Active
      </label>
    </>
  );
}
