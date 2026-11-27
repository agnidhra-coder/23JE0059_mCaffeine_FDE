/**
 * Positioned lines → PO fields. Pure (no PDF library), so it is unit-tested on
 * line fixtures and will also accept OCR output later.
 *
 * Header (L1): find a label item, take the value after it on the same item,
 * the next item on the line, or the item directly below (boxed templates).
 * Line items (L2): find the table header row, use each header cell's x-span as
 * a column, assign every cell below to the column it overlaps most. A line
 * with only description text is a wrapped description → appended to the row above.
 *
 * Values are returned as raw strings; the PO service parses/validates them,
 * so anything that isn't a clean number becomes empty instead of garbage.
 */
import { parseDateToIso, parseMoneyToPaise } from '../po/parsing';
import type { ExtractedPo } from './extraction.types';
import type { TextItem, TextLine } from './pdf-text';

type Field = Omit<ExtractedPo, 'method' | 'note' | 'lineItems'>;
type Column = 'sr' | 'sku' | 'description' | 'quantity' | 'unitPrice' | 'lineTotal';

// Labels seen in the samples and the brief ("PO Number", "Order No.", "P.O. #", "Purchase Order No.").
const PO_NUMBER_LABEL = /^(?:purchase\s+order|p\.?\s?o\.?|order)\s*(?:number|no\.?|num\.?|#)/i;
const DATE_LABEL = /^(?:(?:purchase\s+order|p\.?\s?o\.?|order)\s+)?date\b/i;
const VENDOR_LABEL = /^(?:vendor|supplier)(?:\s+name)?\b/i;
const TOTAL_LABEL = /^(?:(?:p\.?\s?o\.?|grand|net)\s+)?total(?:\s+amount)?\b|^amount\s+payable\b/i;
const STOP_TABLE = /^(?:terms|notes?|amount\s+in\s+words|authori[sz]ed)\b/i;

const MONEY_IN_TEXT = /(?:₹|rs\.?|inr)?\s*\d[\d,]*(?:\.\d{1,2})?(?:\/-)?/gi;
const DATE_IN_TEXT = /\b\d{1,2}[-/.]\d{1,2}[-/.]\d{4}\b|\b\d{1,2}[\s-]+[A-Za-z]{3,9}[\s-,]+\d{4}\b|\b\d{4}-\d{2}-\d{2}\b/;

export function parsePo(lines: TextLine[]): Omit<ExtractedPo, 'method' | 'note'> {
  const header: Field = {
    poNumber: findPoNumber(lines),
    poDate: findDate(lines),
    vendorName: findVendor(lines),
    documentTotal: findTotal(lines),
  };
  return { ...header, lineItems: findLineItems(lines) };
}

// ───────────── header ─────────────

/** Text following a label: rest of the same item → next item(s) on the line → item just below. */
function valuesAfterLabel(lines: TextLine[], label: RegExp): string[] {
  const found: string[] = [];
  lines.forEach((line, li) => {
    line.items.forEach((item, ii) => {
      const s = item.str.trim();
      const m = label.exec(s);
      if (!m) return;
      const rest = stripSeparators(s.slice(m[0].length));
      if (rest) return found.push(rest);
      // The next item on the line counts only if it's clearly this label's value
      // ("Vendor" | ": ABC Industries"). In boxed templates the next item is the
      // neighbouring box's label ("Order Date"), so we look below instead.
      const nextItem = line.items[ii + 1];
      const gap = nextItem ? nextItem.x - (item.x + item.w) : Infinity;
      const next = nextItem && (/^\s*:/.test(nextItem.str) || gap < 25) ? stripSeparators(nextItem.str) : '';
      if (next) return found.push(next);
      const below = itemBelow(lines, li, item);
      if (below) found.push(stripSeparators(below.str));
    });
  });
  return found;
}

function itemBelow(lines: TextLine[], li: number, item: TextItem): TextItem | undefined {
  const next = lines[li + 1];
  if (!next || next.page !== lines[li].page || lines[li].y - next.y > 40) return undefined;
  return next.items.find((i) => Math.abs(i.x - item.x) < 30);
}

const stripSeparators = (s: string) => s.replace(/^[\s:#.\-–]+/, '').trim();

function findPoNumber(lines: TextLine[]): string | null {
  for (const v of valuesAfterLabel(lines, PO_NUMBER_LABEL)) {
    const token = v.split(/\s+/)[0];
    if (/^[A-Z0-9][A-Z0-9/_.-]{2,39}$/i.test(token) && /\d/.test(token)) return token;
  }
  return null;
}

function findDate(lines: TextLine[]): string | null {
  for (const v of valuesAfterLabel(lines, DATE_LABEL)) {
    const m = DATE_IN_TEXT.exec(v);
    if (m && parseDateToIso(m[0])) return parseDateToIso(m[0]);
  }
  return null;
}

function findVendor(lines: TextLine[]): string | null {
  for (const v of valuesAfterLabel(lines, VENDOR_LABEL)) {
    if (/[A-Za-z]{2,}/.test(v) && v.length <= 200) return v;
  }
  return null;
}

/** The last "Total" line on the document that carries an amount (skips table header cells like "Total"). */
function findTotal(lines: TextLine[]): string | null {
  for (let li = lines.length - 1; li >= 0; li--) {
    const line = lines[li];
    for (let ii = 0; ii < line.items.length; ii++) {
      const s = line.items[ii].str.trim();
      const m = TOTAL_LABEL.exec(s);
      if (!m) continue;
      const after = [s.slice(m[0].length), ...line.items.slice(ii + 1).map((i) => i.str)].join(' ');
      const money = lastMoney(after);
      if (money) return money;
    }
  }
  return null;
}

function lastMoney(text: string): string | null {
  const candidates = (text.match(MONEY_IN_TEXT) ?? []).map((m) => m.trim()).filter((m) => parseMoneyToPaise(m) !== null);
  return candidates.length ? candidates[candidates.length - 1] : null;
}

// ───────────── line items ─────────────

function classifyHeader(text: string): Column | null {
  const t = text.trim();
  if (/^(sr\.?|s\.?\s?no\.?|#|no\.?)$/i.test(t)) return 'sr';
  if (/description|particulars|product\s+name|item\s+name/i.test(t)) return 'description';
  if (/^(sku|item\s*code|code|part\s*no\.?)\b/i.test(t)) return 'sku';
  if (/^(qty|quantity)\b/i.test(t)) return 'quantity';
  if (/unit\s*price|rate|price/i.test(t)) return 'unitPrice';
  if (/amount|line\s*total|^total|value/i.test(t)) return 'lineTotal';
  return null;
}

interface ColumnSpan {
  col: Column;
  x0: number;
  x1: number;
}

function findLineItems(lines: TextLine[]): ExtractedPo['lineItems'] {
  const headerIdx = lines.findIndex((l) => {
    const cols = new Set(l.items.map((i) => classifyHeader(i.str)));
    return cols.has('quantity') && (cols.has('lineTotal') || cols.has('unitPrice')) && (cols.has('sku') || cols.has('description'));
  });
  if (headerIdx < 0) return [];

  const spans: ColumnSpan[] = lines[headerIdx].items
    .map((i) => ({ col: classifyHeader(i.str), x0: i.x, x1: i.x + i.w }))
    .filter((s): s is ColumnSpan => s.col !== null);

  const rows: Record<Column, string | null>[] = [];
  for (const line of lines.slice(headerIdx + 1)) {
    const first = line.items[0]?.str.trim() ?? '';
    if (STOP_TABLE.test(first) || line.items.some((i) => TOTAL_LABEL.test(i.str.trim()))) break;
    if (lines[headerIdx].page === line.page && classifyHeaderRow(line)) continue; // repeated header

    const cells: Partial<Record<Column, string>> = {};
    for (const item of line.items) {
      const col = columnFor(item, spans);
      cells[col] = cells[col] ? `${cells[col]} ${item.str.trim()}` : item.str.trim();
    }
    const hasNumbers = !!(cells.quantity || cells.unitPrice || cells.lineTotal);
    if (hasNumbers) {
      rows.push({
        sr: cells.sr ?? null,
        sku: cells.sku ?? null,
        description: cells.description ?? null,
        quantity: cells.quantity ?? null,
        unitPrice: cells.unitPrice ?? null,
        lineTotal: cells.lineTotal ?? null,
      });
    } else if (rows.length && (cells.description || cells.sku) && !cells.sr) {
      // Wrapped description (e.g. "...Arabica Extract" / "and Walnut Shell 250g").
      const last = rows[rows.length - 1];
      const extra = [cells.sku, cells.description].filter(Boolean).join(' ');
      last.description = last.description ? `${last.description} ${extra}` : extra;
    }
  }

  return rows.map((r) => ({
    sku: r.sku,
    description: r.description,
    quantity: r.quantity,
    unitPrice: r.unitPrice,
    lineTotal: r.lineTotal,
  }));
}

function classifyHeaderRow(line: TextLine): boolean {
  return line.items.filter((i) => classifyHeader(i.str) !== null).length >= 3;
}

/** Column whose header span overlaps the cell most; if none overlap, the nearest by centre. */
function columnFor(item: TextItem, spans: ColumnSpan[]): Column {
  const x0 = item.x;
  const x1 = item.x + item.w;
  let best: ColumnSpan | null = null;
  let bestOverlap = 0;
  for (const s of spans) {
    const overlap = Math.min(x1, s.x1) - Math.max(x0, s.x0);
    if (overlap > bestOverlap) {
      best = s;
      bestOverlap = overlap;
    }
  }
  if (best) return best.col;
  const centre = (x0 + x1) / 2;
  return spans.reduce((a, b) => (Math.abs((a.x0 + a.x1) / 2 - centre) <= Math.abs((b.x0 + b.x1) / 2 - centre) ? a : b)).col;
}
