/** The numbers a field takes. */
export interface EntryLimits {
  /** The least value. */
  readonly min: number;
  /** The greatest value, or `Number.POSITIVE_INFINITY` where there is none. */
  readonly max: number;
  /** Whether only whole numbers are taken. */
  readonly whole: boolean;
}

/** What a field's text amounts to: a number it takes, or a refusal with the message that says what it takes. */
export type Entry =
  | { readonly kind: "value"; readonly value: number }
  | { readonly kind: "refused"; readonly message: string };

/** Plain decimal notation: digits with an optional fraction, and an optional sign. Exponents, separators and prefixes such as `0x` are not numbers a user means to type here. */
const DECIMAL = /^[+-]?(?:\d+\.?\d*|\.\d+)$/u;

/**
 * Says what a field takes, as the end of a sentence.
 * @param limits - What it takes.
 * @returns For example "a whole number from 4 to 128".
 */
function describe(limits: EntryLimits): string {
  const kind = limits.whole ? "a whole number" : "a number";

  return Number.isFinite(limits.max)
    ? `${kind} from ${String(limits.min)} to ${String(limits.max)}`
    : `${kind} of at least ${String(limits.min)}`;
}

/**
 * Reads the text typed into a number field, refusing what it cannot take instead of changing it into something else.
 * @param text - What the field holds.
 * @param limits - The numbers the field takes.
 * @param subject - What the field sets, as the start of the message ("The seed").
 * @returns The number the text is, or the message that says what the field takes.
 */
export function readEntry(text: string, limits: EntryLimits, subject: string): Entry {
  const trimmed = text.trim();
  const value = DECIMAL.test(trimmed) ? Number(trimmed) : Number.NaN;
  const within = value >= limits.min && value <= limits.max;
  const shaped = !limits.whole || Number.isInteger(value);

  return within && shaped
    ? { kind: "value", value }
    : { kind: "refused", message: `${subject} must be ${describe(limits)}.` };
}

/** The largest seed, the largest unsigned 32-bit integer. */
export const SEED_MAX = 4_294_967_295;

/** The seeds a seed field takes: whole numbers from 0 to {@link SEED_MAX}. */
export const SEED_LIMITS: EntryLimits = { max: SEED_MAX, min: 0, whole: true };
