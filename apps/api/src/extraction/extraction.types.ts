export type ExtractionMethod = 'text_layer' | 'ocr' | 'manual';

/** What the PDF reader hands to the PO service. Values are raw strings from the document. */
export interface ExtractedPo {
  method: ExtractionMethod;
  /** Shown to the user, e.g. why the PDF couldn't be read automatically. */
  note: string | null;
  poNumber: string | null;
  poDate: string | null; // ISO, already parsed
  vendorName: string | null;
  documentTotal: string | null;
  lineItems: {
    sku: string | null;
    description: string | null;
    quantity: string | null;
    unitPrice: string | null;
    lineTotal: string | null;
  }[];
}

export const EMPTY_MANUAL = (note: string): ExtractedPo => ({
  method: 'manual',
  note,
  poNumber: null,
  poDate: null,
  vendorName: null,
  documentTotal: null,
  lineItems: [],
});
