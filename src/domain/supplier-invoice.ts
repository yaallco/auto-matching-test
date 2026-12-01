import { BankTransaction } from './bank-transaction';
import { CalendarDate } from './calendar-date';
import { Money } from './money';

/**
 * Statuses of an invoice still waiting to be paid. 'Paid' is left out on purpose: we cannot tell
 * whether this transaction paid it or something else did, and a wrong match is worse than none.
 */
const PAYABLE_STATUSES = ['ToPay', 'Pending'];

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

  constructor(props: {
    id: string;
    supplierName: string | null;
    invoiceNumber: string | null;
    taxFreeTotal: Money;
    vatAmount: Money;
    dueDate: CalendarDate | null;
    status: string;
  }) {
    this.id = props.id;
    this.supplierName = props.supplierName;
    this.invoiceNumber = props.invoiceNumber;
    this.total = props.taxFreeTotal.plus(props.vatAmount);
    this.dueDate = props.dueDate;
    this.status = props.status;
  }

  /** The rule of the job: right status, same amount to the cent, due date in the window. */
  couldBePaidBy(transaction: BankTransaction): boolean {
    return this.isPayable() && this.total.equals(transaction.amount.abs()) && this.isDueAround(transaction.date);
  }

  private isPayable(): boolean {
    return PAYABLE_STATUSES.includes(this.status);
  }

  private isDueAround(date: CalendarDate): boolean {
    return (
      this.dueDate !== null &&
      this.dueDate.isBetween(date.addDays(-DAYS_BEFORE_TRANSACTION), date.addDays(DAYS_AFTER_TRANSACTION))
    );
  }
}
