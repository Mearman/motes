/**
 * Numbers spelled as the `motes` command line spells them, so a log the app writes is byte for byte the one `motes search` writes. The command line writes JSON with `serde_json`, whose doubles go through `ryu`, and the parameters of its CSV with Rust's `Display`; both use the shortest digits that read back as the same double, which `Number.prototype.toExponential` with no argument also gives, and differ only in where the decimal point and exponent go.
 */

/** The digits and decimal exponent of a finite, non-zero magnitude: the value is `0.DIGITS` times ten to the `point`. */
interface Decimal {
  readonly digits: string;
  readonly point: number;
}

/** The largest position of the decimal point `ryu` writes without an exponent. */
const RYU_POSITIONAL_LIMIT = 16;
/** `ryu` writes a number below one without an exponent while its point is above this. */
const RYU_SMALL_LIMIT = -5;

function decimal(magnitude: number): Decimal {
  const [mantissa = "", exponent = ""] = magnitude.toExponential().split("e");
  const digits = mantissa.replace(".", "");

  return { digits, point: Number(exponent) + 1 };
}

function checkFinite(value: number): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${String(value)} has no spelling in a search log`);
  }
}

/**
 * A double as `serde_json` writes it: positional with at least one decimal (`42.0`, `0.25`, `0.00001`) while the point is within `ryu`'s limits, otherwise exponential with a signed exponent (`1e+16`, `1.5e-7`), and `-0.0` for negative zero.
 * @param value - A finite double.
 * @returns The spelling.
 * @throws RangeError for a value that is not finite, which a search log never holds.
 */
export function jsonDouble(value: number): string {
  checkFinite(value);
  const sign = value < 0 || Object.is(value, -0) ? "-" : "";
  if (value === 0) {
    return `${sign}0.0`;
  }
  const { digits, point } = decimal(Math.abs(value));
  if (digits.length <= point && point <= RYU_POSITIONAL_LIMIT) {
    return `${sign}${digits}${"0".repeat(point - digits.length)}.0`;
  }
  if (point > 0 && point <= RYU_POSITIONAL_LIMIT) {
    return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
  }
  if (point > RYU_SMALL_LIMIT && point <= 0) {
    return `${sign}0.${"0".repeat(-point)}${digits}`;
  }
  const fraction = digits.length > 1 ? `.${digits.slice(1)}` : "";

  const exponent = point - 1;

  return `${sign}${digits.slice(0, 1)}${fraction}e${exponent < 0 ? "" : "+"}${String(exponent)}`;
}

/**
 * A double as Rust's `Display` writes it: always positional, without a decimal point for a whole number (`42`, `1000000000000000000000`, `0.0000001`), and `-0` for negative zero.
 * @param value - A finite double.
 * @returns The spelling.
 * @throws RangeError for a value that is not finite.
 */
export function displayDouble(value: number): string {
  checkFinite(value);
  const sign = value < 0 || Object.is(value, -0) ? "-" : "";
  if (value === 0) {
    return `${sign}0`;
  }
  const { digits, point } = decimal(Math.abs(value));
  if (digits.length <= point) {
    return `${sign}${digits}${"0".repeat(point - digits.length)}`;
  }
  if (point > 0) {
    return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
  }

  return `${sign}0.${"0".repeat(-point)}${digits}`;
}
