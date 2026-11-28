import { fixNumericToken, ocrWordsToLines, type OcrWord } from './ocr-lines';
import { parsePo } from './po-parser';

/** Words of one phrase laid out left→right with normal word spacing (h = 10pt). */
const phrase = (text: string, x: number, y: number, conf = 95): OcrWord[] => {
  let cx = x;
  return text.split(' ').map((t) => {
    const w = { text: t, x: cx, y, w: t.length * 5.5, h: 10, conf };
    cx += w.w + 3; // word gap 3pt < 0.9 × height → same item
    return w;
  });
};

describe('fixNumericToken', () => {
  it.each([
    ['52,8OO.OO', '52,800.00'],
    ['l,200', '1,200'],
    ['Rs.1,9l,4OO.OO', 'Rs.1,91,400.00'],
    ['5O', '50'],
  ])('%p → %p', (input, expected) => expect(fixNumericToken(input)).toBe(expected));

  it.each(['Order', 'Lip', 'HY-305', 'Balm', 'SKU'])('leaves words alone: %p', (t) => expect(fixNumericToken(t)).toBe(t));
});

describe('ocrWordsToLines + parsePo on a sample-4-like scan', () => {
  // Coordinates in PDF points, origin top-left (as the browser sends them).
  const words: OcrWord[] = [
    ...phrase('Purchase Order No.', 60, 120),
    ...phrase('Order Date', 270, 120),
    ...phrase('Currency', 480, 120),
    ...phrase('PO-2026-005', 60, 136),
    ...phrase('22/11/2026', 270, 136),
    ...phrase('INR (Rs.)', 480, 136),
    ...phrase('SUPPLIER', 60, 190),
    ...phrase('DELIVER TO', 380, 190),
    ...phrase('Green Leaf Naturals', 60, 206),
    ...phrase('PEP Brands – Bhiwandi Warehouse', 380, 206),
    ...phrase('Sr.', 55, 320),
    ...phrase('Item Code', 95, 320),
    ...phrase('Item Description', 175, 320),
    ...phrase('Qty', 440, 320),
    ...phrase('Rate (Rs.)', 490, 320),
    ...phrase('Amount (Rs.)', 590, 320),
    ...phrase('1', 55, 345),
    ...phrase('HY-305', 95, 345),
    ...phrase('Niacinamide Face Toner 150ml', 175, 345),
    ...phrase('6OO', 445, 345, 70), // OCR read 0 as O
    ...phrase('88.00', 505, 345),
    ...phrase('52,8OO.OO', 610, 345, 65),
    ...phrase('2', 55, 370),
    ...phrase('MC-042', 95, 370),
    ...phrase('Coffee Lip Balm 4.5g', 175, 370),
    ...phrase('l,200', 440, 370, 60), // 1 read as l
    ...phrase('28.50', 505, 370),
    ...phrase('34,200.00', 610, 370),
    ...phrase('Amount in words: Rupees Eighty-Seven Thousand Only', 50, 410),
    ...phrase('Grand Total', 480, 410),
    ...phrase('Rs. 87,000.00', 580, 410),
  ];
  const lines = ocrWordsToLines([{ width: 595, height: 842, words }]);

  it('merges words into phrases but keeps columns apart', () => {
    const header = lines.find((l) => l.text.includes('Item Code'))!;
    expect(header.items.map((i) => i.str)).toEqual(['Sr.', 'Item Code', 'Item Description', 'Qty', 'Rate (Rs.)', 'Amount (Rs.)']);
  });

  it('parses header, line items and total through the normal parser', () => {
    const r = parsePo(lines);
    expect(r).toMatchObject({ poNumber: 'PO-2026-005', poDate: '2026-11-22', vendorName: 'Green Leaf Naturals', documentTotal: 'Rs. 87,000.00' });
    expect(r.lineItems).toEqual([
      { sku: 'HY-305', description: 'Niacinamide Face Toner 150ml', quantity: '600', unitPrice: '88.00', lineTotal: '52,800.00' },
      { sku: 'MC-042', description: 'Coffee Lip Balm 4.5g', quantity: '1,200', unitPrice: '28.50', lineTotal: '34,200.00' },
    ]);
  });
});
