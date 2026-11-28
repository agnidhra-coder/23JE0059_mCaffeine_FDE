export type Readability =
  | { ok: true; normalRatio: number }
  | { ok: false; reason: 'no_text' | 'garbled'; normalRatio: number };

const NORMAL_CHAR = /[A-Za-z0-9.,:;/#()&%'"+\-_@₹|*]/;
const ANCHOR_WORDS = /\b(purchase|order|p\.?\s?o\.?|vendor|supplier|qty|quantity|total|amount|date|rate|price|sku|description)\b/gi;

export const MIN_CHARS = 30;
export const MIN_NORMAL_RATIO = 0.85;
export const MIN_ANCHORS = 2;

export function assessReadability(text: string): Readability {
  const chars = [...text.replace(/\s+/g, '')];
  if (chars.length < MIN_CHARS) return { ok: false, reason: 'no_text', normalRatio: 0 };

  const normal = chars.filter((c) => NORMAL_CHAR.test(c)).length;
  const normalRatio = normal / chars.length;
  const anchors = new Set((text.match(ANCHOR_WORDS) ?? []).map((w) => w.toLowerCase().replace(/[\s.]/g, '')));

  if (normalRatio < MIN_NORMAL_RATIO || anchors.size < MIN_ANCHORS) {
    return { ok: false, reason: 'garbled', normalRatio };
  }
  return { ok: true, normalRatio };
}
