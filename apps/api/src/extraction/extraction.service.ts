import { Injectable } from '@nestjs/common';
import { EMPTY_MANUAL, type ExtractedPo } from './extraction.types';

/** Reads a PO PDF. Placeholder until Part 1 (text-layer parsing) is wired in. */
@Injectable()
export class ExtractionService {
  // eslint-disable-next-line @typescript-eslint/require-await
  async extract(_pdf: Buffer): Promise<ExtractedPo> {
    return EMPTY_MANUAL('Automatic reading is not enabled yet. Please enter the PO details by hand.');
  }
}
