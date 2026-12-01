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

**Consequence:** on this seed alone, at least 52 matches (incoming, deleted, cancelled) are wrong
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

---

# What I changed

The rules now live in a small domain model, `src/domain`:

- value objects for money (`Money`, integer cents), days (`CalendarDate`, no time, no timezone)
  and bank labels (`BankLabel`, compared word by word);
- two entities whose methods carry the rules: `SupplierInvoice.couldBePaidBy(transaction)` /
  `isAwaitingPayment()` and `BankTransaction.isOutgoing()` / `isBooked()`;
- one domain service, `auto-matching.ts`, which decides and keeps one transaction per invoice.

The use case (`src/application`) loads, decides and saves. Postgres sits behind a single
repository port (`src/infrastructure`). The migration stores money as `numeric` and due dates as
`date`, refusing to guess a due date not written YYYY-MM-DD (`05/08/2026` would become 8 May;
blank ones become null), adds a unique index so that an invoice is matched once, and records
`matched_at` and `match_source`.

For each open transaction:

1. skip incoming money and bank lines not booked yet;
2. keep the invoices that could be paid by it: status `ToPay`, `Pending` or `Paid`, same total to
   the cent, due date from 3 days before to 30 days after. A `Paid` invoice with no bank line
   stays in, since this transaction may be what paid it, and so does an invoice this job matched
   on an earlier run, so that a run never builds on the matches of the one before;
3. rule out an invoice when the label mentions another known supplier and nothing that could mean
   the invoice's own. When it could mean both, the invoice stays in doubt: it competes but is never
   matched. Part of the name is enough (`ORANGE BUSINESS` could be Orange Business Services, `OVH
   SAS` could be OVHcloud), and so is the invoice number. A name split in two words counts in full
   (`OVH CLOUD` names OVHcloud);
4. one invoice left, or exactly one whose number the label cites: that is the one. Otherwise
   abstain. A number counts as cited only with 6 characters or more mixing letters and digits, or
   without letters 9 digits or more, since a day, a word or a date such as `12/05/2026` can turn up
   in a label by chance. If the invoice is already `Paid`, report it and write nothing. If this job
   matched it on an earlier run, report it separately, even when it is now `Paid`: that match is
   wrong, this line is a duplicate, or the invoice was paid twice;
5. being the only candidate is not enough when another open transaction, booked or not, could
   have paid the same invoice, unless that one alone is tied to another invoice; an invoice given to
   two transactions goes to neither.

On the seed: 243 matches (231 single candidates, 12 cited invoice numbers), 104 transactions
pointing to an invoice already paid, 176 ambiguous, 2 conflicts (the rent line imported twice), 458
without a candidate and 204 skipped (152 incoming, 52 pending). That is half the matches of the old
job, on purpose. The run takes under a second instead of 38 s, gives the same result in every
timezone, and a second run matches nothing. The 13 scenarios and these counts are pinned by
integration tests on a real Postgres (Testcontainers, so `npm test` needs Docker).
`npm start -- --dry-run` shows what a run would write.

I found one bug in my own rules by reading every match whose label does not name its supplier. I
first ruled an invoice out only when the label named another supplier in full, which let six wrong
matches through: `VIR SEPA LEFEBVRE AVOCATS` paid a Kiloutou invoice because the supplier is
called "Cabinet Lefebvre Avocats". One word of another supplier now rules an invoice out.

A second one came from review. Leaving `Paid` invoices out before counting candidates made a 54 €
`CB ATLASSIAN` debit look like it had a single candidate, while four paid Atlassian invoices of
54 € fell in its window. They now compete without ever being matched. That alone could hand an
invoice to the other side of a conflict (no such case on the seed, a unit test shows it), hence
the stricter rule 5.

A third review showed that ruling an invoice out is not the safe side either. `PRLV SEPA OVH
CLOUD`, with an OVHcloud and an OVH SAS invoice of the same amount, dropped OVHcloud (the label
holds words of OVH SAS and Google Cloud) and matched OVH SAS; `PRLV SEPA ORANGE BUSINESS` did the
same to Orange Business Services, and `PRLV SEPA OVH SAS F-2026-00117` dropped even the OVHcloud
invoice it cites. Hence the doubt in rule 3. Apart from names split in two words, it can only turn
the match of a transaction into an abstention, never change the invoice or how rule 5 checks it.
A transaction that abstains no longer holds an invoice, though, which can settle a conflict it was
part of, or one between others, as rule 5 says. On the seed, no match changes and 21 `PRLV SEPA
OVH SAS` lines go from no candidate to ambiguous. The same review caught `ECH 13 05` citing invoice
"13", hence the length and letters in rule 4; dropping such a citation can also leave a single
real one, and a match.

A fourth came from running the job twice. The invoices a run matched used to vanish from the next
run, so a bank line left ambiguous between one of them and another invoice got the other one the
next night, on evidence the first run had judged too weak. They now compete without ever being
matched again: on the same data, running the job twice gives the same matches as running it once.

# Note

**Left undone on purpose.** One transaction pays one invoice of the same amount: partial payments,
one transfer for several invoices, bank fees, foreign currencies and credit notes are out. Rule 5
only sees the bank lines present at run time: a line that arrives later, up to 3 days after the due
date, cannot contest a match already written. Conversely, an invoice the job matched keeps
competing, for bank lines dated from 30 days before its due date to 3 days after: a later line that
fits it and one other invoice stays ambiguous, unless its label cites or rules out one of them.
There are no foreign keys and no uniqueness on `(account_id, remote_id)`, because the seed itself
holds an orphan transaction and a bank line imported twice; those constraints need a data clean-up
first, and the conflict rule covers the duplicate meanwhile. Concurrency is optimistic: a run that
loses the race saves nothing and can run again. A lock per company comes next if runs overlap often.
Matches written by the old job are left as they are: nothing tells them apart from manual ones, so
they should be reviewed, not reverted blindly. That review comes before the migration: after one run
of the old job on the seed, 12 invoices are matched to two live transactions and the unique index
refuses to build. The migration runs in one transaction, so it then changes nothing; it is the same
with a due date it refuses to guess (with `psql`, pass `-X -v ON_ERROR_STOP=1`, or it still exits
with 0). Afterwards, whatever writes due dates must send YYYY-MM-DD: Postgres would read
`05/08/2026` into the `date` column by its DateStyle, month first by default, without an error.

**What I need from product.**

- `Paid` invoices with no bank line: settled some other way, or marked paid by the customer
  before the bank line arrived? I never match them, but they compete with open invoices. The
  report counts 104 transactions that point to exactly one of them, and 26 of those labels cite its
  number (`VIR TRANSGOURMET F-2026-00007`). This decision moves the most matches.
- Pending bank lines: wait until they are booked, as now, or match them early?
- 175 of the 176 ambiguous cases have candidates from a single supplier, mostly recurring
  invoices, with 11 candidates at the median, paid ones included. Is "the oldest unpaid invoice"
  acceptable for subscriptions, or must a person choose?
- Invoices without a due date: is there another date, such as the issue date, we can trust?
- The −3/+30 window should be checked against real confirmed matches; direct debits are often
  taken before the due date. So should the length a cited invoice number needs.

**What I would build next.**

1. A review queue: store ambiguous decisions with their candidates so the customer confirms in one
   click. It turns abstentions into quick manual work and gives us labelled data.
2. Stronger evidence than label text: the creditor identifier of SEPA direct debits, the IBAN of
   transfers, and supplier aliases learnt from confirmed matches. On the seed, 21 lines say `PRLV
   SEPA OVH SAS` while every open invoice of their amount is from OVHcloud: they stay ambiguous
   until something says the two names are one company. The other way round, `PRLV SEPA OVHCLOUD`
   still rules out an OVH SAS invoice: doubting SFR on `VIR TRANSFERT SFRI SARL` would cost e04 its
   match.
3. Precision per rule, measured on the matches customers undo, before relaxing any rule.
4. Matching triggered when a bank line or an invoice arrives, instead of a batch over everything.
