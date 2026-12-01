import { BankTransaction } from './bank-transaction';
import { CalendarDate } from './calendar-date';
import { Money } from './money';

/** Statuses of an invoice still owed: the only ones a match is ever written for. */
const AWAITING_PAYMENT = ['ToPay', 'Pending'];

/**
 * A paid invoice with no bank line attached was paid somehow, maybe by this very transaction. We
 * cannot tell, so it is never matched, but it still competes with the open invoices: it can make a
 * decision ambiguous. A cancelled invoice is owed by no one and does not compete.
 */
const MAY_BE_PAID_BY_A_TRANSACTION = [...AWAITING_PAYMENT, 'Paid'];

/** The due date must fall between 3 days before and 30 days after the transaction date. */
const DAYS_BEFORE_TRANSACTION = 3;
const DAYS_AFTER_TRANSACTION = 30;

export class SupplierInvoice {
  readonly id: string;
  readonly supplierName: string | null;
  readonly invoiceNumber: string | null;
  readonly total: Money;
  readonly dueDate: CalendarDate | null;
  readonly status: string;
  /**
   * Matched by an earlier run of this job. It still competes, so that a run never builds on the
   * matches of the one before, but it is never matched again. An invoice matched by hand, or by the
   * old job, is settled and not loaded at all.
   */
  readonly matchedByThisJob: boolean;

  constructor(props: {
    id: string;
    supplierName: string | null;
    invoiceNumber: string | null;
    taxFreeTotal: Money;
    vatAmount: Money;
    dueDate: CalendarDate | null;
    status: string;
    matchedByThisJob: boolean;
  }) {
    this.id = props.id;
    this.supplierName = props.supplierName;
    this.invoiceNumber = props.invoiceNumber;
    this.total = props.taxFreeTotal.plus(props.vatAmount);
    this.dueDate = props.dueDate;
    this.status = props.status;
    this.matchedByThisJob = props.matchedByThisJob;
  }

  /** The rule of the job: owed or paid, same amount to the cent, due date in the window. */
  couldBePaidBy(transaction: BankTransaction): boolean {
    return (
      MAY_BE_PAID_BY_A_TRANSACTION.includes(this.status) &&
      this.total.equals(transaction.amount.abs()) &&
      this.isDueAround(transaction.date)
    );
  }

  isAwaitingPayment(): boolean {
    return AWAITING_PAYMENT.includes(this.status);
  }

  private isDueAround(date: CalendarDate): boolean {
    return (
      this.dueDate !== null &&
      this.dueDate.isBetween(date.addDays(-DAYS_BEFORE_TRANSACTION), date.addDays(DAYS_AFTER_TRANSACTION))
    );
  }
}
