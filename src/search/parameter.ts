import { exp, log } from "../core/math.ts";
import { at } from "./internal.ts";

/** A real parameter on [min, max]; with `scale: "log"` it is uniform in the logarithm, so `min` must be positive. */
export interface RealParameter {
  readonly kind: "real";
  readonly min: number;
  readonly max: number;
  readonly scale?: "linear" | "log";
  readonly unit?: string;
}

/** An integer parameter on [min, max], both ends included. */
export interface IntegerParameter {
  readonly kind: "integer";
  readonly min: number;
  readonly max: number;
  readonly unit?: string;
}

/** A parameter that takes one of a fixed list of distinct values. */
export interface ChoiceParameter {
  readonly kind: "choice";
  readonly choices: readonly (string | number)[];
}

export type ParameterSpec = RealParameter | IntegerParameter | ChoiceParameter;

/** The value a parameter takes in a candidate. */
export type ParameterValue = number | string;

/** The parameters of a search, by name. Names keep their declaration order, so none may look like an array index (an integer key is reordered by every engine). */
export type ParameterSpace = Readonly<Record<string, ParameterSpec>>;

/** One point of the search space, with an id that is unique and increasing within a search. */
export interface Candidate {
  readonly id: number;
  readonly values: Readonly<Record<string, ParameterValue>>;
}

const ARRAY_INDEX = /^(?:0|[1-9]\d*)$/u;
const MIDDLE = 0.5;

/**
 * The parameter names in declaration order.
 * @param space - A parameter space.
 * @returns The names.
 */
export function parameterNames(space: ParameterSpace): string[] {
  return Object.keys(space);
}

function validateSpec(name: string, spec: ParameterSpec): void {
  if (spec.kind === "choice") {
    if (spec.choices.length === 0) {
      throw new RangeError(`parameter ${name} has no choices`);
    }
    if (new Set(spec.choices).size !== spec.choices.length) {
      throw new RangeError(`parameter ${name} has repeated choices`);
    }

    return;
  }
  if (!Number.isFinite(spec.min) || !Number.isFinite(spec.max) || spec.min > spec.max) {
    throw new RangeError(`parameter ${name} needs finite bounds with min <= max`);
  }
  if (spec.kind === "integer") {
    if (!Number.isInteger(spec.min) || !Number.isInteger(spec.max)) {
      throw new RangeError(`parameter ${name} needs integer bounds`);
    }

    return;
  }
  if (spec.scale === "log" && spec.min <= 0) {
    throw new RangeError(`parameter ${name} is on a log scale, so min must be positive`);
  }
}

/**
 * Checks a parameter space.
 * @param space - A parameter space.
 * @throws RangeError when the space is empty, a name looks like an array index, or a parameter has invalid bounds or choices.
 */
export function validateSpace(space: ParameterSpace): void {
  const entries = Object.entries(space);
  if (entries.length === 0) {
    throw new RangeError("a parameter space needs at least one parameter");
  }
  for (const [name, spec] of entries) {
    if (ARRAY_INDEX.test(name)) {
      throw new RangeError(
        `parameter name ${name} looks like an array index, which engines reorder`,
      );
    }
    validateSpec(name, spec);
  }
}

function checkUnit(name: string, unit: number): void {
  if (!Number.isFinite(unit) || unit < 0 || unit > 1) {
    throw new RangeError(`unit coordinate of ${name} must be in [0, 1], received ${String(unit)}`);
  }
}

function decodeOne(name: string, spec: ParameterSpec, unit: number): ParameterValue {
  checkUnit(name, unit);
  if (spec.kind === "choice") {
    const index = Math.min(Math.floor(unit * spec.choices.length), spec.choices.length - 1);

    return at(spec.choices, index);
  }
  if (spec.kind === "integer") {
    return Math.min(
      spec.max,
      Math.max(spec.min, Math.round(spec.min + unit * (spec.max - spec.min))),
    );
  }
  const value =
    spec.scale === "log"
      ? exp(log(spec.min) + unit * (log(spec.max) - log(spec.min)))
      : spec.min + unit * (spec.max - spec.min);

  return Math.min(spec.max, Math.max(spec.min, value));
}

/**
 * Maps a point of the unit cube to parameter values: a real is linear or logarithmic in the coordinate, an integer is rounded, and a choice owns an equal slice of [0, 1).
 * @param space - A valid parameter space.
 * @param unitPoint - One coordinate in [0, 1] per parameter, in declaration order.
 * @returns The values, keyed in declaration order.
 * @throws RangeError when the point has the wrong length or a coordinate outside [0, 1].
 */
export function decodeUnit(
  space: ParameterSpace,
  unitPoint: readonly number[],
): Record<string, ParameterValue> {
  const names = parameterNames(space);
  if (unitPoint.length !== names.length) {
    throw new RangeError(
      `expected ${String(names.length)} coordinates, received ${String(unitPoint.length)}`,
    );
  }
  const values: Record<string, ParameterValue> = {};
  for (const [index, name] of names.entries()) {
    values[name] = decodeOne(name, at(Object.values(space), index), at(unitPoint, index));
  }

  return values;
}

function encodeOne(name: string, spec: ParameterSpec, value: ParameterValue | undefined): number {
  if (value === undefined) {
    throw new RangeError(`no value for parameter ${name}`);
  }
  if (spec.kind === "choice") {
    const index = spec.choices.indexOf(value);
    if (index < 0) {
      throw new RangeError(`${String(value)} is not a choice of ${name}`);
    }

    return (index + MIDDLE) / spec.choices.length;
  }
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < spec.min ||
    value > spec.max
  ) {
    throw new RangeError(`${String(value)} is outside the range of ${name}`);
  }
  if (spec.kind === "integer" && !Number.isInteger(value)) {
    throw new RangeError(`${String(value)} is not an integer, as ${name} requires`);
  }
  if (spec.min === spec.max) {
    return MIDDLE;
  }
  if (spec.kind === "real" && spec.scale === "log") {
    return (log(value) - log(spec.min)) / (log(spec.max) - log(spec.min));
  }

  return (value - spec.min) / (spec.max - spec.min);
}

/**
 * The inverse of {@link decodeUnit}: a choice maps to the middle of its slice, and a parameter with a single value to 0.5.
 * @param space - A valid parameter space.
 * @param values - One value per parameter.
 * @returns The unit-cube coordinates, in declaration order.
 * @throws RangeError when a value is missing, outside its parameter's range or not one of its choices.
 */
export function encodeUnit(
  space: ParameterSpace,
  values: Readonly<Record<string, ParameterValue>>,
): number[] {
  return Object.entries(space).map(([name, spec]) => encodeOne(name, spec, values[name]));
}
