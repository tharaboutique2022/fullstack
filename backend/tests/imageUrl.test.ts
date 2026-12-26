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

  describe('Cloudflare R2 originals', () => {
    const id = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
    const original = `https://images.example-shop.in/thara/product/${id}-full.jpg`;

    it('points at the copies made at upload time', () => {
      expect(imageUrlFor(original, 'thumb')).toBe(`https://images.example-shop.in/thara/product/${id}-thumb.webp`);
      expect(imageUrlFor(original, 'card')).toBe(`https://images.example-shop.in/thara/product/${id}-card.webp`);
      expect(imageUrlFor(original, 'detail')).toBe(`https://images.example-shop.in/thara/product/${id}-detail.webp`);
    });

    it('works for png and webp originals, any host and an http dev URL', () => {
      expect(imageUrlFor(`https://pub-abc.r2.dev/thara/review/${id}-full.png`, 'card')).toBe(`https://pub-abc.r2.dev/thara/review/${id}-card.webp`);
      expect(imageUrlFor(`https://images.example-shop.in/${id}-full.webp`, 'thumb')).toBe(`https://images.example-shop.in/${id}-thumb.webp`);
      expect(imageUrlFor(`http://localhost:8787/thara/product/${id}-full.jpg`, 'detail')).toBe(`http://localhost:8787/thara/product/${id}-detail.webp`);
    });

    it('leaves an already sized R2 copy alone', () => {
      const thumb = `https://images.example-shop.in/thara/product/${id}-thumb.webp`;
      expect(imageUrlFor(thumb, 'card')).toBe(thumb);
    });

    it('does not rewrite lookalikes, seed data, local uploads or Cloudinary links', () => {
      for (const url of [
        `https://images.example-shop.in/thara/product/${id}.jpg`, // no -full marker (local and Cloudinary style names)
        `https://images.example-shop.in/thara/product/photo-full.jpg`, // not a UUID
        `https://images.example-shop.in/thara/product/${id}-full.gif`, // not an image type we store
        `https://images.example-shop.in/thara/product/${id}-full.jpg?v=2`, // query string
        `http://localhost:4000/uploads/product/${id}.jpg`,
        'https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=400',
        `/uploads/product/${id}-full.jpg`, // not an absolute URL
      ]) {
        expect(imageUrlFor(url, 'card')).toBe(url);
      }
    });

    it('does not change how Cloudinary URLs are sized', () => {
      expect(imageUrlFor(cdn, 'card')).toContain('/upload/c_limit,w_600,q_auto,f_auto/v123/');
    });
  });

  it('handles empty values', () => {
    expect(imageUrlFor(null, 'card')).toBeNull();
    expect(imageUrlFor(undefined, 'thumb')).toBeNull();
    expect(imageUrlFor('', 'thumb')).toBeNull();
  });
});
