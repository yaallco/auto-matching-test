import { BankTransaction } from './bank-transaction';
import { SupplierInvoice } from './supplier-invoice';

/** What is still open for a company: the material the matching works on. */
export interface OpenItems {
  /** Live transactions of the company's accounts that are not matched yet. */
  transactions: BankTransaction[];
  /**
   * Live invoices of the company, except those matched by hand or by the old job, which are
   * settled. Those this job matched are kept, flagged, so that they still compete.
   */
  invoices: SupplierInvoice[];
  /** Every supplier the company has invoices from, to recognise them in bank labels. */
  supplierNames: string[];
}

export interface Match {
  transactionId: string;
  invoiceId: string;
}

export interface MatchingRepository {
  /** Returns null when no company has this SIREN. */
  loadOpenItems(siren: string): Promise<OpenItems | null>;

  /**
   * Saves every match or none. Throws ConcurrentMatchingError when a transaction or an invoice
   * was matched by someone else since it was loaded.
   */
  saveMatches(matches: Match[]): Promise<void>;
}

export class ConcurrentMatchingError extends Error {
  constructor() {
    super('Some transactions or invoices were matched by someone else meanwhile; nothing was saved.');
  }
}
