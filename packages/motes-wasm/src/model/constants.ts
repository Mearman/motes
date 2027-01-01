import type { ParameterValue, Values } from "../models.ts";
import { asCallback } from "./callbacks.ts";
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
    return asCallback({ name: this.name, role: "constant" }, () => {
      const values = currentValues();
      const value = withValues(values, () => numberOf(this.#given, values));
      if (typeof value !== "number") {
        throw new RangeError(`the constant ${this.name} is not a number`);
      }

      return value;
    });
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

/** What JavaScript writes for an object in a text, which is what adding to a parameter or a constant itself leaves in one. */
const OBJECT_TEXT = "[object Object]";

/**
 * How a value that is no number is said in an error. Arithmetic on a parameter or a constant itself, in place of its value, makes a text holding the words JavaScript gives an object, or NaN, neither of which the user wrote, so each is said as what made it.
 * @param given - The value.
 * @returns The words. They advise nothing: the refusal itself gives the one form that is accepted.
 */
function shownValue(given: unknown): string {
  if (typeof given === "number" && Number.isNaN(given)) {
    return "NaN, as arithmetic other than adding makes of a parameter or a constant itself";
  }
  if (typeof given !== "string") {
    return String(given);
  }

  return given.includes(OBJECT_TEXT)
    ? "the text made by adding to a parameter or a constant itself"
    : JSON.stringify(given);
}

/**
 * Checks something given where a declaration takes a number, before a world is built: untyped code can hand it anything, as adding two to a parameter gives a text, and the model's build is far from the line at fault.
 * @param what - What it is given to, for an error.
 * @param given - What was given.
 * @throws RangeError when it is not a number, a parameter, a constant or a function.
 */
export function checkGiven(what: string, given: unknown): void {
  const isNumber = typeof given === "number" && !Number.isNaN(given);
  const isNamed =
    typeof given === "object" && given !== null && "name" in given && "value" in given;
  if (!isNumber && !isNamed && typeof given !== "function") {
    const shown = shownValue(given);
    throw new RangeError(
      `${what} is a number, a parameter, a constant or a function of no arguments that works one out, as in () => size.value + 2, not ${shown}`,
    );
  }
}
