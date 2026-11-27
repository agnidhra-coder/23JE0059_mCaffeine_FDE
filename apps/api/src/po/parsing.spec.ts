import { normalisePoNumber, parseDateToIso, parseMoneyToPaise, parseQuantityToMilli, paiseToDecimal, milliToDecimal } from './parsing';

describe('parseMoneyToPaise', () => {
  it.each([
    ['₹1,24,500.00', 12450000],
    ['Rs. 124500', 12450000],
    ['INR 1,24,500', 12450000],
    ['124,500', 12450000],
    ['Rs. 1,91,400.00', 19140000],
    ['₹245.50', 24550],
    ['₹245.5', 24550],
    ['124500/-', 12450000],
    [' ₹ 95.00 ', 9500],
    [120, 12000],
    ['-5', -500],
  ])('%p → %p paise', (input, expected) => {
    expect(parseMoneyToPaise(input)).toBe(expected);
  });

  it.each(['', 'abc', '1.234', '12,a00', '₹', null, undefined, '1e5'])('rejects %p', (input) => {
    expect(parseMoneyToPaise(input)).toBeNull();
  });
});

describe('parseQuantityToMilli', () => {
  it.each([
    ['500', 500000],
    ['1,200', 1200000],
    ['12.5', 12500],
    [300, 300000],
  ])('%p → %p', (input, expected) => expect(parseQuantityToMilli(input)).toBe(expected));
  it('rejects junk', () => expect(parseQuantityToMilli('5 pcs')).toBeNull());
});

describe('parseDateToIso', () => {
  it.each([
    ['15-11-2026', '2026-11-15'],
    ['15/11/2026', '2026-11-15'],
    ['15.11.2026', '2026-11-15'],
    ['15 Nov 2026', '2026-11-15'],
    ['15-Nov-2026', '2026-11-15'],
    ['5 September 2026', '2026-09-05'],
    ['2026-11-15', '2026-11-15'],
    ['22/11/2026', '2026-11-22'],
  ])('%p → %p', (input, expected) => expect(parseDateToIso(input)).toBe(expected));

  it.each(['31-02-2026', '15-13-2026', '2026/11/15', 'Nov 15 2026', ''])('rejects %p', (input) => {
    expect(parseDateToIso(input)).toBeNull();
  });
});

describe('formatting', () => {
  it('paise → decimal string', () => {
    expect(paiseToDecimal(12450000)).toBe('124500.00');
    expect(paiseToDecimal(5)).toBe('0.05');
  });
  it('milli → decimal string', () => {
    expect(milliToDecimal(1200000)).toBe('1200');
    expect(milliToDecimal(12500)).toBe('12.5');
  });
  it('normalises PO numbers', () => {
    expect(normalisePoNumber(' po-2026-001 ')).toBe('PO-2026-001');
    expect(normalisePoNumber('   ')).toBeNull();
  });
});
