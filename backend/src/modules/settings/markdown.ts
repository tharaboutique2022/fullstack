/** Escapes text for HTML. */
export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function inline(text: string): string {
  let out = escapeHtml(text);
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // Only http(s) and relative links; everything was escaped first so no markup can slip through.
  out = out.replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/)[^)\s]*)\)/g, '<a href="$2">$1</a>');
  return out;
}

/** Tiny, safe markdown: headings, paragraphs, bullet and numbered lists, quotes, bold, links. */
export function renderMarkdown(source: string): string {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const html: string[] = [];
  let list: 'ul' | 'ol' | null = null;
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) html.push(`<p>${inline(para.join(' '))}</p>`);
    para = [];
  };
  const closeList = () => {
    if (list) html.push(`</${list}>`);
    list = null;
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    let m: RegExpMatchArray | null;
    if (!line.trim()) {
      flushPara();
      closeList();
    } else if ((m = line.match(/^(#{1,3})\s+(.*)$/))) {
      flushPara();
      closeList();
      html.push(`<h${m[1].length + 1}>${inline(m[2])}</h${m[1].length + 1}>`);
    } else if ((m = line.match(/^[-*]\s+(.*)$/))) {
      flushPara();
      if (list !== 'ul') {
        closeList();
        html.push('<ul>');
        list = 'ul';
      }
      html.push(`<li>${inline(m[1])}</li>`);
    } else if ((m = line.match(/^\d+\.\s+(.*)$/))) {
      flushPara();
      if (list !== 'ol') {
        closeList();
        html.push('<ol>');
        list = 'ol';
      }
      html.push(`<li>${inline(m[1])}</li>`);
    } else if ((m = line.match(/^>\s?(.*)$/))) {
      flushPara();
      closeList();
      html.push(`<blockquote>${inline(m[1])}</blockquote>`);
    } else {
      closeList();
      para.push(line.trim());
    }
  }
  flushPara();
  closeList();
  return html.join('\n');
}

/** A complete, self-contained public page. */
export function htmlPage(title: string, bodyHtml: string, appName: string): string {
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>${escapeHtml(title)} | ${escapeHtml(appName)}</title>` +
    `<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:0 auto;padding:24px 16px;line-height:1.6;color:#222}` +
    `h1{color:#AD1457}blockquote{margin:12px 0;padding:8px 12px;background:#fff4e5;border-left:4px solid #f59e0b}` +
    `a{color:#AD1457}input,textarea,button{font:inherit;padding:8px;margin:4px 0;width:100%;box-sizing:border-box}button{width:auto;background:#AD1457;color:#fff;border:0;border-radius:6px;padding:10px 20px}</style>` +
    `</head><body><h1>${escapeHtml(title)}</h1>${bodyHtml}</body></html>`
  );
}

import type { Response } from 'express';

/** Sends a public HTML page with a CSP that allows its inline style (and, for forms, posting back to the same site). */
export function sendHtml(res: Response, status: number, html: string, options: { form?: boolean } = {}): void {
  res
    .status(status)
    .setHeader(
      'Content-Security-Policy',
      `default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action ${options.form ? "'self'" : "'none'"}`
    );
  res.type('text/html').send(html);
}
