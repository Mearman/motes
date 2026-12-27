import {
  cos as engineCos,
  exactPowerOfTwo,
  exp as engineExp,
  fractalNoise as engineFractalNoise,
  hypot as engineHypot,
  log as engineLog,
  meanNearestNeighbour as engineMeanNearestNeighbour,
  groupSizes as engineGroupSizes,
  pow as enginePow,
  sin as engineSin,
  valueNoise as engineValueNoise,
} from "../functions.ts";
import { cellsWithin as engineCellsWithin } from "../space.ts";
import type { OrbitalSystemSpace, Space, TopopolisSpace } from "../space.ts";
import type { FieldSpec } from "../world.ts";
import { checkedCell, current, kindOf, spendWork } from "./frame.ts";
import { MoteHandle, cellOfHandle, handleOf, isPoint, listOf, moteOf } from "./motes.ts";
import { COORDINATE, ITEM, noSuch } from "./no-such.ts";
import { indicesBelow } from "./work.ts";
import type {
  AgentKind,
  Emission,
  FieldRef,
  Fields,
  Indexed,
  KindRef,
  Mote,
  MoteList,
  MoteReference,
  PatchKind,
} from "./types.ts";

/** The ticks of a model's baseline when it does not say. */
export const DEFAULT_BASELINE_TICKS = 100;

const FIRST = 0;
const NONE = 0;
const ONE = 1;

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
  const element = list.length === 0 ? undefined : list.at(below(list.length));
  if (element === undefined) {
    throw new RangeError("pick needs a non-empty list");
  }

  return element;
}

/**
 * The passes of a loop that repeats until a condition holds. The condition is tested before each pass, so a draw in it happens once per test, and the loop is left as soon as it is true. At most `limit` passes run: a condition still false after them is an error, never a silent exit.
 * @param limit - The most passes, a whole number of at least 1.
 * @param until - The condition that ends the loop.
 * @returns The passes: each is its number, from 0.
 * @throws RangeError for a limit that is not a whole number of at least 1, or when the condition is still false after `limit` passes.
 */
export function* attempts(limit: number, until: () => boolean): Generator<number, void> {
  if (!Number.isInteger(limit) || limit < ONE) {
    throw new RangeError(`attempts takes a whole number of at least 1, not ${String(limit)}`);
  }
  for (let pass = FIRST; !until(); pass += ONE) {
    if (pass >= limit) {
      throw new RangeError(
        `the condition of a repeat until still fails after ${String(limit)} passes`,
      );
    }
    spendWork(ONE);
    yield pass;
  }
}

/**
 * The integers from 0 up to a count, as doubles.
 * @param limit - A non-negative whole number.
 * @returns `[0, 1, ..., limit - 1]`.
 * @throws RangeError for a count that is not a non-negative whole number, or one that takes the tick past its work budget: each integer is a step, spent before the list is made.
 */
export function range(limit: number): number[] {
  if (!Number.isInteger(limit) || limit < NONE) {
    throw new RangeError(`range takes a non-negative whole number, not ${String(limit)}`);
  }
  spendWork(limit);

  return indicesBelow(limit);
}

/**
 * The number of elements of a list of numbers or of motes.
 * @param list - A list.
 * @returns Its length.
 */
export function lengthOf(list: Readonly<Indexed<unknown>>): number {
  return list.length;
}

/**
 * Whether a list is a list of numbers rather than a list of motes.
 * @param list - A list of either.
 * @returns True for a list of numbers.
 */
function isNumbers<F extends Fields>(
  list: readonly number[] | Readonly<MoteList<F>>,
): list is readonly number[] {
  return Array.isArray(list);
}

/**
 * An empty list of the motes of a kind, which `withAppended` adds motes to.
 * @param kind - The kind the list will hold, which gives the list its element type.
 * @returns A list with no motes.
 * @throws RangeError for a kind the model does not declare.
 */
export function emptyMotes<F extends Fields>(kind: AgentKind<F> | PatchKind<F>): MoteList<F> {
  kindOf(current().declaration, kind.name);

  return listOf<F>([]);
}

/**
 * The element of a list of numbers or of motes at an index.
 * @param list - The list.
 * @param index - A whole number from 0 below the length.
 * @returns The element.
 * @throws RangeError for any other index; a negative one does not count from the end, which a list of motes' own `at` does.
 */
export function itemAt(list: readonly number[], index: number): number;
export function itemAt<F extends Fields>(list: Readonly<MoteList<F>>, index: number): Mote<F>;
export function itemAt<F extends Fields>(
  list: readonly number[] | Readonly<MoteList<F>>,
  index: number,
): Mote<F> | number {
  const element = Number.isInteger(index) && index >= NONE ? list.at(index) : undefined;
  if (element === undefined) {
    throw new RangeError(noSuch("itemAt: the list", ITEM, list.length, index));
  }

  return element;
}

/**
 * A list with one element added at the end. Lists are values: the list given is left as it is.
 * @param list - A list of numbers or of motes.
 * @param value - A number for a list of numbers, a mote of the list's kind for a list of motes.
 * @returns A new list.
 * @throws TypeError for a value that is not the kind of element the list holds.
 */
export function withAppended(list: readonly number[], value: number): number[];
export function withAppended<F extends Fields>(
  list: Readonly<MoteList<F>>,
  value: Mote<F>,
): MoteList<F>;
export function withAppended<F extends Fields>(
  list: readonly number[] | Readonly<MoteList<F>>,
  value: Mote<F> | number,
): MoteList<F> | number[] {
  if (isNumbers(list)) {
    if (typeof value !== "number") {
      throw new TypeError("a list of numbers takes a number");
    }
    spendWork(ONE);

    return [...list, value];
  }
  if (typeof value === "number") {
    throw new TypeError("a list of motes takes a mote");
  }
  spendWork(ONE);

  return listOf([...list, value]);
}

/**
 * A list with one element replaced. Lists are values: the list given is left as it is.
 * @param list - A list of numbers or of motes.
 * @param index - A whole number from 0 below the length.
 * @param value - The new element: a number for a list of numbers, a mote of the list's kind for a list of motes.
 * @returns A new list.
 * @throws RangeError for any other index; TypeError for a value that is not the kind of element the list holds.
 */
export function withItemAt(list: readonly number[], index: number, value: number): number[];
export function withItemAt<F extends Fields>(
  list: Readonly<MoteList<F>>,
  index: number,
  value: Mote<F>,
): MoteList<F>;
export function withItemAt<F extends Fields>(
  list: readonly number[] | Readonly<MoteList<F>>,
  index: number,
  value: Mote<F> | number,
): MoteList<F> | number[] {
  if (!Number.isInteger(index) || index < NONE || index >= list.length) {
    throw new RangeError(noSuch("withItemAt: the list", ITEM, list.length, index));
  }
  if (isNumbers(list)) {
    if (typeof value !== "number") {
      throw new TypeError("a list of numbers takes a number");
    }
    spendWork(ONE);

    return list.map((element, at) => (at === index ? value : element));
  }
  if (typeof value === "number") {
    throw new TypeError("a list of motes takes a mote");
  }
  spendWork(ONE);

  return listOf(Array.from(list, (element, at) => (at === index ? value : element)));
}

/**
 * The position of a number in the total order that puts minus zero before plus zero and NaN after every other number.
 * @param a - A number.
 * @param b - A number.
 * @returns A negative number when `a` comes first, a positive one when `b` does and zero when they are the same number.
 */
function totalOrder(a: number, b: number): number {
  if (Number.isNaN(a) || Number.isNaN(b)) {
    return Number(Number.isNaN(a)) - Number(Number.isNaN(b));
  }
  if (a === b) {
    return a === NONE ? Number(!Object.is(a, -NONE)) - Number(!Object.is(b, -NONE)) : NONE;
  }

  return a < b ? -1 : 1;
}

/**
 * A copy of a list of numbers in ascending order: minus zero before plus zero, NaN last, equal numbers in their original order.
 * @param list - The list, left as it is.
 * @returns The sorted copy.
 */
export function ascending(list: readonly number[]): number[] {
  spendWork(list.length);

  return list.toSorted(totalOrder);
}

/**
 * The first elements of a list of numbers or of motes.
 * @param list - The list, left as it is.
 * @param length - A non-negative whole number; a list shorter than it is given whole.
 * @returns A copy of at most that many leading elements.
 * @throws RangeError for a length that is not a non-negative whole number.
 */
export function takeFirst(list: readonly number[], length: number): number[];
export function takeFirst<F extends Fields>(
  list: Readonly<MoteList<F>>,
  length: number,
): MoteList<F>;
export function takeFirst<F extends Fields>(
  list: readonly number[] | Readonly<MoteList<F>>,
  length: number,
): MoteList<F> | number[] {
  if (!Number.isInteger(length) || length < NONE) {
    throw new RangeError(`takeFirst takes a non-negative whole number, not ${String(length)}`);
  }

  spendWork(ONE);

  return isNumbers(list) ? list.slice(NONE, length) : listOf([...list].slice(NONE, length));
}

/**
 * Whether a list holds a value: a number by IEEE equality, so NaN is never found and minus zero equals plus zero, and a mote by identity (the same kind and slot).
 * @param list - A list of numbers or of motes.
 * @param value - A number for a list of numbers, a mote of the list's kind for a list of motes.
 * @returns True when some element is it.
 * @throws TypeError for a value that is not the kind of element the list holds.
 */
export function includesValue(list: readonly number[], value: number): boolean;
export function includesValue<F extends Fields>(
  list: Readonly<MoteList<F>>,
  value: Mote<F>,
): boolean;
export function includesValue<F extends Fields>(
  list: readonly number[] | Readonly<MoteList<F>>,
  value: Mote<F> | number,
): boolean {
  if (isNumbers(list)) {
    if (typeof value !== "number") {
      throw new TypeError("a list of numbers takes a number");
    }
    spendWork(list.length);

    return holds(list, value);
  }
  if (typeof value === "number") {
    throw new TypeError("a list of motes takes a mote");
  }
  spendWork(list.length);

  return Array.from(list).some((mote) => mote.slot === value.slot);
}

/**
 * Whether a list of numbers holds a number, by IEEE equality, without counting any work: for the helpers that count the whole of their own.
 * @param list - The list.
 * @param value - The number.
 * @returns True when some element equals it.
 */
function holds(list: readonly number[], value: number): boolean {
  for (const element of list) {
    if (element === value) {
      return true;
    }
  }

  return false;
}

/**
 * The elements of a list that another list does not hold, in the first list's order.
 * @param list - The list.
 * @param removed - For numbers, the numbers to leave out, by IEEE equality; for motes, the motes to leave out, by identity (the same kind and slot).
 * @returns A new list.
 */
export function without(list: readonly number[], removed: readonly number[]): number[];
export function without<F extends Fields>(
  list: Readonly<MoteList<F>>,
  removed: Readonly<MoteList<F>>,
): MoteList<F>;
export function without<F extends Fields>(
  list: readonly number[] | Readonly<MoteList<F>>,
  removed: readonly number[] | Readonly<MoteList<F>>,
): MoteList<F> | number[] {
  if (isNumbers(list) && isNumbers(removed)) {
    spendWork(list.length + removed.length);

    return list.filter((element) => !holds(removed, element));
  }
  if (!isNumbers(list) && !isNumbers(removed)) {
    spendWork(list.length + removed.length);
    const slots = new Set(Array.from(removed, (mote) => mote.slot));

    return listOf(Array.from(list).filter((mote) => !slots.has(mote.slot)));
  }

  throw new TypeError("without takes two lists of numbers or two lists of motes");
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
  at: readonly number[] | MoteReference,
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
  from: MoteReference,
  to: MoteReference,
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
 * The exclusive or of two whole numbers as unsigned 32-bit integers, which is how the engine combines a seed with a salt.
 * @param a - The first whole number, converted to 32 bits as a seed is.
 * @param b - The second whole number.
 * @returns The exclusive or, an unsigned 32-bit integer.
 * @throws RangeError for a number that is not whole.
 */
export function xor(a: number, b: number): number {
  return (wholeSeed("xor", a) ^ wholeSeed("xor", b)) >>> NONE;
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

/**
 * The exponential of `x`, identical on every platform.
 * @param x - Any value.
 * @returns e to the power `x`.
 */
export function exp(x: number): number {
  return engineExp(x);
}

/**
 * The natural logarithm of `x`, identical on every platform.
 * @param x - Any value.
 * @returns The logarithm: minus infinity for zero and NaN for a negative number, never an exception.
 */
export function log(x: number): number {
  return engineLog(x);
}

/** Positive infinity: negate it for negative infinity. A fold that wants the least or the greatest of some numbers starts from it. */
export const INFINITY = Number.POSITIVE_INFINITY;

/**
 * The seed of the world whose callback is running, as an unsigned 32-bit integer.
 * @returns The seed.
 */
export function seed(): number {
  return current().seed;
}

/**
 * A seed as the engine's unsigned 32-bit integer.
 * @param what - The member that takes it.
 * @param value - The seed.
 * @returns The seed converted to 32 bits as a world's is.
 * @throws RangeError for a seed that is not a whole number.
 */
function wholeSeed(what: string, value: number): number {
  if (!Number.isInteger(value)) {
    throw new RangeError(`${what} takes a whole number as its seed, not ${String(value)}`);
  }

  return value >>> NONE;
}

/**
 * Smoothly interpolated value noise at a point.
 * @param noiseSeed - Selects the noise field: a whole number, converted to 32 bits as a world's seed is.
 * @param point - One coordinate per dimension.
 * @returns The noise, in [0, 1).
 */
export function valueNoise(noiseSeed: number, point: readonly number[]): number {
  return engineValueNoise(wholeSeed("valueNoise", noiseSeed), point);
}

/**
 * Octaves of value noise summed, each at the engine's default lacunarity and gain for that many octaves.
 * @param noiseSeed - Selects the noise field: a whole number, converted to 32 bits as a world's seed is.
 * @param point - One coordinate per dimension.
 * @param octaves - How many layers of noise, a whole number of at least 1.
 * @returns The noise.
 * @throws RangeError for a seed or a number of octaves that is not a whole number, or a number of octaves the engine refuses.
 */
export function fractalNoise(noiseSeed: number, point: readonly number[], octaves: number): number {
  if (!Number.isInteger(octaves)) {
    throw new RangeError(`fractalNoise takes a whole number of octaves, not ${String(octaves)}`);
  }

  return engineFractalNoise(wholeSeed("fractalNoise", noiseSeed), point, { octaves });
}

/**
 * One coordinate of a position.
 * @param point - A position.
 * @param axis - A whole number from 0 below the number of coordinates.
 * @returns The coordinate along that axis.
 * @throws RangeError for any other axis; a negative one does not count from the end.
 */
export function coordinate(point: readonly number[], axis: number): number {
  const found = Number.isInteger(axis) && axis >= NONE ? point[axis] : undefined;
  if (found === undefined) {
    throw new RangeError(noSuch("coordinate: the position", COORDINATE, point.length, axis));
  }

  return found;
}

/**
 * The index of the cell a mote is in, in the space of its own tier: a patch's is its slot, and a free mote's the cell containing its position. Where several bodies of a star system share a place, each body has its own index and a free mote there is in the first of them.
 * @param mote - A mote whose position the running callback may read.
 * @returns The cell's index, which is the slot of the patch there.
 * @throws RangeError for a free mote outside the space, or a patch in a slot the space has no cell for.
 */
export function cellIndex(mote: MoteReference): number {
  // A reference that is not a mote of the world names a place and no kind.
  return mote instanceof MoteHandle ? cellOfHandle(mote) : cellOf(mote.position);
}

/**
 * Declares a generated field of a patch kind: its value in each cell is computed from the cell when something first looks at the cell's chunk, instead of being stored from the start. A write to a generated field is kept as an edit that replaces the generated value for that cell, in snapshots as well. With an exponent the field is conserved, as `conserved` declares one: only `transfer` and a coupling's ledger move it, in multiples of two to that power.
 * @param chunkSize - How many consecutive cells are computed together, a whole number of at least 1.
 * @param generate - The value in a cell: a pure function of the cell (its position), the parameters and the seed. It may not read a field, draw, read the tick or write.
 * @param exponent - Makes the field conserved, its quantum two to this power.
 * @returns The field.
 */
export function generated(
  chunkSize: number,
  generate: (cell: MoteReference) => number,
  exponent?: number,
): FieldSpec {
  return {
    ...(exponent === undefined ? {} : { quantum: exactPowerOfTwo(exponent) }),
    generator: {
      chunkSize,
      generate: (cell) => {
        const { declaration, generating } = current();
        if (generating === undefined) {
          throw new Error("a generated field is computed only by the engine");
        }

        return generate(
          moteOf(handleOf(declaration, generating, cell), kindOf(declaration, generating).fields),
        );
      },
      // The world's seed replaces this when the world is built: the declaration does not know it.
      seed: NONE,
    },
    initial: FIRST,
    type: "f64",
  };
}

/**
 * The cell of the space that contains a point, for a model with no patches kind to name a cell by.
 * @param point - A position of the space, one coordinate per axis.
 * @returns The cell's index.
 * @throws RangeError for a point outside a bounded space or of the wrong dimension.
 */
export function cellOf(point: readonly number[]): number {
  const cell = current().space.cellContaining(point);
  if (cell === undefined) {
    throw new RangeError(`the point (${point.join(", ")}) is outside the space`);
  }

  return cell;
}

/**
 * The point at the centre of a cell.
 * @param cell - A cell index.
 * @returns The position, one coordinate per axis.
 * @throws RangeError for a cell outside the space.
 */
export function centreOf(cell: number): number[] {
  return [...current().space.centreOf(checkedCell(cell))];
}

/**
 * The cells that share an edge with a cell, in ascending order, as the engine lists them.
 * @param cell - A cell index.
 * @returns Their indices.
 * @throws RangeError for a cell outside the space.
 */
export function neighboursOf(cell: number): number[] {
  return Array.from(current().space.neighbours(checkedCell(cell)));
}

/**
 * The cells within some rings of a cell, the cell itself first, by breadth-first search over the space's neighbours.
 * @param cell - A cell index.
 * @param radius - How many steps out, a non-negative whole number.
 * @returns Their indices.
 * @throws RangeError for a cell outside the space or a radius that is not a non-negative whole number.
 */
export function cellsWithin(cell: number, radius: number): number[] {
  if (!Number.isInteger(radius) || radius < NONE) {
    throw new RangeError(
      `cellsWithin takes a non-negative whole number of steps, not ${String(radius)}`,
    );
  }

  return engineCellsWithin(current().space, checkedCell(cell), radius);
}

/**
 * The first two coordinates of a mote's position.
 * @param mote - A mote whose position the running callback may read.
 * @returns The point.
 * @throws RangeError when the space has fewer than two axes.
 */
function pointOfMote(mote: MoteReference): readonly [number, number] {
  const [x, y] = mote.position;
  if (x === undefined || y === undefined) {
    throw new RangeError("a point of a torus has two coordinates, and the space has fewer axes");
  }

  return [x, y];
}

/**
 * The mean over motes of the distance to the nearest other mote, along the shortest way round a square torus, or 0 for fewer than two. The motes are summed in the order of the list.
 * @param motes - A list of motes whose positions the running callback may read, such as `kind.byCell()`.
 * @param size - The side of the torus, in cells.
 * @returns The mean.
 */
export function meanNearestNeighbour(
  motes: Readonly<Iterable<MoteReference>>,
  size: number,
): number {
  return engineMeanNearestNeighbour(Array.from(motes, pointOfMote), size);
}

/**
 * The sizes of the groups of motes linked, directly or through others, by lying within a distance of each other on a square torus.
 * @param motes - A list of motes whose positions the running callback may read.
 * @param size - The side of the torus, in cells.
 * @param link - The greatest distance between two linked motes.
 * @returns The size of each group, largest first.
 */
export function groupSizes(
  motes: Readonly<Iterable<MoteReference>>,
  size: number,
  link: number,
): number[] {
  return engineGroupSizes(Array.from(motes, pointOfMote), size, link);
}

/**
 * Queues a signal, which arrives at its target's cell on a later tick. Only in a rule.
 * @param signal - The channel it travels on, a whole number saying what it means, the cell it leaves and the cell it arrives at, the tick it arrives on and the number it carries.
 */
export function emit(signal: Readonly<Emission>): void {
  current().access.emit({
    channel: signal.channel,
    deliverTick: signal.arrives,
    kind: signal.kind,
    payload: [signal.value, NONE, NONE, NONE],
    source: signal.source,
    target: signal.target,
  });
}

/**
 * The values of the signals on a channel delivered to the visited mote's cell this tick, in the engine's order. Only in a rule.
 * @param channel - The channel.
 * @returns Their values.
 */
export function received(channel: number): number[] {
  const signals = current().access.signals();
  spendWork(signals.length);

  return signals.filter((signal) => signal.channel === channel).map((signal) => signal.payload[0]);
}

/**
 * The cells the links of a channel lead to from the visited mote's cell, in the engine's order. Only in a rule.
 * @param channel - The channel.
 * @returns The cells.
 */
export function linkTargets(channel: number): number[] {
  const found = current().access.links(channel);
  spendWork(found.length);

  return found.map((link) => link.target);
}

/**
 * The delays, in ticks, of the links of a channel from the visited mote's cell, in the order `linkTargets` gives their cells. Only in a rule.
 * @param channel - The channel.
 * @returns The delays.
 */
export function linkDelays(channel: number): number[] {
  const found = current().access.links(channel);
  spendWork(found.length);

  return found.map((link) => link.delay);
}

/**
 * Whether a space is a star system.
 * @param space - A space.
 * @returns True for a star system.
 */
function isOrbital(space: Space): space is OrbitalSystemSpace {
  return "positionAtTick" in space;
}

/**
 * Whether a space is a topopolis.
 * @param space - A space.
 * @returns True for a topopolis.
 */
function isTopopolis(space: Space): space is TopopolisSpace {
  return "decode" in space && "dockSegment" in space;
}

/**
 * The ticks light takes between two cells of the running tier's space: between the middles of two segments of a topopolis, or between two bodies of a star system where they are on the running tick. At least 1 between two cells, 0 from a cell to itself.
 * @param from - A cell.
 * @param to - A cell.
 * @returns The delay in ticks.
 * @throws RangeError in a space that is neither a topopolis nor a star system.
 */
export function lightDelay(from: number, to: number): number {
  const { access, space } = current();
  if (isOrbital(space)) {
    return space.lightDelayTicks(checkedCell(from), checkedCell(to), access.tick());
  }
  if (isTopopolis(space)) {
    return space.lightDelayTicks(checkedCell(from), checkedCell(to));
  }

  throw new RangeError("light delay is of a topopolis or a star system");
}

/**
 * Where a body of the running tier's star system is on the running tick.
 * @param cell - A body.
 * @returns Its position, in astronomical units.
 * @throws RangeError in a space that is not a star system.
 */
export function orbitPosition(cell: number): number[] {
  const { access, space } = current();
  if (!isOrbital(space)) {
    throw new RangeError("a body's orbit is of a star system");
  }

  return [...space.positionAtTick(checkedCell(cell), access.tick())];
}

/**
 * The cells of a kind's tier that are woken for the next tick, in ascending order: those an `active` rule visits besides their halo. Only in metrics.
 * @param kind - A kind of the tier.
 * @returns The cells.
 */
export function woken(kind: KindRef): number[] {
  const cells = current().access.woken(kind.name);
  spendWork(cells.length);

  return [...cells];
}

/**
 * Adds a focus region to the setup's tier: its cells within `radius` steps of `centre` stay woken. Only in the setup.
 * @param id - The region's number, unique in the tier.
 * @param centre - Its centre cell.
 * @param radius - Its radius in steps, a non-negative whole number.
 */
export function focus(id: number, centre: number, radius: number): void {
  current().access.focus(id, centre, radius);
}

/**
 * Records the tick a coupling last synchronised a cell of a kind's tier at. Only in a coupling.
 * @param kind - A kind of the tier.
 * @param cell - The cell, or any number the coupling keys its record by.
 * @param at - The tick.
 */
export function watermark(kind: KindRef, cell: number, at: number): void {
  current().access.watermark(kind.name, cell, at);
}
