// Browser-side OCR for PDFs whose text layer is unusable (scans, garbled layers).
// The page is rendered with pdf.js and read with tesseract.js in a Web Worker,
// so the document never goes to a third-party OCR service. Only the words and
// their positions are sent to our API, which runs the normal parser + checks.

import type { Page as TessPage, Worker as TessWorker } from "tesseract.js";

export interface OcrWord { text: string; x: number; y: number; w: number; h: number; conf: number }
export interface OcrPage { width: number; height: number; words: OcrWord[] }

const MAX_PAGES = 3;
const SCALE = 3; // ≈216 dpi: sharp enough for small table text, still fast

/**
 * Black-and-white the page: grey shading (table headers, boxes) becomes white
 * and only dark ink stays. Tesseract skips text on grey backgrounds otherwise.
 */
function binarise(canvas: HTMLCanvasElement, threshold = 165) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const v = lum < threshold ? 0 : 255;
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
}

function wordsOf(out: TessPage): OcrWord[] {
  const words: OcrWord[] = [];
  for (const block of out.blocks ?? []) {
    for (const para of block.paragraphs) {
      for (const line of para.lines) {
        for (const w of line.words) {
          if (!w.text.trim()) continue;
          words.push({
            text: w.text.slice(0, 100),
            x: w.bbox.x0 / SCALE,
            y: w.bbox.y0 / SCALE,
            w: (w.bbox.x1 - w.bbox.x0) / SCALE,
            h: (w.bbox.y1 - w.bbox.y0) / SCALE,
            conf: Math.max(0, Math.min(100, w.confidence)),
          });
        }
      }
    }
  }
  return words;
}

/** Share of the smaller box covered by the overlap of two word boxes. */
function overlap(a: OcrWord, b: OcrWord) {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return (ix * iy) / Math.max(1e-6, Math.min(a.w * a.h, b.w * b.h));
}

/** Keep every word of the primary pass; add words from the other pass only where nothing was found. */
function mergePasses(primary: OcrWord[], extra: OcrWord[]): OcrWord[] {
  return [...primary, ...extra.filter((e) => !primary.some((p) => overlap(p, e) > 0.3))];
}

export async function ocrPdf(pdfUrl: string, onProgress: (message: string) => void): Promise<OcrPage[]> {
  onProgress("Loading the PDF…");
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const data = await (await fetch(pdfUrl)).arrayBuffer();
  const doc = await pdfjs.getDocument({ data }).promise;

  onProgress("Starting the OCR engine (first time downloads ~10 MB)…");
  const { createWorker, PSM } = await import("tesseract.js");
  const pages = Math.min(doc.numPages, MAX_PAGES);
  let label = "";
  const worker: TessWorker = await createWorker("eng", 1, {
    logger: (m) => {
      if (m.status === "recognizing text") onProgress(`${label} ${Math.round(m.progress * 100)}%`);
    },
  });

  try {
    const result: OcrPage[] = [];
    for (let pageNo = 1; pageNo <= pages; pageNo++) {
      const page = await doc.getPage(pageNo);
      const base = page.getViewport({ scale: 1 }); // PDF points
      const viewport = page.getViewport({ scale: SCALE });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport }).promise;

      // Two passes, because each catches what the other misses:
      //  1. the page as rendered, automatic layout → boxed totals and header fields
      //  2. black-and-white, sparse-text mode      → shaded table headers and cell values
      label = `Reading page ${pageNo} of ${pages} (pass 1 of 2)…`;
      await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
      const pass1 = wordsOf((await worker.recognize(canvas, {}, { blocks: true })).data);

      binarise(canvas);
      label = `Reading page ${pageNo} of ${pages} (pass 2 of 2)…`;
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
      const pass2 = wordsOf((await worker.recognize(canvas, {}, { blocks: true })).data);

      result.push({ width: base.width, height: base.height, words: mergePasses(pass2, pass1) });
    }
    return result;
  } finally {
    await worker.terminate();
    await doc.cleanup().catch(() => undefined);
  }
}
