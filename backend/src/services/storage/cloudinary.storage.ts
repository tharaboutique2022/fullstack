import { randomUUID } from 'crypto';
import { v2 as cloudinary } from 'cloudinary';
import type { StorageProvider, StoredImage, UploadInput } from './types';

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  folder: string;
}

export class CloudinaryStorage implements StorageProvider {
  readonly name = 'cloudinary' as const;

  constructor(private readonly config: CloudinaryConfig) {
    cloudinary.config({
      cloud_name: config.cloudName,
      api_key: config.apiKey,
      api_secret: config.apiSecret,
      secure: true,
    });
  }

  upload(input: UploadInput): Promise<StoredImage> {
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: `${this.config.folder}/${input.folder}`,
          public_id: randomUUID(),
          resource_type: 'image',
          overwrite: false,
        },
        (error, result) => {
          if (error || !result) {
            // The SDK error text can include request details: keep only a generic message.
            reject(new Error(`Cloudinary upload failed${error?.http_code ? ` (${error.http_code})` : ''}`));
            return;
          }
          resolve({
            url: result.secure_url,
            publicId: result.public_id,
            width: result.width,
            height: result.height,
            bytes: result.bytes,
          });
        }
      );
      stream.end(input.buffer);
    });
  }

  async delete(publicId: string): Promise<void> {
    const result = await cloudinary.uploader.destroy(publicId, { resource_type: 'image', invalidate: true });
    if (result.result !== 'ok' && result.result !== 'not found') {
      throw new Error(`Cloudinary delete failed (${result.result})`);
    }
  }
}
