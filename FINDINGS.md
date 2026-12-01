# Findings

Baseline: `npm start` on the seed matches 508 of the 1,200 transactions of Atelier Lumière SAS
(SIREN 900997767) in 38 s. The figures below come from that run (`TZ=Europe/Paris`) and from
queries on the database it left behind. Scenario names (`e01` to `e13`) refer to the hand-written
transactions `e00000NN-…` in `seeds/seed.sql`.

The ranking follows the yardstick of the README: a wrong match is worse than no match, because it
writes an accounting entry nobody will look at again. Silent false positives come first, then
silent data loss, then false negatives, then operability.

## 1. It picks a winner when several invoices fit, instead of abstaining

`findMatch` sorts the candidates by distance to the due date and takes the first one. 192 of the
508 matches were picked among two or more invoices with the right amount and due date, and 35 of
them were exact ties settled by the order in which Postgres returned the rows. Recurring invoices
make this the normal case: a 59.99 € Orange direct debit has 13 candidates in its window.

The name bonus meant to break ties is wrong too:

- `label.includes(supplierName)` is a substring test. `VIR TRANSFERT SFRI SARL` "contains" `SFR`,
  so e04 goes to the SFR invoice.
- An empty `invoice_number` is contained in every label, so in e13b the Qonto invoice beats the
  Sage invoice that the label actually names.

**Consequence:** wrong accounting entries on the invoices customers check the least
(subscriptions, rent, utilities), while the invoice that was really paid stays unmatched and keeps
showing as owed.

## 2. It overwrites existing matches and lets one invoice pay several transactions

The job loads every transaction of the company, matched or not, and its `UPDATE` has no
`matched_invoice_id is null` guard. Candidates are never filtered on "already used".

- Every run decides every transaction again, so a match a user corrected by hand is replaced the
  next time the job runs. In e05 the manual OVH match is rewritten.
- 13 invoices end up matched to 26 transactions. In e05 a second 360 € OVH debit takes the invoice
  already matched by hand; in e12 a bank line imported twice (same `remote_id`) is matched twice.

**Consequence:** the job reverts customer corrections on every run and records double payments.

## 3. It matches transactions and invoices that are not eligible

None of the eligibility conditions are in the code:

- `Math.abs(transaction.amount)` turns incoming money into a payment: 8 customer receipts are
  matched to supplier invoices (e09, `VIR RECU CLIENT DUPONT`).
- Soft-deleted rows are not filtered: 5 deleted transactions and 12 deleted invoices are matched
  (e10).
- 29 matches point to `Cancelled` invoices.
- 23 matches use bank lines that are still `Pending`, which the bank can still change or drop.
- 150 matches point to invoices already `Paid`. We cannot tell whether this transaction paid them
  or something else did (see the note at the end).

**Consequence:** on this seed alone, at least 54 matches (incoming, deleted, cancelled) are wrong
by construction.

## 4. SQL injection, and a crash on an unknown SIREN

Every query is built by string interpolation. Calling the job with `' or '1'='1` as SIREN runs it
on whichever company Postgres returns first, and worse inputs can read or destroy any table. An
unknown SIREN leaves `company` undefined and the job dies on `company.id`.

It ranks below the accounting bugs only because the SIREN comes from our own scheduler today. The
day it comes from an API or an admin screen, it is the first item. The fix costs nothing:
parameterised queries.

## 5. Money is stored and compared as floating point

Amounts are `real` (float4) and the code compares `tax_free_total + vat_amount ===
Math.abs(amount)` on JavaScript doubles.

- 7,667 invoices (22 %) can never match: `512.83 + 102.57 = 615.4000000000001` (e03).
- float4 cannot hold every cent above 131,072 €, so large invoices are stored with a wrong amount.

**Consequence:** a fifth of the invoices are silently never matched, and large amounts are wrong
at rest.

## 6. Date arithmetic depends on the server's timezone

node-pg turns a `date` column into local midnight, while `due_date` is a string that `new Date()`
reads as UTC midnight. `dayDiff` then floors the difference, so the result moves by one day with
the timezone and daylight saving time. In e07 the due date is exactly 30 days after the
transaction, the day France switches to summer time: it matches with `TZ=UTC` and is missed with
`TZ=Europe/Paris`. The whole seed gives 506 matches in UTC and 508 in Paris.

**Consequence:** a laptop, the CI and production give different answers; boundary cases are
decided by the clock of the server.

## 7. No transaction, no concurrency control, no trace

Each `UPDATE` commits on its own. A crash halfway through leaves half a run. Two runs at the same
time read the same unmatched set and both write. Nothing records that a match was automatic, or
when it was made, so a bad run can be neither found nor undone.

## 8. Errors are swallowed

The loop catches every exception and prints `skip`. A `null` supplier name makes the scoring
throw, so e13a, a valid match with a single candidate, is silently skipped. A database outage
mid-run is swallowed the same way: the process still exits with 0 and prints
"Matched N of 1200".

**Consequence:** a failed run looks like a normal one.

## 9. It reloads every invoice for every transaction

`getCandidates` runs inside the loop: 1,200 queries, each returning the 35,017 invoices of the
company, about 42 million rows for one company, filtered in JavaScript. There is no index on
`company_id`.

**Consequence:** run time grows with transactions × invoices (38 s here); large customers will
time out and load the database for everyone.

## 10. The schema does not protect the data

- `due_date` is a `varchar` and amounts are `real` (items 5 and 6).
- No foreign keys: one transaction references an account that does not exist (e11).
- No uniqueness: the same bank line exists twice (`remote_id` `BNK-2026-000777`, e12), `siren` is
  not unique, and nothing says that an invoice can be matched only once.

**Consequence:** every bug above can write data that the schema should have refused.

## 11. Tests and tooling

The two existing tests cover `normalizeLabel` and `dayDiff`; nothing covers the matching rules.
The SIREN is hard-coded in `main.ts`, and there is no way to see what the job would do without
letting it write.
