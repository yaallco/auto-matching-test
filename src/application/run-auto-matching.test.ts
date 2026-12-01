import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { matchTransactions } from '../domain/auto-matching';
import { ConcurrentMatchingError } from '../domain/matching-repository';
import { createPool, resetDatabase } from '../infrastructure/database';
import { PostgresMatchingRepository } from '../infrastructure/postgres-matching-repository';
import { runAutoMatching, UnknownCompanyError } from './run-auto-matching';

const SIREN = '900997767';
const COMPANY = 'c0000000-0000-4000-8000-00000000000a';
const ACCOUNT = 'ac000000-0000-4000-8000-000000000001';

/** Ids shaped like those of the hand-written scenarios of the seed, e.g. id('e0000004', 1). */
const id = (prefix: string, index: number) => `${prefix}-0000-4000-8000-00000000000${index}`;

describe('runAutoMatching against the seed', () => {
  let container: StartedPostgreSqlContainer;
  let pool: Pool;
  let repository: PostgresMatchingRepository;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16').start();
    pool = createPool({ connectionString: container.getConnectionUri() });
    repository = new PostgresMatchingRepository(pool);
  });

  afterAll(async () => {
    await pool?.end();
    await container?.stop();
  });

  beforeEach(async () => {
    await resetDatabase(pool);
  });

  async function matchedInvoiceOf(transactionId: string): Promise<string | null> {
    const { rows } = await pool.query('select matched_invoice_id from transaction where id = $1', [transactionId]);
    return rows[0].matched_invoice_id;
  }

  it('settles every hand-written scenario as the rules say', async () => {
    await runAutoMatching(repository, { siren: SIREN });

    const expected: Record<string, string | null> = {
      [id('e0000001', 1)]: id('f0000001', 1), // only candidate
      [id('e0000002', 1)]: null, // two identical invoices, nothing tells them apart
      [id('e0000003', 1)]: id('f0000003', 1), // 512.83 + 102.57, exact in cents
      [id('e0000004', 1)]: id('f0000004', 2), // the label names SFRI SARL, not SFR
      [id('e0000005', 1)]: id('f0000005', 1), // manual match, left as it was
      [id('e0000005', 2)]: null, // the invoice is already taken
      [id('e0000006', 1)]: null, // no due date
      [id('e0000007', 1)]: id('f0000007', 1), // due exactly 30 days later, on a DST day
      [id('e0000008', 1)]: null, // invoice already paid
      [id('e0000009', 1)]: null, // incoming money
      [id('e0000010', 1)]: null, // deleted invoice
      [id('e0000011', 1)]: null, // account of no company
      [id('e0000012', 1)]: null, // same bank line imported twice: conflict
      [id('e0000012', 2)]: null,
      [id('e0000013', 1)]: id('f0000013', 1), // supplier name missing, still the only candidate
      [id('e0000013', 2)]: id('f0000013', 2), // Sage, not the Qonto invoice with an empty number
    };

    const actual: Record<string, string | null> = {};
    for (const transactionId of Object.keys(expected)) {
      actual[transactionId] = await matchedInvoiceOf(transactionId);
    }
    expect(actual).toEqual(expected);
  });

  it('reports how every open transaction of the seed is settled', async () => {
    const report = await runAutoMatching(repository, { siren: SIREN, dryRun: true });

    expect(report).toEqual({
      dryRun: true,
      transactions: 1187,
      outcomes: {
        matched: 243,
        already_paid: 104,
        already_matched: 0,
        ambiguous: 176,
        conflict: 2,
        no_candidate: 458,
        skipped: 204,
      },
    });
  });

  it('reports invoices already marked paid and never matches them', async () => {
    const atlassian = '10000000-0000-4000-8000-00000000017a';
    const open = (await repository.loadOpenItems(SIREN))!;
    const decisions = matchTransactions(open.transactions, open.invoices, open.supplierNames);
    const outcomeOf = (transactionId: string) => decisions.find((d) => d.transactionId === transactionId)?.outcome;

    expect(outcomeOf(id('e0000008', 1))).toBe('already_paid'); // the Adobe invoice is marked Paid
    expect(outcomeOf(atlassian)).toBe('ambiguous'); // four paid Atlassian invoices of 54.00 compete
  });

  it('only writes matches that follow the rules, one transaction per invoice', async () => {
    await runAutoMatching(repository, { siren: SIREN });

    const { rows: invalid } = await pool.query(`
      select t.id
        from transaction t
        join buying_invoice i on i.id = t.matched_invoice_id
       where t.match_source = 'auto'
         and not (t.amount < 0
              and t.status = 'Booked'
              and t.deleted_at is null
              and i.deleted_at is null
              and i.invoice_status in ('ToPay', 'Pending')
              and -t.amount = i.tax_free_total + i.vat_amount
              and i.due_date between t.date - 3 and t.date + 30)`);
    const { rows: reused } = await pool.query(`
      select matched_invoice_id
        from transaction
       where matched_invoice_id is not null and deleted_at is null
       group by matched_invoice_id
      having count(*) > 1`);

    expect(invalid).toEqual([]);
    expect(reused).toEqual([]);
  });

  it('leaves the other company alone', async () => {
    await runAutoMatching(repository, { siren: SIREN });

    const { rows } = await pool.query(`
      select count(*)::int as matched
        from transaction t
        join account a on a.id = t.account_id
        join company c on c.id = a.company_id
       where c.siren <> $1 and t.matched_invoice_id is not null`, [SIREN]);
    expect(rows[0].matched).toBe(0);
  });

  it('matches nothing more on a second run, even when dropping an invoice it matched would leave another alone', async () => {
    // Two Orange invoices of 777.77. The first line cites one of them; the second could pay either,
    // so it stays ambiguous. On the next run, the invoice the first line took must still compete.
    const [cited, neighbour, citing, other] = [id('f0000099', 1), id('f0000099', 2), id('e0000099', 1), id('e0000099', 2)];
    await pool.query(
      `insert into buying_invoice
         (id, company_id, supplier_name, invoice_number, tax_free_total, vat_amount, due_date, invoice_status)
       values ($1, $3, 'Orange', 'F-2026-99001', 648.14, 129.63, '2026-05-10', 'ToPay'),
              ($2, $3, 'Orange', 'F-2026-99002', 648.14, 129.63, '2026-05-12', 'ToPay')`,
      [cited, neighbour, COMPANY],
    );
    await pool.query(
      `insert into transaction (id, account_id, amount, label, status, date)
       values ($1, $3, -777.77, 'PRLV SEPA ORANGE F-2026-99001', 'Booked', '2026-05-10'),
              ($2, $3, -777.77, 'PRLV SEPA ORANGE', 'Booked', '2026-05-11')`,
      [citing, other, ACCOUNT],
    );

    const first = await runAutoMatching(repository, { siren: SIREN });
    const second = await runAutoMatching(repository, { siren: SIREN });

    expect(first.outcomes.matched).toBeGreaterThan(0);
    expect(await matchedInvoiceOf(citing)).toBe(cited);
    expect(second.outcomes.matched).toBe(0);
    expect(await matchedInvoiceOf(other)).toBeNull();
  });

  it('loads the invoices it matched as rivals for the next run, never those matched by hand', async () => {
    await runAutoMatching(repository, { siren: SIREN });
    await pool.query(`update transaction set match_source = 'manual' where id = $1`, [id('e0000003', 1)]);
    await pool.query('update transaction set deleted_at = now() where id = $1', [id('e0000007', 1)]);

    const { invoices } = (await repository.loadOpenItems(SIREN))!;
    const loaded = (invoiceId: string) => invoices.find((invoice) => invoice.id === invoiceId);
    expect(loaded(id('f0000001', 1))?.matchedByThisJob).toBe(true); // matched by the first run
    expect(loaded(id('f0000007', 1))?.matchedByThisJob).toBe(false); // its bank line was deleted since
    expect(loaded(id('f0000003', 1))).toBeUndefined(); // matched by the first run, then marked manual
    expect(loaded(id('f0000005', 1))).toBeUndefined(); // matched before the job ran, by hand or by the old job
  });

  it('writes nothing on a dry run', async () => {
    const report = await runAutoMatching(repository, { siren: SIREN, dryRun: true });

    const { rows } = await pool.query(`select count(*)::int as auto from transaction where match_source = 'auto'`);
    expect(report.outcomes.matched).toBeGreaterThan(0);
    expect(rows[0].auto).toBe(0);
  });

  it('rejects an unknown SIREN', async () => {
    await expect(runAutoMatching(repository, { siren: '000000000' })).rejects.toThrow(UnknownCompanyError);
  });

  it('saves nothing when another run matched the same transactions meanwhile', async () => {
    const stale = (await repository.loadOpenItems(SIREN))!;
    await runAutoMatching(repository, { siren: SIREN });

    const staleMatches = matchTransactions(stale.transactions, stale.invoices, stale.supplierNames).flatMap((d) =>
      d.outcome === 'matched' ? [{ transactionId: d.transactionId, invoiceId: d.invoiceId }] : [],
    );

    await expect(repository.saveMatches(staleMatches)).rejects.toThrow(ConcurrentMatchingError);
  });

  it('lets the database refuse a second transaction for the same invoice', async () => {
    const match = { transactionId: id('e0000005', 2), invoiceId: id('f0000005', 1) };

    await expect(repository.saveMatches([match])).rejects.toThrow(ConcurrentMatchingError);
    expect(await matchedInvoiceOf(match.transactionId)).toBeNull();
  });
});
