import { describe, expect, it } from 'vitest';
import { aTransaction, anInvoice } from '../../test/builders';

describe('SupplierInvoice.couldBePaidBy', () => {
  const transaction = aTransaction({ amount: '-120.00', date: '2026-03-29' });

  it('needs a total, tax-free amount plus VAT, equal to the cent', () => {
    const dueDate = '2026-03-29';

    expect(anInvoice({ taxFreeTotal: '100.00', vatAmount: '20.00', dueDate }).couldBePaidBy(transaction)).toBe(true);
    expect(anInvoice({ taxFreeTotal: '100.00', vatAmount: '20.01', dueDate }).couldBePaidBy(transaction)).toBe(false);
  });

  it.each([
    ['2026-03-26', true], // 3 days before
    ['2026-03-25', false], // 4 days before
    ['2026-04-28', true], // 30 days after
    ['2026-04-29', false], // 31 days after
  ])('due on %s: %s', (dueDate, expected) => {
    expect(anInvoice({ dueDate }).couldBePaidBy(transaction)).toBe(expected);
  });

  it('refuses an invoice without a due date', () => {
    expect(anInvoice({ dueDate: null }).couldBePaidBy(transaction)).toBe(false);
  });

  // A paid invoice with no bank line attached may have been paid by this very transaction.
  it.each([
    ['ToPay', true],
    ['Pending', true],
    ['Paid', true],
    ['Cancelled', false],
  ])('status %s: %s', (status, expected) => {
    expect(anInvoice({ status, dueDate: '2026-03-29' }).couldBePaidBy(transaction)).toBe(expected);
  });
});

describe('SupplierInvoice.isAwaitingPayment', () => {
  it.each([
    ['ToPay', true],
    ['Pending', true],
    ['Paid', false],
    ['Cancelled', false],
  ])('status %s: %s', (status, expected) => {
    expect(anInvoice({ status }).isAwaitingPayment()).toBe(expected);
  });
});
