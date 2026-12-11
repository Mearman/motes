/**
 * The `Math` members whose results the specification requires to be exact on every engine: rounding, comparison and sign operations, and the correctly rounded square root. Everything else on `Math` may differ in its last bits between engines.
 */
export const EXACT_MATH_MEMBERS: readonly string[] = [
  "abs",
  "ceil",
  "clz32",
  "floor",
  "fround",
  "imul",
  "max",
  "min",
  "round",
  "sign",
  "sqrt",
  "trunc",
];

/**
 * The `Math` constants. Each is a fixed literal, so none varies between engines.
 */
export const MATH_CONSTANTS: readonly string[] = [
  "E",
  "LN10",
  "LN2",
  "LOG10E",
  "LOG2E",
  "PI",
  "SQRT1_2",
  "SQRT2",
];

/**
 * Every `Math` function the core must not call because an engine may approximate it: the whole of `Math` less the exact members and the constants, taken from the running engine's own `Math` so a function added by a newer engine is banned until it is classified here. `Math.random` and the clock are banned for a different reason (they are not functions of the simulation state), and are listed by the lint configuration.
 */
export const APPROXIMATED_MATH_MEMBERS: readonly string[] = Object.getOwnPropertyNames(Math)
  .filter((name) => !EXACT_MATH_MEMBERS.includes(name) && !MATH_CONSTANTS.includes(name))
  .toSorted();
