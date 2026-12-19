import { describe, expect, it } from 'vitest';
import { imageUrlFor } from '@ecomm/shared';

describe('imageUrlFor', () => {
  const cdn = 'https://res.cloudinary.com/demo/image/upload/v123/thara/product/abc.jpg';

  it('inserts a size transform into Cloudinary URLs', () => {
    expect(imageUrlFor(cdn, 'thumb')).toBe('https://res.cloudinary.com/demo/image/upload/c_fill,w_200,h_200,q_auto,f_auto/v123/thara/product/abc.jpg');
    expect(imageUrlFor(cdn, 'card')).toContain('/upload/c_limit,w_600,q_auto,f_auto/v123/');
    expect(imageUrlFor(cdn, 'detail')).toContain('/upload/c_limit,w_1200,q_auto,f_auto/v123/');
  });

  it('works for URLs without a version segment', () => {
    expect(imageUrlFor('https://res.cloudinary.com/demo/image/upload/thara/a.jpg', 'card')).toContain('/upload/c_limit,w_600,q_auto,f_auto/thara/a.jpg');
  });

  it('does not transform twice', () => {
    const once = imageUrlFor(cdn, 'card')!;
    expect(imageUrlFor(once, 'thumb')).toBe(once);
  });

  it('returns every other URL unchanged (seed data, manual links, local uploads)', () => {
    for (const url of [
      'https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=400',
      'http://localhost:4000/uploads/product/a.jpg',
      'https://res.cloudinary.com/demo/video/upload/v1/a.mp4',
    ]) {
      expect(imageUrlFor(url, 'card')).toBe(url);
    }
  });

  it('handles empty values', () => {
    expect(imageUrlFor(null, 'card')).toBeNull();
    expect(imageUrlFor(undefined, 'thumb')).toBeNull();
    expect(imageUrlFor('', 'thumb')).toBeNull();
  });
});
