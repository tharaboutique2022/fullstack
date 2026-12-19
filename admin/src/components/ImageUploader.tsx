import { useRef, useState, type DragEvent } from 'react';
import type { MediaPurpose } from '@ecomm/shared/api.types';
import { imageUrlFor } from '@ecomm/shared';
import { mediaApi } from '@/api/media';
import { getErrorMessage } from '@/lib/apiClient';

const ACCEPT = 'image/jpeg,image/png,image/webp';
const MAX_MB = 5;

function validateFile(file: File): string | null {
  if (!ACCEPT.split(',').includes(file.type)) return 'Only JPEG, PNG or WebP images are allowed.';
  if (file.size > MAX_MB * 1024 * 1024) return `Each image must be ${MAX_MB} MB or smaller.`;
  return null;
}

function DropZone({
  multiple,
  disabled,
  busy,
  onFiles,
  label,
}: {
  multiple: boolean;
  disabled?: boolean;
  busy: boolean;
  onFiles: (files: File[]) => void;
  label: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    if (disabled || busy) return;
    onFiles([...event.dataTransfer.files]);
  }

  return (
    <div
      className={`image-dropzone${over ? ' is-over' : ''}${disabled ? ' is-disabled' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
    >
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        multiple={multiple}
        hidden
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      <button type="button" className="btn btn-sm" disabled={disabled || busy} onClick={() => input.current?.click()}>
        {busy ? 'Uploading…' : label}
      </button>
      <span className="category-field-hint">or drop {multiple ? 'images' : 'an image'} here (JPEG, PNG, WebP, up to {MAX_MB} MB)</span>
    </div>
  );
}

/** One image (category, provider, variant, swatch): upload, preview, remove, with a manual URL fallback. */
export function ImageUploader({
  value,
  onChange,
  purpose,
  label = 'Image',
  shape = 'square',
}: {
  value: string;
  onChange: (url: string) => void;
  purpose: MediaPurpose;
  label?: string;
  shape?: 'square' | 'round';
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onFiles(files: File[]) {
    const file = files[0];
    if (!file) return;
    const problem = validateFile(file);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      onChange((await mediaApi.upload(file, purpose)).url);
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="image-uploader">
      <span className="image-uploader-label">{label}</span>
      {value ? (
        <div className="image-uploader-current">
          <img src={imageUrlFor(value, 'thumb') ?? value} alt="" className={`image-uploader-preview ${shape}`} />
          <button type="button" className="btn btn-danger btn-sm" onClick={() => onChange('')}>
            Remove
          </button>
        </div>
      ) : null}
      <DropZone multiple={false} busy={busy} onFiles={onFiles} label={value ? 'Replace image' : 'Choose image'} />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="…or paste an image URL"
        aria-label={`${label} URL`}
      />
      {error ? <div className="error-box">{error}</div> : null}
    </div>
  );
}

/** One gallery entry. `mediaId` is set for uploaded images; plain URLs (older data) have none. */
export interface GalleryItem {
  mediaId?: string;
  url: string;
}

/** Ordered gallery: upload many, drag to reorder (or use the arrows), delete. The first image is the cover. */
export function GalleryUploader({
  items,
  onChange,
  purpose,
  max,
  label = 'Images',
}: {
  items: GalleryItem[];
  onChange: (items: GalleryItem[]) => void;
  purpose: MediaPurpose;
  max: number;
  label?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [manual, setManual] = useState('');

  async function onFiles(files: File[]) {
    if (!files.length) return;
    const room = max - items.length;
    if (room <= 0) return setError(`You can add at most ${max} images.`);
    const chosen = files.slice(0, room);
    setBusy(true);
    setError(null);
    const added: GalleryItem[] = [];
    const problems: string[] = [];
    if (files.length > room) problems.push(`Only ${room} more image${room === 1 ? '' : 's'} fit; the rest were skipped.`);
    for (const file of chosen) {
      const problem = validateFile(file);
      if (problem) {
        problems.push(`${file.name}: ${problem}`);
        continue;
      }
      try {
        const asset = await mediaApi.upload(file, purpose);
        added.push({ mediaId: asset.id, url: asset.url });
      } catch (e) {
        problems.push(`${file.name}: ${getErrorMessage(e)}`);
      }
    }
    if (added.length) onChange([...items, ...added]);
    setError(problems.length ? problems.join(' ') : null);
    setBusy(false);
  }

  function move(from: number, to: number) {
    if (to < 0 || to >= items.length || from === to) return;
    const next = [...items];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onChange(next);
  }

  function addManual() {
    const url = manual.trim();
    if (!url) return;
    if (items.some((item) => item.url === url)) return setError('That image is already in the list.');
    if (items.length >= max) return setError(`You can add at most ${max} images.`);
    onChange([...items, { url }]);
    setManual('');
    setError(null);
  }

  return (
    <div className="image-uploader">
      <span className="image-uploader-label">
        {label} ({items.length}/{max}) — the first image is the cover
      </span>
      {items.length ? (
        <ul className="gallery-list">
          {items.map((item, index) => (
            <li
              key={item.url}
              className={`gallery-item${dragIndex === index ? ' is-dragging' : ''}`}
              draggable
              onDragStart={() => setDragIndex(index)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragIndex !== null) move(dragIndex, index);
                setDragIndex(null);
              }}
              onDragEnd={() => setDragIndex(null)}
            >
              <img src={imageUrlFor(item.url, 'thumb') ?? item.url} alt="" />
              {index === 0 ? <span className="gallery-cover">Cover</span> : null}
              <div className="gallery-actions">
                <button type="button" aria-label="Move earlier" disabled={index === 0} onClick={() => move(index, index - 1)}>
                  ←
                </button>
                <button type="button" aria-label="Move later" disabled={index === items.length - 1} onClick={() => move(index, index + 1)}>
                  →
                </button>
                <button type="button" aria-label="Delete image" onClick={() => onChange(items.filter((_, i) => i !== index))}>
                  ×
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <DropZone multiple busy={busy} disabled={items.length >= max} onFiles={onFiles} label="Choose images" />
      <div className="gallery-manual">
        <input
          value={manual}
          onChange={(e) => setManual(e.target.value)}
          placeholder="…or paste an image URL"
          aria-label={`${label} URL`}
        />
        <button type="button" className="btn btn-sm" onClick={addManual}>
          Add URL
        </button>
      </div>
      {error ? <div className="error-box">{error}</div> : null}
    </div>
  );
}
