/**
 * The PO checks from the brief (section 5), as one pure function.
 * Used when a PDF is extracted, when a PO is saved, and — authoritatively —
 * again on submit, on what is stored in the DB (never on what the browser says).
 * Check 5 (duplicates) is the database's UNIQUE constraint, not code here.
 */

export interface LineForCheck {
  quantityMilli: number | null;
  unitPricePaise: number | null;
  lineTotalPaise: number | null;
}

export interface PoForCheck {
  poNumber: string | null;
  poDate: string | null;
  vendorName: string | null;
  documentTotalPaise: number | null;
  lineItems: LineForCheck[];
}

export interface CheckIssue {
  /** Form field path, e.g. "documentTotal" or "lineItems.2.quantity" — the UI highlights it. */
  field: string;
  code: 'required' | 'not_positive' | 'line_maths' | 'po_maths';
  message: string;
}

export interface CheckResult {
  ok: boolean; // true = submit allowed
  issues: CheckIssue[];
  calculatedTotalPaise: number | null; // sum of line totals (null if no lines)
  /** true / false, or null when there are no line items ("Line items not checked"). */
  totalsMatch: boolean | null;
  lineItemsChecked: boolean;
  warnings: string[];
}

export const TOLERANCE_PAISE = 100; // ₹1, per the brief

const rupees = (p: number) =>
  `₹${(p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function runChecks(po: PoForCheck): CheckResult {
  const issues: CheckIssue[] = [];
  const warnings: string[] = [];

  // 1. Required fields
  if (!po.poNumber?.trim()) issues.push({ field: 'poNumber', code: 'required', message: 'PO number is required.' });
  if (!po.poDate) issues.push({ field: 'poDate', code: 'required', message: 'PO date is required.' });
  if (!po.vendorName?.trim()) issues.push({ field: 'vendorName', code: 'required', message: 'Vendor name is required.' });
  if (po.documentTotalPaise === null) {
    issues.push({ field: 'documentTotal', code: 'required', message: 'PO total is required.' });
  } else if (po.documentTotalPaise <= 0) {
    issues.push({ field: 'documentTotal', code: 'not_positive', message: 'PO total must be more than zero.' });
  }

  // 2. Valid numbers + 3. Line maths
  po.lineItems.forEach((li, i) => {
    const n = i + 1;
    const f = (name: string) => `lineItems.${i}.${name}`;
    if (li.quantityMilli === null) issues.push({ field: f('quantity'), code: 'required', message: `Line ${n}: quantity is required.` });
    else if (li.quantityMilli <= 0) issues.push({ field: f('quantity'), code: 'not_positive', message: `Line ${n}: quantity must be positive.` });
    if (li.unitPricePaise === null) issues.push({ field: f('unitPrice'), code: 'required', message: `Line ${n}: unit price is required.` });
    else if (li.unitPricePaise <= 0) issues.push({ field: f('unitPrice'), code: 'not_positive', message: `Line ${n}: unit price must be positive.` });
    if (li.lineTotalPaise === null) issues.push({ field: f('lineTotal'), code: 'required', message: `Line ${n}: line total is required.` });

    if (li.quantityMilli !== null && li.unitPricePaise !== null && li.lineTotalPaise !== null) {
      const expected = expectedLineTotalPaise(li.quantityMilli, li.unitPricePaise);
      if (Math.abs(expected - li.lineTotalPaise) > TOLERANCE_PAISE) {
        issues.push({
          field: f('lineTotal'),
          code: 'line_maths',
          message: `Line ${n}: quantity × unit price = ${rupees(expected)}, but the line total says ${rupees(li.lineTotalPaise)}.`,
        });
      }
    }
  });

  // 4. PO maths
  let calculatedTotalPaise: number | null = null;
  let totalsMatch: boolean | null = null;
  const lineItemsChecked = po.lineItems.length > 0;
  if (!lineItemsChecked) {
    warnings.push('Line items not checked: this PO has no line items, so the total could not be verified.');
  } else if (po.lineItems.every((li) => li.lineTotalPaise !== null)) {
    calculatedTotalPaise = po.lineItems.reduce((sum, li) => sum + (li.lineTotalPaise as number), 0);
    if (po.documentTotalPaise !== null) {
      totalsMatch = Math.abs(calculatedTotalPaise - po.documentTotalPaise) <= TOLERANCE_PAISE;
      if (!totalsMatch) {
        issues.push({
          field: 'documentTotal',
          code: 'po_maths',
          message: `Line items add up to ${rupees(calculatedTotalPaise)}, but the PO total says ${rupees(po.documentTotalPaise)}.`,
        });
      }
    }
  }

  return { ok: issues.length === 0, issues, calculatedTotalPaise, totalsMatch, lineItemsChecked, warnings };
}

/** quantity (milli-units) × unit price (paise), rounded to the nearest paisa, in BigInt to avoid overflow. */
export function expectedLineTotalPaise(quantityMilli: number, unitPricePaise: number): number {
  const product = BigInt(quantityMilli) * BigInt(unitPricePaise); // paise × 1000
  const rounded = (product + 500n) / 1000n;
  return Number(rounded);
}
