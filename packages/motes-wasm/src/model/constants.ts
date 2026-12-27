import type { ParameterValue, Values } from "../models.ts";
import { currentValues, withValues } from "./frame.ts";
import type { Constant, SpaceSize } from "./types.ts";

/** A constant of a model: its value is worked out from the values of the world whose callback is running, or that is being built. */
export class DeclaredConstant implements Constant {
  readonly name: string;

  readonly #given: SpaceSize;

  constructor(name: string, given: SpaceSize) {
    this.name = name;
    this.#given = given;
  }

  get value(): number {
    const values = currentValues();
    const value = withValues(values, () => numberOf(this.#given, values));
    if (typeof value !== "number") {
      throw new RangeError(`the constant ${this.name} is not a number`);
    }

    return value;
  }
}

/**
 * The number something given in place of one is, for some values.
 * @param given - A number, a parameter, a constant or a function of them.
 * @param values - The values of the world, which must be the current ones.
 * @returns The number, or the value a parameter has, which is not yet checked to be one.
 */
export function numberOf(given: SpaceSize, values: Values): ParameterValue | undefined {
  if (typeof given === "number") {
    return given;
  }
  if (typeof given === "function") {
    return given();
  }

  return given instanceof DeclaredConstant ? given.value : values[given.name];
}
