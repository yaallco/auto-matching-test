import { DatabaseError, Pool } from 'pg';
import { BankLabel } from '../domain/bank-label';
import { BankTransaction } from '../domain/bank-transaction';
import { CalendarDate } from '../domain/calendar-date';
import { ConcurrentMatchingError, Match, MatchingRepository, OpenItems } from '../domain/matching-repository';
import { Money } from '../domain/money';
import { SupplierInvoice } from '../domain/supplier-invoice';

// Amounts are read as text and dates with to_char, so neither a float nor the server's timezone
// or DateStyle ever touches them on the way in.

const OPEN_TRANSACTIONS = `
  select t.id, t.amount::text as amount, t.label, to_char(t.date, 'YYYY-MM-DD') as date, t.status
    from transaction t
    join account a on a.id = t.account_id
   where a.company_id = $1
     and t.matched_invoice_id is null
     and t.deleted_at is null
     and t.amount is not null
     and t.date is not null
   order by t.date, t.id`;

// An invoice matched by hand, or by the old job, is settled. One this job matched still competes,
// so that a second run decides as the first did. The join has the condition of the unique index,
// which allows one live match per invoice, so it never duplicates a row. A match on a deleted bank
// line no longer counts.
const OPEN_INVOICES = `
  select i.id, i.supplier_name, i.invoice_number,
         i.tax_free_total::text as tax_free_total, i.vat_amount::text as vat_amount,
         to_char(i.due_date, 'YYYY-MM-DD') as due_date, i.invoice_status,
         coalesce(m.match_source = 'auto', false) as matched_by_this_job
    from buying_invoice i
    left join transaction m on m.matched_invoice_id = i.id and m.deleted_at is null
   where i.company_id = $1
     and i.deleted_at is null
     and i.tax_free_total is not null
     and i.vat_amount is not null
     and (m.id is null or m.match_source = 'auto')
   order by i.id`;

const SUPPLIER_NAMES = `
  select distinct supplier_name
    from buying_invoice
   where company_id = $1 and supplier_name is not null`;

// The guard on matched_invoice_id makes the update skip any transaction matched meanwhile;
// the row count then tells us whether everything we decided is still valid.
const SAVE_MATCHES = `
  update transaction t
     set matched_invoice_id = m.invoice_id, matched_at = now(), match_source = 'auto'
    from unnest($1::uuid[], $2::uuid[]) as m(transaction_id, invoice_id)
   where t.id = m.transaction_id
     and t.matched_invoice_id is null
     and t.deleted_at is null`;

const UNIQUE_VIOLATION = '23505';

export class PostgresMatchingRepository implements MatchingRepository {
  constructor(private readonly pool: Pool) {}

  async loadOpenItems(siren: string): Promise<OpenItems | null> {
    const company = await this.pool.query<{ id: string }>('select id from company where siren = $1', [siren]);
    if (company.rows.length === 0) {
      return null;
    }
    const companyId = company.rows[0].id;

    const [transactions, invoices, suppliers] = await Promise.all([
      this.pool.query<TransactionRow>(OPEN_TRANSACTIONS, [companyId]),
      this.pool.query<InvoiceRow>(OPEN_INVOICES, [companyId]),
      this.pool.query<{ supplier_name: string }>(SUPPLIER_NAMES, [companyId]),
    ]);

    return {
      transactions: transactions.rows.map(toTransaction),
      invoices: invoices.rows.map(toInvoice),
      supplierNames: suppliers.rows.map((row) => row.supplier_name),
    };
  }

  async saveMatches(matches: Match[]): Promise<void> {
    if (matches.length === 0) {
      return;
    }

    const client = await this.pool.connect();
    try {
      await client.query('begin');
      const { rowCount } = await client.query(SAVE_MATCHES, [
        matches.map((match) => match.transactionId),
        matches.map((match) => match.invoiceId),
      ]);
      if (rowCount !== matches.length) {
        throw new ConcurrentMatchingError();
      }
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      if (error instanceof DatabaseError && error.code === UNIQUE_VIOLATION) {
        throw new ConcurrentMatchingError();
      }
      throw error;
    } finally {
      client.release();
    }
  }
}

interface TransactionRow {
  id: string;
  amount: string;
  label: string | null;
  date: string;
  status: string;
}

interface InvoiceRow {
  id: string;
  supplier_name: string | null;
  invoice_number: string | null;
  tax_free_total: string;
  vat_amount: string;
  due_date: string | null;
  invoice_status: string;
  matched_by_this_job: boolean;
}

function toTransaction(row: TransactionRow): BankTransaction {
  return new BankTransaction({
    id: row.id,
    amount: Money.fromDecimal(row.amount),
    label: new BankLabel(row.label ?? ''),
    date: CalendarDate.parse(row.date),
    status: row.status,
  });
}

function toInvoice(row: InvoiceRow): SupplierInvoice {
  return new SupplierInvoice({
    id: row.id,
    supplierName: row.supplier_name,
    invoiceNumber: row.invoice_number,
    taxFreeTotal: Money.fromDecimal(row.tax_free_total),
    vatAmount: Money.fromDecimal(row.vat_amount),
    dueDate: row.due_date === null ? null : CalendarDate.parse(row.due_date),
    status: row.invoice_status,
    matchedByThisJob: row.matched_by_this_job,
  });
}
