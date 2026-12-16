/* Exact decimals of the condition language (ADR-010): a big integer of units of 10^-18, at most 38 digits.
   There is no floating point here; text is read character by character. */

const PLACES = 18;
const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);
const SCALE = BigInt("1000000000000000000"); // 10^18
const LIMIT = BigInt("100000000000000000000000000000000000000"); // 10^38: the units must stay below it

/** An arithmetic result over 38 digits. The evaluator turns it into the fault `overflow`. */
export class DecimalOverflow extends Error {
  constructor() {
    super("the number has more than 38 digits");
    this.name = "DecimalOverflow";
  }
}

/** Division rounded to the nearest unit, a tie to the even unit. */
function divideRounded(numerator: bigint, denominator: bigint): bigint {
  const negative = (numerator < ZERO) !== (denominator < ZERO);
  const top = numerator < ZERO ? -numerator : numerator;
  const bottom = denominator < ZERO ? -denominator : denominator;
  let quotient = top / bottom;
  const twice = (top - quotient * bottom) * TWO;
  if (twice > bottom || (twice === bottom && quotient % TWO === ONE)) quotient += ONE;
  return negative ? -quotient : quotient;
}

export class Decimal {
  private constructor(readonly units: bigint) {}

  private static checked(units: bigint): Decimal {
    if (units >= LIMIT || units <= -LIMIT) throw new DecimalOverflow();
    return new Decimal(units);
  }

  /** Strict text: an optional minus, digits without leading zeros, an optional point with 1 to 18 digits. Nothing else. */
  static parse(text: string): Decimal | null {
    if (typeof text !== "string" || text.length === 0 || text.length > 40) return null;
    let at = text.charCodeAt(0) === 45 ? 1 : 0; // "-"
    const wholeStart = at;
    while (at < text.length && text.charCodeAt(at) >= 48 && text.charCodeAt(at) <= 57) at += 1;
    const whole = text.slice(wholeStart, at);
    if (whole.length === 0 || (whole.length > 1 && whole.charCodeAt(0) === 48)) return null;
    let fraction = "";
    if (at < text.length) {
      if (text.charCodeAt(at) !== 46) return null; // "."
      const fractionStart = at + 1;
      at = fractionStart;
      while (at < text.length && text.charCodeAt(at) >= 48 && text.charCodeAt(at) <= 57) at += 1;
      fraction = text.slice(fractionStart, at);
      if (at !== text.length || fraction.length === 0 || fraction.length > PLACES) return null;
    }
    const units = BigInt(whole) * SCALE + BigInt(fraction.padEnd(PLACES, "0"));
    if (units >= LIMIT) return null;
    return new Decimal(wholeStart === 1 ? -units : units);
  }

  /** A whole number from JSON; only safe integers reach here. */
  static fromInteger(value: number): Decimal {
    return new Decimal(BigInt(value) * SCALE);
  }

  plus(other: Decimal): Decimal {
    return Decimal.checked(this.units + other.units);
  }

  minus(other: Decimal): Decimal {
    return Decimal.checked(this.units - other.units);
  }

  times(other: Decimal): Decimal {
    return Decimal.checked(divideRounded(this.units * other.units, SCALE));
  }

  /** Division by zero has no answer: null, which the evaluator reads as unknown. */
  dividedBy(other: Decimal): Decimal | null {
    if (other.units === ZERO) return null;
    return Decimal.checked(divideRounded(this.units * SCALE, other.units));
  }

  compare(other: Decimal): -1 | 0 | 1 {
    return this.units < other.units ? -1 : this.units > other.units ? 1 : 0;
  }

  /** The shortest exact text: no exponent, no trailing zeros after the point. */
  toString(): string {
    const negative = this.units < ZERO;
    const digits = (negative ? -this.units : this.units).toString().padStart(PLACES + 1, "0");
    const fraction = digits.slice(-PLACES);
    let end = fraction.length;
    while (end > 0 && fraction.charCodeAt(end - 1) === 48) end -= 1;
    const shown = digits.slice(0, -PLACES) + (end > 0 ? "." + fraction.slice(0, end) : "");
    return negative ? "-" + shown : shown;
  }

  toJSON(): string {
    return this.toString();
  }
}
