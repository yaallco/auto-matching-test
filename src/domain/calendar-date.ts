const MS_PER_DAY = 86_400_000;

/**
 * A day in the calendar, with no time and no timezone: "2026-03-29" is the same day on every
 * server. It only counts days, so daylight saving time cannot shift a comparison.
 */
export class CalendarDate {
  private constructor(private readonly daysSinceEpoch: number) {}

  /** Reads an ISO date such as "2026-03-29" and rejects days that do not exist. */
  static parse(isoDate: string): CalendarDate {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
      throw new Error(`Invalid date: "${isoDate}"`);
    }
    const [year, month, day] = isoDate.split('-').map(Number);
    const date = new CalendarDate(Date.UTC(year, month - 1, day) / MS_PER_DAY);
    if (date.toString() !== isoDate) {
      throw new Error(`Invalid date: "${isoDate}"`);
    }
    return date;
  }

  addDays(days: number): CalendarDate {
    return new CalendarDate(this.daysSinceEpoch + days);
  }

  /** Both bounds included. */
  isBetween(first: CalendarDate, last: CalendarDate): boolean {
    return first.daysSinceEpoch <= this.daysSinceEpoch && this.daysSinceEpoch <= last.daysSinceEpoch;
  }

  toString(): string {
    return new Date(this.daysSinceEpoch * MS_PER_DAY).toISOString().slice(0, 10);
  }
}
