/**
 * Pure parsers shared by PDF extraction and the API's form input.
 * Money becomes integer paise and quantities integer milli-units, using string
 * arithmetic only — no floats anywhere ("₹1,20,000" must never become 119999.99).
 */

const CURRENCY = /(₹|\brs\.?|\binr\b)/gi;

/**
 * "₹1,24,500.00" | "Rs. 124500" | "INR 1,24,500" | "124,500" | "124500/-" → 12450000 paise.
 * Returns null if the text isn't a plain amount (so garbage never becomes a number).
 * Negative amounts parse (as negatives) so the checks can say "must be positive".
 */
export function parseMoneyToPaise(input: unknown): number | null {
  if (typeof input === 'number') input = String(input);
  if (typeof input !== 'string') return null;
  let s = input.replace(CURRENCY, '').replace(/\/-$/, '').replace(/[\s,]/g, '');
  let sign = 1;
  if (s.startsWith('-')) {
    sign = -1;
    s = s.slice(1);
  }
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const paise = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(paise) ? sign * paise : null;
}

/** "1,200" | "500" | "12.5" → milli-units (1200000, 500000, 12500). Up to 3 decimals. */
export function parseQuantityToMilli(input: unknown): number | null {
  if (typeof input === 'number') input = String(input);
  if (typeof input !== 'string') return null;
  let s = input.replace(/[\s,]/g, '');
  let sign = 1;
  if (s.startsWith('-')) {
    sign = -1;
    s = s.slice(1);
  }
  const m = /^(\d+)(?:\.(\d{1,3}))?$/.exec(s);
  if (!m) return null;
  const milli = Number(m[1]) * 1000 + Number((m[2] ?? '').padEnd(3, '0'));
  return Number.isSafeInteger(milli) ? sign * milli : null;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

/**
 * Day-first dates → ISO "YYYY-MM-DD", or null if not a real calendar date.
 * Accepts 15-11-2026, 15/11/2026, 15.11.2026, 15 Nov 2026, 15-Nov-2026, and ISO 2026-11-15
 * (what an <input type="date"> sends).
 */
export function parseDateToIso(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const s = input.trim();
  let y: number, mo: number, d: number;
  let m: RegExpExecArray | null;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) {
    [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  } else if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s))) {
    [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  } else if ((m = /^(\d{1,2})[\s-]+([a-z]{3,9})[\s-,]+(\d{4})$/i.exec(s))) {
    const month = MONTHS[m[2].toLowerCase().slice(0, m[2].toLowerCase().startsWith('sept') ? 4 : 3)];
    if (!month) return null;
    [d, mo, y] = [Number(m[1]), month, Number(m[3])];
  } else {
    return null;
  }
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** 12450000 → "124500.00" (API wire format; the UI formats it as ₹1,24,500.00). */
export function paiseToDecimal(paise: number | null): string | null {
  if (paise === null) return null;
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** 1200000 → "1200", 12500 → "12.5" */
export function milliToDecimal(milli: number | null): string | null {
  if (milli === null) return null;
  const sign = milli < 0 ? '-' : '';
  const abs = Math.abs(milli);
  const frac = String(abs % 1000).padStart(3, '0').replace(/0+$/, '');
  return `${sign}${Math.floor(abs / 1000)}${frac ? '.' + frac : ''}`;
}

/** Postgres NUMERIC comes back as a string like "500.000". */
export function numericToMilli(v: string | null): number | null {
  return v === null ? null : parseQuantityToMilli(v);
}

/** PO numbers are compared case/space-insensitively: " po-2026-001 " == "PO-2026-001". */
export function normalisePoNumber(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const s = input.trim().replace(/\s+/g, '').toUpperCase();
  return s || null;
}
