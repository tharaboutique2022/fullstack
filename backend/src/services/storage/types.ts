export interface StoredImage {
  /** Public https (or, in development, http) URL of the stored image. */
  url: string;
  /** Provider-side identifier used to delete the image later. */
  publicId: string;
  width: number;
  height: number;
  bytes: number;
}

export interface UploadInput {
  buffer: Buffer;
  /** Already validated: image/jpeg, image/png or image/webp. */
  mimeType: string;
  /** Sub-folder, one per purpose, for example "product". */
  folder: string;
  width: number;
  height: number;
}

/** Where uploaded images live. Implementations: Cloudinary (production) and local disk (development only). */
export interface StorageProvider {
  readonly name: 'cloudinary' | 'local';
  upload(input: UploadInput): Promise<StoredImage>;
  /** Removes an image. Must succeed (not throw) when the image is already gone. */
  delete(publicId: string): Promise<void>;
}
