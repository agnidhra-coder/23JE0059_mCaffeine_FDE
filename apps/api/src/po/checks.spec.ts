import { expectedLineTotalPaise, runChecks, type PoForCheck } from './checks';

const sample1Lines = [
  { quantityMilli: 500_000, unitPricePaise: 12_000, lineTotalPaise: 6_000_000 },
  { quantityMilli: 300_000, unitPricePaise: 9_500, lineTotalPaise: 2_850_000 },
  { quantityMilli: 200_000, unitPricePaise: 18_000, lineTotalPaise: 3_600_000 },
  { quantityMilli: 150_000, unitPricePaise: 21_000, lineTotalPaise: 3_150_000 },
  { quantityMilli: 400_000, unitPricePaise: 24_550, lineTotalPaise: 9_820_000 },
];

const base = (over: Partial<PoForCheck> = {}): PoForCheck => ({
  poNumber: 'PO-2026-001',
  poDate: '2026-11-15',
  vendorName: 'ABC Industries',
  documentTotalPaise: 25_420_000,
  lineItems: sample1Lines,
  ...over,
});

describe('runChecks', () => {
  it('passes sample 1 (₹2,54,200)', () => {
    const r = runChecks(base());
    expect(r.ok).toBe(true);
    expect(r.calculatedTotalPaise).toBe(25_420_000);
    expect(r.totalsMatch).toBe(true);
  });

  it('flags sample 2: lines ₹1,24,500 vs printed ₹1,42,500', () => {
    const r = runChecks(base({ documentTotalPaise: 14_250_000, lineItems: sample1Lines.slice(0, 3) }));
    expect(r.ok).toBe(false);
    expect(r.totalsMatch).toBe(false);
    expect(r.issues).toEqual([expect.objectContaining({ field: 'documentTotal', code: 'po_maths' })]);
  });

  it('tolerates differences up to ₹1', () => {
    expect(runChecks(base({ documentTotalPaise: 25_420_100 })).ok).toBe(true);
    expect(runChecks(base({ documentTotalPaise: 25_420_101 })).ok).toBe(false);
  });

  it('flags a line whose qty × price ≠ line total (₹1,20,000 typed as ₹12,000)', () => {
    const lines = [{ quantityMilli: 1_000_000, unitPricePaise: 12_000, lineTotalPaise: 1_200_000 }];
    const r = runChecks(base({ lineItems: lines, documentTotalPaise: 1_200_000 }));
    expect(r.issues).toEqual([expect.objectContaining({ field: 'lineItems.0.lineTotal', code: 'line_maths' })]);
  });

  it('requires header fields', () => {
    const r = runChecks({ poNumber: ' ', poDate: null, vendorName: null, documentTotalPaise: null, lineItems: [] });
    expect(r.issues.map((i) => i.field)).toEqual(['poNumber', 'poDate', 'vendorName', 'documentTotal']);
  });

  it('rejects zero / negative quantity and price', () => {
    const r = runChecks(base({ lineItems: [{ quantityMilli: 0, unitPricePaise: -100, lineTotalPaise: 0 }], documentTotalPaise: 100 }));
    expect(r.issues.map((i) => i.code)).toEqual(expect.arrayContaining(['not_positive']));
    expect(r.ok).toBe(false);
  });

  it('says "Line items not checked" instead of passing silently when there are no lines', () => {
    const r = runChecks(base({ lineItems: [] }));
    expect(r.ok).toBe(true);
    expect(r.lineItemsChecked).toBe(false);
    expect(r.totalsMatch).toBeNull();
    expect(r.warnings[0]).toMatch(/Line items not checked/);
  });
});

describe('expectedLineTotalPaise', () => {
  it('handles fractional quantities and big numbers without float error', () => {
    expect(expectedLineTotalPaise(12_500, 1_000)).toBe(12_500); // 12.5 × ₹10 = ₹125
    expect(expectedLineTotalPaise(400_000, 24_550)).toBe(9_820_000);
    expect(expectedLineTotalPaise(1_000_000_000, 10_000_000)).toBe(10_000_000_000_000); // 1M × ₹1L
  });
});
