import { describe, expect, it } from 'vitest';
import { Money } from './money';

describe('Money', () => {
  it.each([
    ['615.40', 61540],
    ['-615.4', -61540],
    ['12', 1200],
    ['0.05', 5],
  ])('reads "%s" as %i cents', (value, cents) => {
    expect(Money.fromDecimal(value).cents).toBe(cents);
  });

  it.each(['', 'abc', '1.234', '1,50'])('rejects "%s"', (value) => {
    expect(() => Money.fromDecimal(value)).toThrow('Invalid amount');
  });

  it('adds without floating point errors', () => {
    const total = Money.fromDecimal('512.83').plus(Money.fromDecimal('102.57'));
    expect(total.equals(Money.fromDecimal('615.40'))).toBe(true);
  });

  it('compares an outgoing amount with an invoice total through its absolute value', () => {
    const payment = Money.fromDecimal('-89.99');
    expect(payment.isNegative()).toBe(true);
    expect(payment.abs().equals(Money.fromDecimal('89.99'))).toBe(true);
  });
});
