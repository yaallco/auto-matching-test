import { BankTransaction } from './bank-transaction';
import { SupplierInvoice } from './supplier-invoice';

export type MatchReason = 'only_candidate' | 'invoice_number_in_label';

export type MatchDecision =
  | { outcome: 'matched'; transactionId: string; invoiceId: string; reason: MatchReason; candidateIds: string[] }
  | { outcome: 'already_paid'; transactionId: string; invoiceId: string; reason: MatchReason; candidateIds: string[] }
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
 * Supplier names only rule candidates out. What remains belongs to the supplier the label is
 * about, or the label is about no known supplier, so a name can never pick one invoice among
 * several.
 */
export function decide(
  transaction: BankTransaction,
  invoices: SupplierInvoice[],
  supplierNames: string[],
): MatchDecision {
  const transactionId = transaction.id;
  if (!transaction.isOutgoing()) return { outcome: 'skipped', transactionId, reason: 'incoming' };

  const candidates = invoices
    .filter((invoice) => invoice.couldBePaidBy(transaction))
    .filter((invoice) => !labelNamesAnotherSupplier(transaction, invoice, supplierNames));
  const candidateIds = candidates.map((invoice) => invoice.id);

  // Not decided yet, but it may turn out to be the payment of one of these invoices.
  if (!transaction.isBooked()) return { outcome: 'skipped', transactionId, reason: 'not_booked', candidateIds };

  if (candidates.length === 0) return { outcome: 'no_candidate', transactionId };
  if (candidates.length === 1) return designate(transaction, candidates[0], 'only_candidate', candidateIds);

  const cited = candidates.filter((invoice) => transaction.label.citesInvoiceNumber(invoice.invoiceNumber));
  if (cited.length === 1) return designate(transaction, cited[0], 'invoice_number_in_label', candidateIds);

  return { outcome: 'ambiguous', transactionId, candidateIds };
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

/**
 * "PRLV SEPA HISCOX" cannot pay an Allianz invoice, even when it is the only one with that amount.
 * One word of another supplier is enough to rule the invoice out ("CB METRO PARIS NANTERRE" is
 * about "Metro Cash & Carry"), unless the label fully names the supplier of this invoice. In
 * doubt this abstains, which is the cheap mistake.
 */
function labelNamesAnotherSupplier(
  transaction: BankTransaction,
  invoice: SupplierInvoice,
  supplierNames: string[],
): boolean {
  const { label } = transaction;
  return (
    !label.namesSupplier(invoice.supplierName) &&
    supplierNames.some((name) => name !== invoice.supplierName && label.mentionsSupplier(name))
  );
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

/** The invoice a decision designates, matched or already paid. */
function tieOf(decision: MatchDecision): string[] {
  return decision.outcome === 'matched' || decision.outcome === 'already_paid' ? [decision.invoiceId] : [];
}

/** The one place a match is decided: an invoice already marked paid is reported, never matched. */
function designate(
  transaction: BankTransaction,
  invoice: SupplierInvoice,
  reason: MatchReason,
  candidateIds: string[],
): MatchDecision {
  const designation = { transactionId: transaction.id, invoiceId: invoice.id, reason, candidateIds };
  return invoice.isAwaitingPayment()
    ? { outcome: 'matched', ...designation }
    : { outcome: 'already_paid', ...designation };
}

function countBy(ids: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const id of ids) {
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}
