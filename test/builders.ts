import { BankLabel } from '../src/domain/bank-label';
import { BankTransaction } from '../src/domain/bank-transaction';
import { CalendarDate } from '../src/domain/calendar-date';
import { Money } from '../src/domain/money';
import { SupplierInvoice } from '../src/domain/supplier-invoice';

export function aTransaction(
  overrides: { id?: string; amount?: string; label?: string; date?: string; status?: string } = {},
): BankTransaction {
  return new BankTransaction({
    id: overrides.id ?? 'tx-1',
    amount: Money.fromDecimal(overrides.amount ?? '-120.00'),
    label: new BankLabel(overrides.label ?? 'PRLV SEPA ORANGE SA'),
    date: CalendarDate.parse(overrides.date ?? '2026-05-10'),
    status: overrides.status ?? 'Booked',
  });
}

export function anInvoice(
  overrides: {
    id?: string;
    supplierName?: string | null;
    invoiceNumber?: string | null;
    taxFreeTotal?: string;
    vatAmount?: string;
    dueDate?: string | null;
    status?: string;
    matchedByThisJob?: boolean;
  } = {},
): SupplierInvoice {
  const dueDate = overrides.dueDate === undefined ? '2026-05-10' : overrides.dueDate;
  return new SupplierInvoice({
    id: overrides.id ?? 'inv-1',
    supplierName: overrides.supplierName === undefined ? 'Orange' : overrides.supplierName,
    invoiceNumber: overrides.invoiceNumber === undefined ? 'F-2026-00001' : overrides.invoiceNumber,
    taxFreeTotal: Money.fromDecimal(overrides.taxFreeTotal ?? '100.00'),
    vatAmount: Money.fromDecimal(overrides.vatAmount ?? '20.00'),
    dueDate: dueDate === null ? null : CalendarDate.parse(dueDate),
    status: overrides.status ?? 'ToPay',
    matchedByThisJob: overrides.matchedByThisJob ?? false,
  });
}
