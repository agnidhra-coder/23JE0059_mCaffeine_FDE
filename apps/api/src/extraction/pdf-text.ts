/**
 * PDF text layer → positioned lines.
 * pdf.js gives text "items" (runs of text) with x/y coordinates. We group items
 * with (almost) the same y into a line and sort them left→right; keeping each
 * item's x lets the parser map table cells to columns.
 */

export interface TextItem {
  str: string;
  x: number; // left edge (PDF points)
  w: number; // width
}

export interface TextLine {
  page: number;
  y: number; // baseline; larger = higher on the page
  items: TextItem[];
  text: string; // items joined with two spaces (keeps cell boundaries visible)
}

const SAME_LINE_TOLERANCE = 3; // points
const JOIN_GAP = 1.5; // items closer than this are one word split by the PDF writer

export async function readTextLines(pdf: Buffer, maxPages = 10): Promise<{ lines: TextLine[]; pageCount: number }> {
  // unpdf is ESM-only; with "module": "nodenext" this stays a real dynamic import.
  const { getDocumentProxy } = await import('unpdf');
  const doc = await getDocumentProxy(new Uint8Array(pdf));
  const lines: TextLine[] = [];
  try {
    const pages = Math.min(doc.numPages, maxPages);
    for (let p = 1; p <= pages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const raw = content.items
        .filter((it): it is typeof it & { str: string; transform: number[]; width: number } => 'str' in it)
        .filter((it) => it.str.trim() !== '')
        .map((it) => ({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width }));

      raw.sort((a, b) => b.y - a.y || a.x - b.x);
      const pageLines: { y: number; items: TextItem[] }[] = [];
      for (const it of raw) {
        const line = pageLines.find((l) => Math.abs(l.y - it.y) <= SAME_LINE_TOLERANCE);
        if (line) line.items.push({ str: it.str, x: it.x, w: it.w });
        else pageLines.push({ y: it.y, items: [{ str: it.str, x: it.x, w: it.w }] });
      }
      pageLines.sort((a, b) => b.y - a.y);
      for (const l of pageLines) {
        const items = mergeTouching(l.items.sort((a, b) => a.x - b.x));
        lines.push({ page: p, y: l.y, items, text: items.map((i) => i.str.trim()).join('  ') });
      }
    }
    return { lines, pageCount: doc.numPages };
  } finally {
    await doc.cleanup().catch(() => undefined); // free parsed pages/fonts (Render has 512 MB)
  }
}

/** Some PDF writers emit one item per character; glue items that touch. */
function mergeTouching(items: TextItem[]): TextItem[] {
  const out: TextItem[] = [];
  for (const it of items) {
    const prev = out[out.length - 1];
    if (prev && it.x - (prev.x + prev.w) < JOIN_GAP && !prev.str.endsWith(' ') && !it.str.startsWith(' ')) {
      prev.str += it.str;
      prev.w = it.x + it.w - prev.x;
    } else {
      out.push({ ...it });
    }
  }
  return out;
}
