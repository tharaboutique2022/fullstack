import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma';

/** Most candidates ranked per query; keeps the in-memory ordering cheap. */
export const SEARCH_CANDIDATE_LIMIT = 500;

export function normalizeSearch(raw: string): string {
  return raw.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 100);
}

/** Escapes LIKE wildcards so user text is always literal. */
export function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Returns product ids ranked best first: exact name, name prefix, word prefix, contains, then
 * trigram similarity (typos) on name, brand and category name. All input is parameterised.
 */
export async function rankProductIds(rawSearch: string): Promise<string[]> {
  const q = normalizeSearch(rawSearch);
  if (!q) return [];
  const like = escapeLike(q);
  const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT p.id
    FROM products p
    JOIN product_categories c ON c.id = p.category_id
    CROSS JOIN (SELECT ${q}::text AS q, ${like + '%'}::text AS prefix, ${'% ' + like + '%'}::text AS wprefix, ${'%' + like + '%'}::text AS contains) s
    WHERE lower(p.name) LIKE s.contains ESCAPE '\\'
       OR lower(coalesce(p.brand, '')) LIKE s.contains ESCAPE '\\'
       OR lower(c.name) LIKE s.contains ESCAPE '\\'
       OR lower(p.slug) LIKE s.contains ESCAPE '\\'
       OR lower(coalesce(p.description, '')) LIKE s.contains ESCAPE '\\'
       OR similarity(lower(p.name), s.q) > 0.25
       OR word_similarity(s.q, lower(p.name)) > 0.45
       OR similarity(lower(coalesce(p.brand, '')), s.q) > 0.3
       OR similarity(lower(c.name), s.q) > 0.3
    ORDER BY (
      CASE
        WHEN lower(p.name) = s.q THEN 1000
        WHEN lower(p.name) LIKE s.prefix ESCAPE '\\' THEN 800
        WHEN lower(p.name) LIKE s.wprefix ESCAPE '\\' THEN 600
        WHEN lower(p.name) LIKE s.contains ESCAPE '\\' THEN 400
        WHEN lower(coalesce(p.brand, '')) LIKE s.contains ESCAPE '\\' THEN 300
        WHEN lower(c.name) LIKE s.contains ESCAPE '\\' THEN 250
        ELSE 0
      END
      + 100 * greatest(
          similarity(lower(p.name), s.q),
          word_similarity(s.q, lower(p.name)),
          similarity(lower(coalesce(p.brand, '')), s.q),
          similarity(lower(c.name), s.q))
    ) DESC, p.created_at DESC, p.id
    LIMIT ${SEARCH_CANDIDATE_LIMIT}
  `);
  return rows.map((r) => r.id);
}
