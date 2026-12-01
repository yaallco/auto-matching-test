/**
 * An amount in euro cents. Integers keep sums and comparisons exact,
 * where floats give 512.83 + 102.57 = 615.4000000000001.
 */
export class Money {
  private constructor(readonly cents: number) {}

  /** Reads a decimal string such as "-615.40", the way Postgres returns a `numeric`. */
  static fromDecimal(value: string): Money {
    const match = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
    if (!match) {
      throw new Error(`Invalid amount: "${value}"`);
    }
    const [, minus, units, decimals = ''] = match;
    const cents = Number(units) * 100 + Number(decimals.padEnd(2, '0'));
    return new Money(minus ? -cents : cents);
  }

  plus(other: Money): Money {
    return new Money(this.cents + other.cents);
  }

  abs(): Money {
    return new Money(Math.abs(this.cents));
  }

  isNegative(): boolean {
    return this.cents < 0;
  }

  equals(other: Money): boolean {
    return this.cents === other.cents;
  }
}
