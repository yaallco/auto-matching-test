import { describe, expect, it } from 'vitest';
import { aTransaction, anInvoice } from '../../test/builders';
import { decide, matchTransactions } from './auto-matching';

const SUPPLIERS = ['Orange', 'Hiscox', 'Allianz', 'SFR', 'SFRI SARL', 'Sage SAS', 'Qonto'];

describe('decide', () => {
  it('skips incoming money', () => {
    const decision = decide(aTransaction({ amount: '120.00' }), [anInvoice()], SUPPLIERS);
    expect(decision).toMatchObject({ outcome: 'skipped', reason: 'incoming' });
  });

  it('skips bank lines that are not booked yet', () => {
    const decision = decide(aTransaction({ status: 'Pending' }), [anInvoice()], SUPPLIERS);
    expect(decision).toMatchObject({ outcome: 'skipped', reason: 'not_booked' });
  });

  it('finds nothing when no invoice could be paid by the transaction', () => {
    const decision = decide(aTransaction({ amount: '-99.00' }), [anInvoice()], SUPPLIERS);
    expect(decision).toMatchObject({ outcome: 'no_candidate' });
  });

  it('matches the only candidate', () => {
    const decision = decide(aTransaction({ label: 'PRLV SEPA FACT 0512' }), [anInvoice({ id: 'inv-1' })], SUPPLIERS);
    expect(decision).toMatchObject({ outcome: 'matched', invoiceId: 'inv-1', reason: 'only_candidate' });
  });

  it('refuses the only candidate when the label names another supplier', () => {
    const allianz = anInvoice({ supplierName: 'Allianz' });
    const decision = decide(aTransaction({ label: 'PRLV SEPA HISCOX' }), [allianz], SUPPLIERS);
    expect(decision).toMatchObject({ outcome: 'no_candidate' });
  });

  it('refuses the only candidate when the label mentions another supplier, even partly', () => {
    const securitas = anInvoice({ supplierName: 'Securitas' });
    const transaction = aTransaction({ label: 'CB METRO PARIS NANTERRE' });

    expect(decide(transaction, [securitas], [...SUPPLIERS, 'Securitas', 'Metro Cash & Carry'])).toMatchObject({
      outcome: 'no_candidate',
    });
  });

  it('keeps the only candidate when the label mentions its own supplier, even partly', () => {
    const metro = anInvoice({ supplierName: 'Metro Cash & Carry' });
    const transaction = aTransaction({ label: 'CB METRO PARIS NANTERRE' });

    expect(decide(transaction, [metro], [...SUPPLIERS, 'Securitas', 'Metro Cash & Carry'])).toMatchObject({
      outcome: 'matched',
    });
  });

  it('picks the candidate whose invoice number the label cites', () => {
    const invoices = [
      anInvoice({ id: 'inv-1', invoiceNumber: 'F-2026-00016' }),
      anInvoice({ id: 'inv-2', invoiceNumber: 'F-2026-00173', dueDate: '2026-05-20' }),
    ];
    const transaction = aTransaction({ label: 'PRLV SEPA ORANGE SA F-2026-00173' });

    expect(decide(transaction, invoices, SUPPLIERS)).toMatchObject({
      outcome: 'matched',
      invoiceId: 'inv-2',
      reason: 'invoice_number_in_label',
    });
  });

  it('rules out the invoices of a supplier the label does not name, word by word', () => {
    const invoices = [
      anInvoice({ id: 'sfr', supplierName: 'SFR' }),
      anInvoice({ id: 'sfri', supplierName: 'SFRI SARL', dueDate: '2026-05-12' }),
    ];
    const transaction = aTransaction({ label: 'VIR TRANSFERT SFRI SARL' });

    expect(decide(transaction, invoices, SUPPLIERS)).toMatchObject({ outcome: 'matched', invoiceId: 'sfri' });
  });

  it('does not let an empty invoice number win', () => {
    const invoices = [
      anInvoice({ id: 'sage', supplierName: 'Sage SAS', invoiceNumber: 'SG-2026-0127' }),
      anInvoice({ id: 'qonto', supplierName: 'Qonto', invoiceNumber: '' }),
    ];
    const transaction = aTransaction({ label: 'PRLV SEPA SAGE' });

    expect(decide(transaction, invoices, SUPPLIERS)).toMatchObject({ outcome: 'matched', invoiceId: 'sage' });
  });

  it('abstains when the label names a supplier with several candidate invoices', () => {
    const invoices = [
      anInvoice({ id: 'may', supplierName: 'Orange' }),
      anInvoice({ id: 'june', supplierName: 'Orange', dueDate: '2026-06-09' }),
      anInvoice({ id: 'other', supplierName: 'Allianz' }),
    ];
    const decision = decide(aTransaction({ label: 'PRLV SEPA ORANGE SA' }), invoices, SUPPLIERS);

    expect(decision).toMatchObject({ outcome: 'ambiguous', candidateIds: ['may', 'june'] });
  });

  it('abstains when nothing tells the candidates apart', () => {
    const invoices = [
      anInvoice({ id: 'inv-1', supplierName: 'Bureau Vallée' }),
      anInvoice({ id: 'inv-2', supplierName: 'Lyreco France' }),
    ];
    const decision = decide(aTransaction({ label: 'PRLV SEPA FACT 0512' }), invoices, SUPPLIERS);

    expect(decision).toMatchObject({ outcome: 'ambiguous', candidateIds: ['inv-1', 'inv-2'] });
  });

  it('abstains on recurring invoices even when one due date is closer', () => {
    const invoices = [
      anInvoice({ id: 'same-day', dueDate: '2026-05-10' }),
      anInvoice({ id: 'next-month', dueDate: '2026-06-09' }),
    ];
    const decision = decide(aTransaction({ label: 'PRLV SEPA ORANGE SA' }), invoices, SUPPLIERS);

    expect(decision).toMatchObject({ outcome: 'ambiguous' });
  });

  it('reports an invoice already marked paid instead of matching it', () => {
    const decision = decide(aTransaction(), [anInvoice({ id: 'paid', status: 'Paid' })], SUPPLIERS);

    expect(decision).toMatchObject({ outcome: 'already_paid', invoiceId: 'paid', reason: 'only_candidate' });
  });

  it('abstains when an invoice already marked paid could be the one the transaction paid', () => {
    const invoices = [
      anInvoice({ id: 'open', dueDate: '2026-05-30' }),
      anInvoice({ id: 'paid', status: 'Paid', dueDate: '2026-05-09' }),
    ];
    const decision = decide(aTransaction({ label: 'CB ORANGE' }), invoices, SUPPLIERS);

    expect(decision).toMatchObject({ outcome: 'ambiguous', candidateIds: ['open', 'paid'] });
  });

  it('reports a cited invoice already marked paid instead of matching another one', () => {
    const invoices = [
      anInvoice({ id: 'open', invoiceNumber: 'F-2026-00008' }),
      anInvoice({ id: 'paid', invoiceNumber: 'F-2026-00007', status: 'Paid', dueDate: '2026-05-09' }),
    ];
    const decision = decide(aTransaction({ label: 'PRLV SEPA ORANGE SA F-2026-00007' }), invoices, SUPPLIERS);

    expect(decision).toMatchObject({ outcome: 'already_paid', invoiceId: 'paid', reason: 'invoice_number_in_label' });
  });

  it('does not let a cancelled invoice compete', () => {
    const invoices = [anInvoice({ id: 'open' }), anInvoice({ id: 'cancelled', status: 'Cancelled' })];
    const decision = decide(aTransaction(), invoices, SUPPLIERS);

    expect(decision).toMatchObject({ outcome: 'matched', invoiceId: 'open', reason: 'only_candidate' });
  });
});

describe('matchTransactions', () => {
  it('gives an invoice to no one when two transactions claim it', () => {
    const invoice = anInvoice({ id: 'rent' });
    const decisions = matchTransactions(
      [aTransaction({ id: 'tx-1' }), aTransaction({ id: 'tx-2' }), aTransaction({ id: 'tx-3', amount: '-99.00' })],
      [invoice],
      SUPPLIERS,
    );

    expect(decisions).toEqual([
      { outcome: 'conflict', transactionId: 'tx-1', invoiceId: 'rent' },
      { outcome: 'conflict', transactionId: 'tx-2', invoiceId: 'rent' },
      { outcome: 'no_candidate', transactionId: 'tx-3' },
    ]);
  });

  it('does not give an only candidate away when another transaction could have paid it', () => {
    const may = anInvoice({ id: 'may', dueDate: '2026-05-10' });
    const aprilPaid = anInvoice({ id: 'april', status: 'Paid', dueDate: '2026-04-08' });
    const decisions = matchTransactions(
      [aTransaction({ id: 'tx-apr', date: '2026-04-10' }), aTransaction({ id: 'tx-may', date: '2026-05-08' })],
      [may, aprilPaid],
      SUPPLIERS,
    );

    expect(decisions).toMatchObject([
      { outcome: 'ambiguous', transactionId: 'tx-apr', candidateIds: ['may', 'april'] },
      { outcome: 'conflict', transactionId: 'tx-may', invoiceId: 'may' },
    ]);
  });

  it('counts a bank line not booked yet as a transaction that could have paid the invoice', () => {
    const decisions = matchTransactions(
      [aTransaction({ id: 'booked' }), aTransaction({ id: 'pending', status: 'Pending' })],
      [anInvoice({ id: 'rent' })],
      SUPPLIERS,
    );

    expect(decisions).toMatchObject([
      { outcome: 'conflict', transactionId: 'booked', invoiceId: 'rent' },
      { outcome: 'skipped', transactionId: 'pending', reason: 'not_booked' },
    ]);
  });

  it('lets a transaction tied to an invoice by its label claim that invoice only', () => {
    const invoices = [
      anInvoice({ id: 'x', invoiceNumber: 'F-2026-00001', dueDate: '2026-06-05' }),
      anInvoice({ id: 'y', invoiceNumber: 'F-2026-00002', dueDate: '2026-05-10' }),
      anInvoice({ id: 'paid', invoiceNumber: 'F-2026-00003', status: 'Paid', dueDate: '2026-05-09' }),
    ];
    const decisions = matchTransactions(
      [
        aTransaction({ id: 'cites-y', label: 'PRLV SEPA ORANGE SA F-2026-00002' }),
        aTransaction({ id: 'cites-paid', label: 'PRLV SEPA ORANGE SA F-2026-00003' }),
        aTransaction({ id: 'only-x', date: '2026-06-05' }),
      ],
      invoices,
      SUPPLIERS,
    );

    expect(decisions).toMatchObject([
      { outcome: 'matched', transactionId: 'cites-y', invoiceId: 'y' },
      { outcome: 'already_paid', transactionId: 'cites-paid', invoiceId: 'paid' },
      { outcome: 'matched', transactionId: 'only-x', invoiceId: 'x', reason: 'only_candidate' },
    ]);
  });

  it.each(['ToPay', 'Paid'])('does not count a tie to a %s invoice that two labels cite', (status) => {
    const invoices = [
      anInvoice({ id: 'x', invoiceNumber: 'F-2026-00001', dueDate: '2026-06-05' }),
      anInvoice({ id: 'y', invoiceNumber: 'F-2026-00002', dueDate: '2026-05-10', status }),
    ];
    const decisions = matchTransactions(
      [
        aTransaction({ id: 'cites-y', label: 'PRLV SEPA ORANGE SA F-2026-00002' }),
        aTransaction({ id: 'cites-y-too', label: 'VIR ORANGE F-2026-00002' }),
        aTransaction({ id: 'only-x', date: '2026-06-05' }),
      ],
      invoices,
      SUPPLIERS,
    );

    expect(decisions[2]).toEqual({ outcome: 'conflict', transactionId: 'only-x', invoiceId: 'x' });
  });

  it('gives a cited invoice to no one when another transaction is given it too', () => {
    const invoices = [
      anInvoice({ id: 'cited', invoiceNumber: 'F-2026-00016' }),
      anInvoice({ id: 'other', invoiceNumber: 'F-2026-00017', dueDate: '2026-05-20' }),
    ];
    const decisions = matchTransactions(
      [
        aTransaction({ id: 'cites', label: 'PRLV SEPA ORANGE SA F-2026-00016' }),
        aTransaction({ id: 'only', date: '2026-04-15' }),
        aTransaction({ id: 'cites-too', label: 'VIR ORANGE F-2026-00016', amount: '-120.00' }),
      ],
      invoices,
      SUPPLIERS,
    );

    expect(decisions).toEqual([
      { outcome: 'conflict', transactionId: 'cites', invoiceId: 'cited' },
      { outcome: 'conflict', transactionId: 'only', invoiceId: 'cited' },
      { outcome: 'conflict', transactionId: 'cites-too', invoiceId: 'cited' },
    ]);
  });

  it('still gives a cited invoice when another transaction could have paid it', () => {
    const invoices = [
      anInvoice({ id: 'cited', invoiceNumber: 'F-2026-00016' }),
      anInvoice({ id: 'other', invoiceNumber: 'F-2026-00017', dueDate: '2026-05-20' }),
    ];
    const decisions = matchTransactions(
      [aTransaction({ id: 'tx-1', label: 'PRLV SEPA ORANGE SA F-2026-00016' }), aTransaction({ id: 'tx-2' })],
      invoices,
      SUPPLIERS,
    );

    expect(decisions).toMatchObject([
      { outcome: 'matched', transactionId: 'tx-1', invoiceId: 'cited' },
      { outcome: 'ambiguous', transactionId: 'tx-2' },
    ]);
  });
});
