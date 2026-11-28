import { Injectable, Logger } from '@nestjs/common';
import { EMPTY_MANUAL, type ExtractedPo, type ExtractionMethod } from './extraction.types';
import { ocrConfidence, ocrWordsToLines, type OcrPage } from './ocr-lines';
import { readTextLines, type TextLine } from './pdf-text';
import { parsePo } from './po-parser';
import { assessReadability } from './readability';

/**
 * Reads a PO PDF from its text layer (L1 header + total, L2 line items).
 * If the PDF has no usable text — a scan, or a garbled text layer like
 * sample 4 — it says so and returns an empty form for manual entry, rather
 * than filling the form with garbage. OCR results (words recognised in the
 * browser) go through exactly the same readability check and parser.
 */
@Injectable()
export class ExtractionService {
  private readonly logger = new Logger(ExtractionService.name);

  async extract(pdf: Buffer): Promise<ExtractedPo> {
    const started = Date.now();
    const { lines, pageCount } = await readTextLines(pdf);
    const result = this.fromLines(lines, 'text_layer');
    this.logger.log(`PDF (${pageCount} pages) read in ${Date.now() - started}ms → ${result.method}, ${result.lineItems.length} lines`);
    return result;
  }

  /** OCR words → lines → same parser. Returns method 'manual' if even OCR found nothing usable. */
  fromOcr(pages: OcrPage[]): ExtractedPo {
    const lines = ocrWordsToLines(pages);
    const { average, lowConfidenceWords } = ocrConfidence(pages);
    const result = this.fromLines(lines, 'ocr');
    if (result.method === 'ocr') {
      result.note =
        `Scanned with OCR from the page image (average confidence ${average.toFixed(0)}%` +
        (lowConfidenceWords ? `, ${lowConfidenceWords} unclear word${lowConfidenceWords === 1 ? '' : 's'}` : '') +
        '). OCR can misread characters — compare every value with the PDF before submitting. ' +
        (result.note ?? '').replace(/^Scanned automatically[^.]*\.\s*/, '');
    }
    this.logger.log(`OCR result → ${result.method}, ${result.lineItems.length} lines, avg conf ${average.toFixed(0)}%`);
    return result;
  }

  private fromLines(lines: TextLine[], method: Exclude<ExtractionMethod, 'manual'>): ExtractedPo {
    const text = lines.map((l) => l.text).join('\n');
    const readability = assessReadability(text);

    if (!readability.ok) {
      this.logger.log(`Unreadable (${readability.reason}, normal chars ${(readability.normalRatio * 100).toFixed(0)}%)`);
      if (method === 'ocr') {
        return EMPTY_MANUAL("OCR couldn't find readable PO text on this page. Please type the details from the PDF.");
      }
      return EMPTY_MANUAL(
        readability.reason === 'no_text'
          ? "This PDF has no text layer — it looks like a scanned image, so it can't be read automatically. You can try OCR, or type the details from the PDF."
          : "This PDF's text layer is garbled (it looks normal on screen, but the text inside is unreadable), so it can't be read automatically. You can try OCR, or type the details from the PDF.",
      );
    }

    const parsed = parsePo(lines);
    const missing = [
      !parsed.poNumber && 'PO number',
      !parsed.poDate && 'date',
      !parsed.vendorName && 'vendor',
      !parsed.documentTotal && 'PO total',
    ].filter(Boolean) as string[];

    if (missing.length === 4 && parsed.lineItems.length === 0) {
      return EMPTY_MANUAL("The text in this PDF doesn't look like a purchase order we recognise. Please enter the details by hand.");
    }

    const notes = ["Scanned automatically from the PDF's text layer — please review before submitting."];
    if (missing.length) notes.push(`Not found in the PDF: ${missing.join(', ')}.`);
    if (!parsed.lineItems.length) notes.push('Line items could not be read; add them by hand.');
    return { method, note: notes.join(' '), ...parsed };
  }
}
