import { describe, expect, it } from 'vitest';
import { CalendarDate } from './calendar-date';

describe('CalendarDate', () => {
  it('reads and writes ISO dates', () => {
    expect(CalendarDate.parse('2026-03-29').toString()).toBe('2026-03-29');
  });

  it.each(['2026-02-30', '2026-13-01', '29/03/2026', ''])('rejects "%s"', (value) => {
    expect(() => CalendarDate.parse(value)).toThrow('Invalid date');
  });

  it('counts whole days across a daylight saving change', () => {
    expect(CalendarDate.parse('2026-03-29').addDays(30).toString()).toBe('2026-04-28');
  });

  it('counts whole days across months and years', () => {
    expect(CalendarDate.parse('2026-12-30').addDays(3).toString()).toBe('2027-01-02');
    expect(CalendarDate.parse('2026-03-01').addDays(-3).toString()).toBe('2026-02-26');
  });

  it('includes both bounds of a range', () => {
    const first = CalendarDate.parse('2026-03-26');
    const last = CalendarDate.parse('2026-04-28');

    expect(first.isBetween(first, last)).toBe(true);
    expect(last.isBetween(first, last)).toBe(true);
    expect(first.addDays(-1).isBetween(first, last)).toBe(false);
    expect(last.addDays(1).isBetween(first, last)).toBe(false);
  });
});
