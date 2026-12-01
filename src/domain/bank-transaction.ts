import { BankLabel } from './bank-label';
import { CalendarDate } from './calendar-date';
import { Money } from './money';

export class BankTransaction {
  readonly id: string;
  /** Negative when money leaves the account. */
  readonly amount: Money;
  readonly label: BankLabel;
  readonly date: CalendarDate;
  readonly status: string;

  constructor(props: { id: string; amount: Money; label: BankLabel; date: CalendarDate; status: string }) {
    this.id = props.id;
    this.amount = props.amount;
    this.label = props.label;
    this.date = props.date;
    this.status = props.status;
  }

  /** Only money leaving the account can pay a supplier invoice. */
  isOutgoing(): boolean {
    return this.amount.isNegative();
  }

  /** A pending bank line can still change or disappear, so it is matched once booked. */
  isBooked(): boolean {
    return this.status === 'Booked';
  }
}
