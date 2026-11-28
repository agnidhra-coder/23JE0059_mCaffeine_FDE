/**
 * OCR words → the same positioned lines the text-layer reader produces, so
 * the existing parser and checks run unchanged on scanned POs.
 *
 * Input: words with boxes in PDF points, origin top-left (the browser converts
 * from image pixels). OCR gives single words; table cells and labels are
 * phrases, so words separated by a normal word space are merged into one
 * item, while the wide gaps between columns keep cells apart.
 */
import type { TextItem, TextLine } from './pdf-text';

export interface OcrWord {
  text: string;
  x: number; // left
  y: number; // top
  w: number;
  h: number;
  conf: number; // 0-100
}

export interface OcrPage {
  width: number;
  height: number;
  words: OcrWord[];
}

/** Classic OCR confusions, fixed only inside tokens that are clearly numbers. */
export function fixNumericToken(t: string): string {
  // At least one real digit, and nothing but digits, look-alike letters and
  // separators — so real words ("HY-305", "Lip", "SKU") are never touched.
  const prefix = /^(₹|rs\.?|inr)/i.exec(t)?.[0] ?? '';
  const body = t.slice(prefix.length);
  if (!/\d/.test(body) || !/^[\dOoIlS,.\-/]+$/.test(body)) return t;
  return prefix + t.slice(prefix.length).replace(/[Oo]/g, '0').replace(/[Il]/g, '1').replace(/S/g, '5');
}

export function ocrWordsToLines(pages: OcrPage[]): TextLine[] {
  const lines: TextLine[] = [];
  pages.forEach((page, pi) => {
    const words = page.words
      .filter((w) => w.text.trim() !== '')
      .map((w) => ({ ...w, text: fixNumericToken(w.text.trim()), mid: w.y + w.h / 2 }))
      .sort((a, b) => a.mid - b.mid || a.x - b.x);
    if (!words.length) return;
    const heights = words.map((w) => w.h).sort((a, b) => a - b);
    const typicalH = heights[Math.floor(heights.length / 2)];

    // Group into rows: a word joins a row if its vertical centre is close.
    const rows: (typeof words)[] = [];
    for (const w of words) {
      const row = rows.find((r) => Math.abs(r[0].mid - w.mid) <= typicalH * 0.5);
      if (row) row.push(w);
      else rows.push([w]);
    }

    for (const row of rows) {
      row.sort((a, b) => a.x - b.x);
      const items: TextItem[] = [];
      let prevRight = -Infinity;
      for (const w of row) {
        const last = items[items.length - 1];
        // A gap under ~0.9× the text height is a word space, not a column gap.
        if (last && w.x - prevRight < typicalH * 0.9) {
          last.str += ` ${w.text}`;
          last.w = w.x + w.w - last.x;
        } else {
          items.push({ str: w.text, x: w.x, w: w.w });
        }
        prevRight = w.x + w.w;
      }
      const bottom = Math.max(...row.map((w) => w.y + w.h));
      lines.push({ page: pi + 1, y: page.height - bottom, items, text: items.map((i) => i.str).join('  ') });
    }
  });
  // Same order as the text-layer reader: page by page, top to bottom.
  return lines.sort((a, b) => a.page - b.page || b.y - a.y);
}

export function ocrConfidence(pages: OcrPage[]): { average: number; lowConfidenceWords: number } {
  const words = pages.flatMap((p) => p.words).filter((w) => w.text.trim());
  if (!words.length) return { average: 0, lowConfidenceWords: 0 };
  const average = words.reduce((s, w) => s + w.conf, 0) / words.length;
  return { average, lowConfidenceWords: words.filter((w) => w.conf < 60).length };
}
