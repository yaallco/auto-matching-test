-- All or nothing. pg already runs this file as one transaction; begin/commit makes psql do the
-- same, with `psql -X -v ON_ERROR_STOP=1`. Without ON_ERROR_STOP, psql exits with 0 after an error,
-- and ON_ERROR_ROLLBACK, often set in a .psqlrc, would commit the statements that did not fail. On a
-- database the old job has run on, the unique index below fails on the invoices it matched twice,
-- and nothing else must be left half applied.
begin;

-- Refuse to guess a due date. Postgres reads 05/08/2026 according to DateStyle, month first by
-- default, and would store 8 May without a word; it reads "today" as the day the migration runs.
-- Only YYYY-MM-DD is converted, and blank becomes null. The check runs inside the conversion, so
-- no row written meanwhile escapes it. A date written YYYY-DD-MM with a day up to 12 still passes:
-- only the system that wrote the dates can tell.
create function pg_temp.iso_due_date(value varchar) returns date language plpgsql as $$
begin
  if nullif(trim(value), '') is null then
    return null;
  end if;
  if trim(value) !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'due date % is not written YYYY-MM-DD', quote_literal(value)
      using errcode = 'invalid_datetime_format',
            hint = 'Fix them all, listed by: select id, due_date from buying_invoice'
                   ' where trim(due_date) !~ ''^([0-9]{4}-[0-9]{2}-[0-9]{2})?$''';
  end if;
  return trim(value)::date;
end $$;

-- Exact money. Going through float8 keeps every digit float4 had before rounding to the cent. The
-- invoices go first, so that a due date refused stops the migration before the bank lines are
-- rewritten.
alter table buying_invoice
  alter column tax_free_total type numeric(12, 2) using round(tax_free_total::float8::numeric, 2),
  alter column vat_amount type numeric(12, 2) using round(vat_amount::float8::numeric, 2),
  alter column due_date type date using pg_temp.iso_due_date(due_date);

drop function pg_temp.iso_due_date(varchar);

alter table transaction
  alter column amount type numeric(12, 2) using round(amount::float8::numeric, 2);

-- A SIREN identifies one company.
alter table company add constraint company_siren_key unique (siren);

-- An invoice is paid by one live transaction at most, whoever writes the match.
create unique index transaction_matched_invoice_id_key
  on transaction (matched_invoice_id)
  where matched_invoice_id is not null and deleted_at is null;

-- Tell automatic matches from manual ones, so that a bad run can be found and undone.
alter table transaction
  add column matched_at timestamptz,
  add column match_source varchar(16) check (match_source in ('auto', 'manual'));

create index account_company_id_idx on account (company_id);
create index transaction_account_id_idx on transaction (account_id);
create index buying_invoice_company_id_idx on buying_invoice (company_id);

commit;
