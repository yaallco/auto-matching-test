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

  it('abstains when the label names two suppliers, one written in two words', () => {
    const invoices = [
      anInvoice({ id: 'ovhcloud', supplierName: 'OVHcloud', dueDate: '2026-05-11' }),
      anInvoice({ id: 'ovh-sas', supplierName: 'OVH SAS', dueDate: '2026-05-12' }),
    ];
    const suppliers = [...SUPPLIERS, 'OVHcloud', 'OVH SAS', 'Google Cloud'];
    const decision = decide(aTransaction({ label: 'PRLV SEPA OVH CLOUD' }), invoices, suppliers);

    expect(decision).toMatchObject({ outcome: 'ambiguous', candidateIds: ['ovhcloud', 'ovh-sas'] });
  });

  it('matches a supplier the label writes in two words', () => {
    const ovhcloud = anInvoice({ id: 'ovhcloud', supplierName: 'OVHcloud' });
    const suppliers = [...SUPPLIERS, 'OVHcloud', 'OVH SAS', 'Google Cloud'];
    const decision = decide(aTransaction({ label: 'PRLV SEPA OVH CLOUD' }), [ovhcloud], suppliers);

    expect(decision).toMatchObject({ outcome: 'matched', invoiceId: 'ovhcloud' });
  });

  it('keeps in the running an invoice whose supplier the label partly names next to another one', () => {
    const invoices = [
      anInvoice({ id: 'orange', supplierName: 'Orange', dueDate: '2026-05-11' }),
      anInvoice({ id: 'obs', supplierName: 'Orange Business Services', dueDate: '2026-05-12' }),
    ];
    const suppliers = [...SUPPLIERS, 'Orange Business Services'];
    const decision = decide(aTransaction({ label: 'PRLV SEPA ORANGE BUSINESS' }), invoices, suppliers);

    expect(decision).toMatchObject({ outcome: 'ambiguous', candidateIds: ['orange', 'obs'] });
  });

  it('never matches an invoice whose supplier the label partly names next to another one', () => {
    const martin = anInvoice({ id: 'martin', supplierName: 'Cabinet Martin' });
    const suppliers = [...SUPPLIERS, 'Cabinet Martin', 'Cabinet Bernard Conseil'];
    const decision = decide(aTransaction({ label: 'VIR CABINET DUPONT' }), [martin], suppliers);

    expect(decision).toMatchObject({ outcome: 'ambiguous', candidateIds: ['martin'] });
  });

  it('keeps in the running an invoice whose supplier name begins with a word of the label', () => {
    const invoices = [
      anInvoice({ id: 'ovhcloud', supplierName: 'OVHcloud', dueDate: '2026-05-11' }),
      anInvoice({ id: 'ovh-sas', supplierName: 'OVH SAS', dueDate: '2026-05-12' }),
    ];
    const suppliers = [...SUPPLIERS, 'OVHcloud', 'OVH SAS'];
    const decision = decide(aTransaction({ label: 'PRLV SEPA OVH SAS' }), invoices, suppliers);

    expect(decision).toMatchObject({ outcome: 'ambiguous', candidateIds: ['ovhcloud', 'ovh-sas'] });
  });

  it('abstains when the label names one supplier but cites the invoice of another', () => {
    const invoices = [
      anInvoice({ id: 'hiscox', supplierName: 'Hiscox', invoiceNumber: 'H-2026-0041' }),
      anInvoice({ id: 'allianz', supplierName: 'Allianz', invoiceNumber: 'A-2026-0042', dueDate: '2026-05-12' }),
    ];
    const decision = decide(aTransaction({ label: 'PRLV SEPA HISCOX A-2026-0042' }), invoices, SUPPLIERS);

    expect(decision).toMatchObject({ outcome: 'ambiguous', candidateIds: ['hiscox', 'allianz'] });
  });

  it('never matches an invoice left in doubt, even when the label cites it', () => {
    const invoices = [
      anInvoice({ id: 'orange', supplierName: 'Orange' }),
      anInvoice({ id: 'obs', supplierName: 'Orange Business Services', invoiceNumber: 'OBS-2026-001', dueDate: '2026-05-12' }),
    ];
    const suppliers = [...SUPPLIERS, 'Orange Business Services'];
    const decision = decide(aTransaction({ label: 'PRLV SEPA ORANGE BUSINESS OBS-2026-001' }), invoices, suppliers);

    expect(decision).toMatchObject({ outcome: 'ambiguous', candidateIds: ['orange', 'obs'] });
  });

  it('does not take a number that turns up in the label by chance as a citation', () => {
    const invoices = [
      anInvoice({ id: 'inv-12', invoiceNumber: '12' }),
      anInvoice({ id: 'inv-13', invoiceNumber: '13', dueDate: '2026-05-20' }),
    ];
    const decision = decide(aTransaction({ label: 'PRLV SEPA ORANGE ECH 13 05' }), invoices, SUPPLIERS);

    expect(decision).toMatchObject({ outcome: 'ambiguous', candidateIds: ['inv-12', 'inv-13'] });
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

  it.each(['ToPay', 'Paid'])('reports an invoice this job matched on an earlier run separately, even %s', (status) => {
    const invoice = anInvoice({ id: 'taken', status, matchedByThisJob: true });
    const decision = decide(aTransaction(), [invoice], SUPPLIERS);

    expect(decision).toMatchObject({ outcome: 'already_matched', invoiceId: 'taken', reason: 'only_candidate' });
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

  it('does not let an invoice left in doubt weaken the claim of the only sure one', () => {
    // Amazon Business shares "business" with the label, so it stays in doubt. The label cites the
    // Orange invoice, yet Orange is still the only sure candidate, and the pending line could have paid it.
    const transactions = [
      aTransaction({ id: 'booked', label: 'PRLV SEPA ORANGE BUSINESS F-2026-00016' }),
      aTransaction({ id: 'pending', label: 'PRLV SEPA ORANGE', status: 'Pending' }),
    ];
    const invoices = [
      anInvoice({ id: 'orange', invoiceNumber: 'F-2026-00016' }),
      anInvoice({ id: 'amazon', supplierName: 'Amazon Business', invoiceNumber: 'AMZ-2026-001', dueDate: '2026-05-12' }),
    ];
    const decisions = matchTransactions(transactions, invoices, [...SUPPLIERS, 'Amazon Business']);

    expect(decisions[0]).toEqual({ outcome: 'conflict', transactionId: 'booked', invoiceId: 'orange' });
  });

  it('lets a transaction tied to an invoice by its label claim that invoice only', () => {
    const invoices = [
      anInvoice({ id: 'x', invoiceNumber: 'F-2026-00001', dueDate: '2026-06-05' }),
      anInvoice({ id: 'y', invoiceNumber: 'F-2026-00002', dueDate: '2026-05-10' }),
      anInvoice({ id: 'paid', invoiceNumber: 'F-2026-00003', status: 'Paid', dueDate: '2026-05-09' }),
      anInvoice({ id: 'taken', invoiceNumber: 'F-2026-00004', dueDate: '2026-05-08', matchedByThisJob: true }),
    ];
    const decisions = matchTransactions(
      [
        aTransaction({ id: 'cites-y', label: 'PRLV SEPA ORANGE SA F-2026-00002' }),
        aTransaction({ id: 'cites-paid', label: 'PRLV SEPA ORANGE SA F-2026-00003' }),
        aTransaction({ id: 'cites-taken', label: 'PRLV SEPA ORANGE SA F-2026-00004' }),
        aTransaction({ id: 'only-x', date: '2026-06-05' }),
      ],
      invoices,
      SUPPLIERS,
    );

    expect(decisions).toMatchObject([
      { outcome: 'matched', transactionId: 'cites-y', invoiceId: 'y' },
      { outcome: 'already_paid', transactionId: 'cites-paid', invoiceId: 'paid' },
      { outcome: 'already_matched', transactionId: 'cites-taken', invoiceId: 'taken' },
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
