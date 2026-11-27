import { Injectable, Logger } from '@nestjs/common';
import { EMPTY_MANUAL, type ExtractedPo } from './extraction.types';
import { readTextLines } from './pdf-text';
import { parsePo } from './po-parser';
import { assessReadability } from './readability';

/**
 * Reads a PO PDF from its text layer (L1 header + total, L2 line items).
 * If the PDF has no usable text — a scan, or a garbled text layer like
 * sample 4 — it says so and returns an empty form for manual entry, rather
 * than filling the form with garbage.
 */
@Injectable()
export class ExtractionService {
  private readonly logger = new Logger(ExtractionService.name);

  async extract(pdf: Buffer): Promise<ExtractedPo> {
    const started = Date.now();
    const { lines, pageCount } = await readTextLines(pdf);
    const text = lines.map((l) => l.text).join('\n');
    const readability = assessReadability(text);

    if (!readability.ok) {
      this.logger.log(`PDF unreadable (${readability.reason}, normal chars ${(readability.normalRatio * 100).toFixed(0)}%, ${pageCount} pages)`);
      return EMPTY_MANUAL(
        readability.reason === 'no_text'
          ? "This PDF has no text layer — it looks like a scanned image, so it can't be read automatically. Please type the details from the PDF."
          : "This PDF's text layer is garbled (it looks normal on screen, but the text inside is unreadable), so it can't be read automatically. Please type the details from the PDF.",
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

    const notes = ["Read automatically from the PDF's text layer — please review before submitting."];
    if (missing.length) notes.push(`Not found in the PDF: ${missing.join(', ')}.`);
    if (!parsed.lineItems.length) notes.push('Line items could not be read; add them by hand.');
    this.logger.log(`PDF read in ${Date.now() - started}ms: ${parsed.lineItems.length} lines, missing [${missing.join(', ')}]`);

    return { method: 'text_layer', note: notes.join(' '), ...parsed };
  }
}
