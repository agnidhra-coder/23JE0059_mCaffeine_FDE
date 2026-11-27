import type { TextLine } from './pdf-text';
import { parsePo } from './po-parser';
import { assessReadability } from './readability';

/** Build a line from [x, text, width?] cells. */
const L = (y: number, ...cells: [number, string, number?][]): TextLine => {
  const items = cells.map(([x, str, w]) => ({ x, str, w: w ?? str.length * 5 }));
  return { page: 1, y, items, text: items.map((i) => i.str).join('  ') };
};

describe('parsePo — template 1 (samples 1–3)', () => {
  const lines = [
    L(737, [241, 'PURCHASE ORDER']),
    L(705, [50, 'PO Number : PO-2026-001'], [439, 'PO Date : 15-11-2026']),
    L(686, [50, 'Vendor', 32], [93, ': ABC Industries'], [423, 'Delivery : Bhiwandi Warehouse']),
    L(624, [50, 'SKU', 18], [112, 'Description', 51], [352, 'Qty', 16], [404, 'Unit Price', 44], [509, 'Amount', 36]),
    L(600, [50, 'MC-001', 34], [112, 'Body Wash 200ml', 75], [353, '500', 15], [415, '₹120.00', 33], [500, '₹60,000.00', 45]),
    L(540, [50, 'MC-027', 34], [112, 'Coffee Body Scrub with Arabica Extract', 163], [353, '150', 15], [415, '₹210.00', 33], [500, '₹31,500.00', 45]),
    L(526, [112, 'and Walnut Shell 250g', 95]),
    L(475, [309, 'PO TOTAL :', 59], [479, '₹91,500.00', 66]),
    L(427, [50, 'Terms: Prices are inclusive of freight.']),
  ];

  it('reads the header and total', () => {
    const r = parsePo(lines);
    expect(r).toMatchObject({ poNumber: 'PO-2026-001', poDate: '2026-11-15', vendorName: 'ABC Industries', documentTotal: '₹91,500.00' });
  });

  it('reads line items and joins a wrapped description', () => {
    const r = parsePo(lines);
    expect(r.lineItems).toHaveLength(2);
    expect(r.lineItems[1]).toEqual({
      sku: 'MC-027',
      description: 'Coffee Body Scrub with Arabica Extract and Walnut Shell 250g',
      quantity: '150',
      unitPrice: '₹210.00',
      lineTotal: '₹31,500.00',
    });
  });
});

describe('parsePo — template 2 (sample 4 layout: boxed header, Sr. column, Rs., Grand Total)', () => {
  const lines = [
    L(780, [84, 'PEP BRANDS'], [625, 'PURCHASE ORDER']),
    L(744, [75, 'Purchase Order No.', 80], [341, 'Order Date', 45], [608, 'Currency', 40]),
    L(728, [75, 'PO-2026-005', 80], [341, '22/11/2026', 70], [608, 'INR (Rs.)', 50]),
    L(700, [75, 'SUPPLIER', 40], [484, 'DELIVER TO', 50]),
    L(684, [75, 'Green Leaf Naturals', 110], [484, 'PEP Brands – Bhiwandi Warehouse', 200]),
    L(640, [70, 'Sr.', 15], [121, 'Item Code', 50], [227, 'Item Description', 90], [578, 'Qty', 20], [649, 'Rate (Rs.)', 55], [766, 'Amount (Rs.)', 75]),
    L(615, [70, '1', 5], [121, 'HY-305', 40], [227, 'Niacinamide Face Toner 150ml', 150], [575, '600', 20], [680, '88.00', 25], [790, '52,800.00', 50]),
    L(590, [70, '3', 5], [121, 'MC-042', 40], [227, 'Coffee Lip Balm 4.5g', 110], [570, '1,200', 28], [680, '28.50', 25], [790, '34,200.00', 50]),
    L(560, [62, 'Amount in words: Rupees Eighty-Seven Thousand Only', 300], [621, 'Grand Total', 70], [737, 'Rs. 87,000.00', 100]),
  ];

  it('takes values from the box below the label', () => {
    const r = parsePo(lines);
    expect(r).toMatchObject({ poNumber: 'PO-2026-005', poDate: '2026-11-22', vendorName: 'Green Leaf Naturals', documentTotal: 'Rs. 87,000.00' });
  });

  it('ignores the Sr. column and keeps comma quantities', () => {
    const r = parsePo(lines);
    expect(r.lineItems).toEqual([
      { sku: 'HY-305', description: 'Niacinamide Face Toner 150ml', quantity: '600', unitPrice: '88.00', lineTotal: '52,800.00' },
      { sku: 'MC-042', description: 'Coffee Lip Balm 4.5g', quantity: '1,200', unitPrice: '28.50', lineTotal: '34,200.00' },
    ]);
  });
});

describe('parsePo — label variants', () => {
  it.each([
    ['Order No. : ORD/2026/77', 'ORD/2026/77'],
    ['P.O. # : PO-2026-003', 'PO-2026-003'],
    ['PO No: 4500012345', '4500012345'],
  ])('%p → %p', (text, expected) => {
    expect(parsePo([L(700, [50, text, 150])]).poNumber).toBe(expected);
  });

  it('does not mistake "PO Date" for the PO number', () => {
    expect(parsePo([L(700, [50, 'PO Date : 15-11-2026', 100])]).poNumber).toBeNull();
  });

  it('returns no line items when there is no table', () => {
    expect(parsePo([L(700, [50, 'PO Number : PO-1'])]).lineItems).toEqual([]);
  });
});

describe('assessReadability', () => {
  it('accepts a normal PO', () => {
    expect(assessReadability('PURCHASE ORDER PO Number : PO-2026-001 PO Date : 15-11-2026 Qty Amount PO TOTAL : ₹2,54,200.00').ok).toBe(true);
  });

  it('flags sample 4 style garbage even though it is long', () => {
    const garbage = '×¸÷ ¿«°×¦¶ U«¿¦®¸÷¿°§¯ ×C±¿§¨°¤¤¦ ¶÷¯°·¨¨¸ «¬¬Y¶ ·A÷¤¶T¨© ¯±¶§® ´¸÷ ÷¶©®®«×¶T¦¦ ¯¶»«C »§¬§'.repeat(3);
    expect(assessReadability(garbage)).toMatchObject({ ok: false, reason: 'garbled' });
  });

  it('flags an empty / near-empty layer as no_text (a scan)', () => {
    expect(assessReadability('  ')).toMatchObject({ ok: false, reason: 'no_text' });
  });

  it('flags readable text that is not a PO', () => {
    expect(assessReadability('Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor').ok).toBe(false);
  });
});
