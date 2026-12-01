import { BankTransaction } from './bank-transaction';
import { SupplierInvoice } from './supplier-invoice';

export type MatchReason = 'only_candidate' | 'invoice_number_in_label';

export type MatchDecision =
  | { outcome: 'matched'; transactionId: string; invoiceId: string; reason: MatchReason; candidateIds: string[] }
  | { outcome: 'already_paid'; transactionId: string; invoiceId: string; reason: MatchReason; candidateIds: string[] }
  | { outcome: 'already_matched'; transactionId: string; invoiceId: string; reason: MatchReason; candidateIds: string[] }
  | { outcome: 'ambiguous'; transactionId: string; candidateIds: string[] }
  | { outcome: 'conflict'; transactionId: string; invoiceId: string }
  | { outcome: 'no_candidate'; transactionId: string }
  | { outcome: 'skipped'; transactionId: string; reason: 'incoming' }
  | { outcome: 'skipped'; transactionId: string; reason: 'not_booked'; candidateIds: string[] };

export type MatchOutcome = MatchDecision['outcome'];

/**
 * Decides which invoice, if any, a transaction pays. When the evidence does not single out one
 * invoice, it abstains: a wrong match is worse than no match. The closest due date is never
 * evidence, since recurring invoices share the same amount every month.
 *
 * Supplier names only rule candidates out or leave them in doubt, so a name can never pick one
 * invoice among several.
 */
export function decide(
  transaction: BankTransaction,
  invoices: SupplierInvoice[],
  supplierNames: string[],
): MatchDecision {
  const transactionId = transaction.id;
  if (!transaction.isOutgoing()) return { outcome: 'skipped', transactionId, reason: 'incoming' };

  const verdicts = new Map<SupplierInvoice, NameVerdict>();
  for (const invoice of invoices) {
    if (!invoice.couldBePaidBy(transaction)) continue;
    const verdict = nameVerdict(transaction, invoice, supplierNames);
    if (verdict !== 'out') verdicts.set(invoice, verdict);
  }
  const candidateIds = [...verdicts.keys()].map((invoice) => invoice.id);

  // Not decided yet, but it may turn out to be the payment of one of these invoices.
  if (!transaction.isBooked()) return { outcome: 'skipped', transactionId, reason: 'not_booked', candidateIds };

  if (verdicts.size === 0) return { outcome: 'no_candidate', transactionId };

  const designation = designatedAmong(verdicts, transaction);
  if (!designation) return { outcome: 'ambiguous', transactionId, candidateIds };
  return designate(transaction, designation.invoice, designation.reason, candidateIds);
}

/**
 * The only candidate, or the only one whose number the label cites. A candidate left in doubt
 * competes, but is never the one. Nor does it change how other transactions may contest the match:
 * the only candidate the label is sure of still counts as an only candidate.
 */
function designatedAmong(
  verdicts: Map<SupplierInvoice, NameVerdict>,
  transaction: BankTransaction,
): { invoice: SupplierInvoice; reason: MatchReason } | undefined {
  const candidates = [...verdicts.keys()];
  const cited = candidates.filter((invoice) => transaction.label.citesInvoiceNumber(invoice.invoiceNumber));
  const designated = candidates.length === 1 ? candidates[0] : cited.length === 1 ? cited[0] : undefined;
  if (!designated || verdicts.get(designated) === 'doubt') return undefined;

  const sure = candidates.filter((invoice) => verdicts.get(invoice) === 'in');
  return { invoice: designated, reason: sure.length === 1 ? 'only_candidate' : 'invoice_number_in_label' };
}

/**
 * Decides for every open transaction of a company, then makes sure an invoice pays one
 * transaction only. Being the only candidate proves nothing when another transaction, booked or
 * not, could have paid the same invoice, so that invoice goes to no one. A transaction that alone is
 * tied to an invoice claims that one only. A cited invoice number is stronger evidence: it only
 * loses when another transaction is tied to the same invoice.
 */
export function matchTransactions(
  transactions: BankTransaction[],
  invoices: SupplierInvoice[],
  supplierNames: string[],
): MatchDecision[] {
  const decisions = transactions.map((transaction) => decide(transaction, invoices, supplierNames));

  const tiedTo = countBy(decisions.flatMap(tieOf));
  const claimedBy = countBy(decisions.flatMap((decision) => claimsOf(decision, tiedTo)));

  return decisions.map((decision) => {
    if (decision.outcome !== 'matched') return decision;
    const claims = decision.reason === 'only_candidate' ? claimedBy : tiedTo;
    // Anything but exactly this one claim, even a missing count, means no match.
    return claims.get(decision.invoiceId) === 1
      ? decision
      : { outcome: 'conflict', transactionId: decision.transactionId, invoiceId: decision.invoiceId };
  });
}

type NameVerdict = 'in' | 'doubt' | 'out';

/**
 * What the label says about the supplier of an invoice. "PRLV SEPA HISCOX" cannot pay an Allianz
 * invoice, even when it is the only one with that amount: one word of another supplier, and none
 * of this one, rules the invoice out ("CB METRO PARIS NANTERRE" is about Metro Cash & Carry).
 *
 * Ruling out is not always the safe side: it can leave a wrong invoice alone. So when the label
 * mentions another supplier but might also mean this one, the invoice stays in doubt: "PRLV SEPA
 * ORANGE BUSINESS" may be a cut "Orange Business Services", "PRLV SEPA OVH SAS" may be OVHcloud,
 * and a label citing the number of the invoice may mean it whatever name it gives. The invoice
 * competes, the way an invoice already paid does, so that no other is left alone, but it is never
 * matched.
 */
function nameVerdict(transaction: BankTransaction, invoice: SupplierInvoice, supplierNames: string[]): NameVerdict {
  const { label } = transaction;
  if (label.namesSupplier(invoice.supplierName)) return 'in';
  if (!supplierNames.some((name) => name !== invoice.supplierName && label.mentionsSupplier(name))) return 'in';
  const mightMeanIt = label.mightMeanSupplier(invoice.supplierName) || label.citesInvoiceNumber(invoice.invoiceNumber);
  return mightMeanIt ? 'doubt' : 'out';
}

/**
 * The invoices a decision lays claim to: the one it is tied to when no other decision is tied to
 * it, otherwise every invoice it could have paid. Two labels citing the same invoice prove nothing
 * about the other candidates.
 */
function claimsOf(decision: MatchDecision, tiedTo: Map<string, number>): string[] {
  const tie = tieOf(decision);
  if (tie.length === 1 && tiedTo.get(tie[0]) === 1) return tie;
  return 'candidateIds' in decision ? decision.candidateIds : [];
}

/** The invoice a decision designates, whether it is matched or only reported. */
function tieOf(decision: MatchDecision): string[] {
  switch (decision.outcome) {
    case 'matched':
    case 'already_paid':
    case 'already_matched':
      return [decision.invoiceId];
    default:
      return [];
  }
}

/**
 * The one place a match is decided. An invoice already marked paid is reported, never matched. An
 * invoice this job matched on an earlier run is reported separately, even when it is now marked
 * paid: that match is wrong, this bank line is a duplicate, or the invoice was paid twice.
 */
function designate(
  transaction: BankTransaction,
  invoice: SupplierInvoice,
  reason: MatchReason,
  candidateIds: string[],
): MatchDecision {
  const designation = { transactionId: transaction.id, invoiceId: invoice.id, reason, candidateIds };
  if (invoice.matchedByThisJob) return { outcome: 'already_matched', ...designation };
  if (!invoice.isAwaitingPayment()) return { outcome: 'already_paid', ...designation };
  return { outcome: 'matched', ...designation };
}

function countBy(ids: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const id of ids) {
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}
