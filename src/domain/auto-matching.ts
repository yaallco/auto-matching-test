import { BankTransaction } from './bank-transaction';
import { SupplierInvoice } from './supplier-invoice';

export type MatchReason = 'only_candidate' | 'invoice_number_in_label';

export type MatchDecision =
  | { outcome: 'matched'; transactionId: string; invoiceId: string; reason: MatchReason }
  | { outcome: 'ambiguous'; transactionId: string; candidateIds: string[] }
  | { outcome: 'conflict'; transactionId: string; invoiceId: string }
  | { outcome: 'no_candidate'; transactionId: string }
  | { outcome: 'skipped'; transactionId: string; reason: 'incoming' | 'not_booked' };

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
  if (!transaction.isBooked()) return { outcome: 'skipped', transactionId, reason: 'not_booked' };

  const candidates = invoices
    .filter((invoice) => invoice.couldBePaidBy(transaction))
    .filter((invoice) => !labelNamesAnotherSupplier(transaction, invoice, supplierNames));

  if (candidates.length === 0) return { outcome: 'no_candidate', transactionId };
  if (candidates.length === 1) return matched(transaction, candidates[0], 'only_candidate');

  const cited = candidates.filter((invoice) => transaction.label.citesInvoiceNumber(invoice.invoiceNumber));
  if (cited.length === 1) return matched(transaction, cited[0], 'invoice_number_in_label');

  return { outcome: 'ambiguous', transactionId, candidateIds: candidates.map((invoice) => invoice.id) };
}

/**
 * Decides for every transaction of a company, then enforces that an invoice pays one transaction
 * only: when several transactions claim the same invoice, none of them gets it.
 */
export function matchTransactions(
  transactions: BankTransaction[],
  invoices: SupplierInvoice[],
  supplierNames: string[],
): MatchDecision[] {
  const decisions = transactions.map((transaction) => decide(transaction, invoices, supplierNames));

  const claims = new Map<string, number>();
  for (const decision of decisions) {
    if (decision.outcome === 'matched') {
      claims.set(decision.invoiceId, (claims.get(decision.invoiceId) ?? 0) + 1);
    }
  }

  return decisions.map((decision) =>
    decision.outcome === 'matched' && claims.get(decision.invoiceId)! > 1
      ? { outcome: 'conflict', transactionId: decision.transactionId, invoiceId: decision.invoiceId }
      : decision,
  );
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

function matched(transaction: BankTransaction, invoice: SupplierInvoice, reason: MatchReason): MatchDecision {
  return { outcome: 'matched', transactionId: transaction.id, invoiceId: invoice.id, reason };
}
