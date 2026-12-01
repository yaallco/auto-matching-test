-- All or nothing. pg already runs this file as one transaction; begin/commit makes psql do the
-- same. On a database the old job has run on, the unique index below fails on the invoices it
-- matched twice, and nothing else must be left half applied.
begin;

-- Exact money. Going through float8 keeps every digit float4 had before rounding to the cent.
alter table transaction
  alter column amount type numeric(12, 2) using round(amount::float8::numeric, 2);

alter table buying_invoice
  alter column tax_free_total type numeric(12, 2) using round(tax_free_total::float8::numeric, 2),
  alter column vat_amount type numeric(12, 2) using round(vat_amount::float8::numeric, 2),
  alter column due_date type date using nullif(trim(due_date), '')::date;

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
