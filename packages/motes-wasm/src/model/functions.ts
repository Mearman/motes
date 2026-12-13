import {
  cos as engineCos,
  exactPowerOfTwo,
  hypot as engineHypot,
  pow as enginePow,
  sin as engineSin,
} from "../functions.ts";
import type { FieldSpec } from "../world.ts";
import { current } from "./frame.ts";
import { isPoint } from "./motes.ts";
import type { AgentKind, FieldRef, Fields, Indexed, KindRef, MoteMembers } from "./types.ts";

/** The ticks of a model's baseline when it does not say. */
export const DEFAULT_BASELINE_TICKS = 100;

const FIRST = 0;
const NONE = 0;

/**
 * Declares an unsigned byte field.
 * @param initial - The value a new mote starts with.
 * @returns The field.
 */
export function u8(initial = FIRST): FieldSpec {
  return { initial, type: "u8" };
}

/**
 * Declares a 32-bit signed integer field.
 * @param initial - The value a new mote starts with.
 * @returns The field.
 */
export function i32(initial = FIRST): FieldSpec {
  return { initial, type: "i32" };
}

/**
 * Declares a 64-bit float field.
 * @param initial - The value a new mote starts with.
 * @returns The field.
 */
export function f64(initial = FIRST): FieldSpec {
  return { initial, type: "f64" };
}

/**
 * Declares a conserved field: only `transfer` moves amounts of it, each a multiple of a power of two.
 * @param initial - The value a new mote starts with.
 * @param exponent - The quantum is two to this power.
 * @returns The field.
 */
export function conserved(initial: number, exponent: number): FieldSpec {
  return { initial, quantum: exactPowerOfTwo(exponent), type: "f64" };
}

/**
 * A float in [0, 1) from the engine's stream: the world's in a rule, the setup's in the setup.
 * @returns The draw.
 */
export function random(): number {
  return current().access.rng().nextFloat();
}

/**
 * Whether a draw is below a probability.
 * @param probability - The chance, from 0 to 1.
 * @returns `random() < probability`.
 */
export function chance(probability: number): boolean {
  return random() < probability;
}

/**
 * An unbiased integer in [0, bound).
 * @param bound - A whole number from 1 to 2^32.
 * @returns The draw.
 * @throws RangeError for any other bound.
 */
export function below(bound: number): number {
  return current().access.rng().nextInt(bound);
}

/**
 * One element chosen at random: one draw of `below(length)`.
 * @param list - A non-empty list.
 * @returns The element.
 * @throws RangeError for an empty list.
 */
export function pick<T>(list: Readonly<Indexed<T>>): T {
  const element = list.at(below(list.length));
  if (element === undefined) {
    throw new RangeError("pick needs a non-empty list");
  }

  return element;
}

/**
 * The integers from 0 up to a count, as doubles.
 * @param limit - A non-negative whole number.
 * @returns `[0, 1, ..., limit - 1]`.
 * @throws RangeError for a count that is not a non-negative whole number.
 */
export function range(limit: number): number[] {
  if (!Number.isInteger(limit) || limit < NONE) {
    throw new RangeError(`range takes a non-negative whole number, not ${String(limit)}`);
  }

  return Array.from({ length: limit }, (_, index) => index);
}

/**
 * The tick being computed.
 * @returns The tick.
 */
export function tick(): number {
  return current().access.tick();
}

/**
 * The number of living motes of a kind. Not in a rule.
 * @param kind - The kind.
 * @returns The count.
 */
export function count(kind: KindRef): number {
  return current().access.count(kind.name);
}

/**
 * The sum of a field over the living motes of a kind, in slot order. Not in a rule.
 * @param field - The field.
 * @returns The sum.
 */
export function total(field: Readonly<FieldRef>): number {
  return current().access.total(field.kind, field.field);
}

/**
 * Creates a free mote; in a synchronous rule it appears when the pass ends.
 * @param kind - A free kind.
 * @param fields - The fields that differ from the kind's initial values.
 * @param at - One coordinate per dimension, or a patch for its centre.
 */
export function spawn<F extends Fields>(
  kind: AgentKind<F>,
  fields: Readonly<Partial<Record<keyof F & string, number>>>,
  at: readonly number[] | MoteMembers,
): void {
  const { access, space } = current();
  const point = isPoint(at) ? at : space.centreOf(at.slot);
  const given = Object.entries(fields).filter(
    (entry): entry is [string, number] => typeof entry[1] === "number",
  );
  access.spawn(kind.name, { fields: Object.fromEntries(given), position: point });
}

/**
 * A point.
 * @param coordinates - One coordinate per dimension.
 * @returns The point.
 */
export function position(...coordinates: readonly number[]): number[] {
  return [...coordinates];
}

/**
 * Asks to move some of a conserved field between two motes of the visited kind; requests settle together when the pass ends.
 * @param field - A conserved field of the visited kind.
 * @param from - The mote the amount leaves.
 * @param to - The mote it arrives at.
 * @param amount - How much is wanted, rounded down to the quantum and scaled down if the source cannot afford it.
 */
export function transfer(
  field: Readonly<FieldRef>,
  from: MoteMembers,
  to: MoteMembers,
  amount: number,
): void {
  current().access.transfer(field, from.slot, to.slot, amount);
}

/**
 * The greatest whole number not above a number.
 * @param x - The number.
 * @returns The floor.
 */
export function floor(x: number): number {
  return Math.floor(x);
}

/**
 * The least whole number not below a number.
 * @param x - The number.
 * @returns The ceiling.
 */
export function ceil(x: number): number {
  return Math.ceil(x);
}

/**
 * The nearest whole number, halves rounding towards positive infinity, as the engine's `js::round`: `Math.round`, so -0.25 gives -0 and 0.49999999999999994 gives 0.
 * @param x - The number.
 * @returns The rounded number.
 */
export function nearest(x: number): number {
  return Math.round(x);
}

/**
 * The magnitude of a number.
 * @param x - The number.
 * @returns The magnitude.
 */
export function abs(x: number): number {
  return Math.abs(x);
}

/**
 * The lesser of two numbers.
 * @param a - A number.
 * @param b - A number.
 * @returns The lesser; NaN if either is NaN.
 */
export function min(a: number, b: number): number {
  return Math.min(a, b);
}

/**
 * The greater of two numbers.
 * @param a - A number.
 * @param b - A number.
 * @returns The greater; NaN if either is NaN.
 */
export function max(a: number, b: number): number {
  return Math.max(a, b);
}

/**
 * The quotient of two numbers as IEEE division: an infinity or NaN for a zero divisor.
 * @param a - The dividend.
 * @param b - The divisor.
 * @returns `a / b`.
 */
export function divide(a: number, b: number): number {
  return a / b;
}

/**
 * The square root, correctly rounded.
 * @param x - The number.
 * @returns The root.
 */
export function sqrt(x: number): number {
  return Math.sqrt(x);
}

/**
 * The remainder of a division with the sign of the dividend, as C's `fmod`.
 * @param a - The dividend.
 * @param b - The divisor.
 * @returns The remainder.
 */
export function fmod(a: number, b: number): number {
  return a % b;
}

/**
 * The length of the vector `(x, y)`, identical on every platform.
 * @param x - The first coordinate.
 * @param y - The second coordinate.
 * @returns The length.
 */
export function hypot(x: number, y: number): number {
  return engineHypot(x, y);
}

/**
 * The sine of `x`, identical on every platform.
 * @param x - An angle in radians, at most `MAX_TRIG_ARGUMENT` in magnitude.
 * @returns The sine.
 */
export function sin(x: number): number {
  return engineSin(x);
}

/**
 * The cosine of `x`, identical on every platform.
 * @param x - An angle in radians, at most `MAX_TRIG_ARGUMENT` in magnitude.
 * @returns The cosine.
 */
export function cos(x: number): number {
  return engineCos(x);
}

/**
 * `base` raised to `exponent`, identical on every platform.
 * @param base - The base.
 * @param exponent - The exponent.
 * @returns The power.
 */
export function pow(base: number, exponent: number): number {
  return enginePow(base, exponent);
}
