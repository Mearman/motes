import { exp, log } from "@mearman/motes-wasm";
import type { ParameterSpec, ParameterValue } from "@mearman/motes-wasm";

/** The number of steps a slider of a real parameter has between its ends. */
export const SLIDER_STEPS = 1000;
/** The significant digits kept of a real value chosen with a slider, so the link and the readout stay short. */
const SIGNIFICANT_DIGITS = 4;
/** Where a parameter with a single value, or a choice's slice, sits on its slider. */
const MIDDLE = 0.5;

/**
 * Where a value sits on its slider: linear in the value, or in its logarithm for a real on a log scale; a choice sits in the middle of its equal share of the slider.
 * @param spec - The parameter.
 * @param value - The value.
 * @returns A number in [0, 1].
 * @throws RangeError when the value is outside the parameter's range or not one of its choices.
 */
export function positionOf(spec: ParameterSpec, value: ParameterValue): number {
  if (spec.kind === "choice") {
    const index = spec.choices.indexOf(value);
    if (index < 0) {
      throw new RangeError(`${String(value)} is not a choice`);
    }

    return (index + MIDDLE) / spec.choices.length;
  }
  if (typeof value !== "number" || !(value >= spec.min && value <= spec.max)) {
    throw new RangeError(`${String(value)} is outside [${String(spec.min)}, ${String(spec.max)}]`);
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
 * The value at a position on a slider, the inverse of {@link positionOf}. The engine's own `exp` and `log` place a logarithmic value, so a position gives the same value, and so the same link, in every browser.
 * @param spec - The parameter.
 * @param position - A number in [0, 1].
 * @returns The value: rounded to an integer for an integer parameter, and to a few significant digits within the range for a real.
 * @throws RangeError when the position is outside [0, 1].
 */
export function valueAt(spec: ParameterSpec, position: number): ParameterValue {
  if (!(position >= 0 && position <= 1)) {
    throw new RangeError(`a slider position must be in [0, 1], received ${String(position)}`);
  }
  if (spec.kind === "choice") {
    const choice =
      spec.choices[Math.min(Math.floor(position * spec.choices.length), spec.choices.length - 1)];
    if (choice === undefined) {
      throw new RangeError("a choice parameter has no choices");
    }

    return choice;
  }
  if (spec.kind === "integer") {
    return Math.min(
      spec.max,
      Math.max(spec.min, Math.round(spec.min + position * (spec.max - spec.min))),
    );
  }
  const value =
    spec.scale === "log"
      ? exp(log(spec.min) + position * (log(spec.max) - log(spec.min)))
      : spec.min + position * (spec.max - spec.min);

  return Math.min(spec.max, Math.max(spec.min, Number(value.toPrecision(SIGNIFICANT_DIGITS))));
}

/**
 * A value as the interface prints it.
 * @param spec - The parameter.
 * @param value - The value.
 * @returns The text, with the unit when the parameter has one.
 */
export function formatValue(spec: ParameterSpec, value: ParameterValue): string {
  if (spec.kind === "choice") {
    return String(value);
  }

  return spec.unit === undefined ? String(value) : `${String(value)} ${spec.unit}`;
}
