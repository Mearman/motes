import type { Linter } from "eslint";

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

/**
 * The rules that keep model code deterministic across engines: no clock, no unseeded randomness, and none of the `Math` functions or operators an engine may approximate. They apply to the examples and to the programs the document printers write, so the lint and the printers' test share this one definition.
 */
export const DETERMINISM_RULES: Linter.RulesRecord = {
  "no-restricted-properties": [
    "error",
    { message: "determinism: draw from a seeded Rng.", object: "Math", property: "random" },
    {
      message: "determinism: state never depends on the clock.",
      object: "Date",
      property: "now",
    },
    ...APPROXIMATED_MATH_MEMBERS.map((property) => ({
      message:
        "determinism: engines may approximate this, use the engine's functions from @mearman/motes-wasm.",
      object: "Math",
      property,
    })),
  ],
  "no-restricted-syntax": [
    "error",
    {
      message: "determinism: state never depends on the clock.",
      selector: "NewExpression[callee.name='Date']",
    },
    {
      message:
        "determinism: engines may approximate **, use powInt or pow from @mearman/motes-wasm.",
      selector: "BinaryExpression[operator='**']",
    },
    {
      message:
        "determinism: engines may approximate **=, use powInt or pow from @mearman/motes-wasm.",
      selector: "AssignmentExpression[operator='**=']",
    },
  ],
};
