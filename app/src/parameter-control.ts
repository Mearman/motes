import { decodeUnit, encodeUnit } from "@mearman/motes/search";
import type { ParameterSpec, ParameterValue } from "@mearman/motes/search";

/** The number of steps a slider of a real parameter has between its ends. */
export const SLIDER_STEPS = 1000;
/** The significant digits kept of a real value chosen with a slider, so the link and the readout stay short. */
const SIGNIFICANT_DIGITS = 4;
const NAME = "value";

/**
 * Where a value sits on its slider.
 * @param spec - A real or integer parameter. A real on a log scale is placed by its logarithm.
 * @param value - The value.
 * @returns A number in [0, 1].
 * @throws RangeError when the value is outside the parameter's range.
 */
export function positionOf(spec: ParameterSpec, value: ParameterValue): number {
  return encodeUnit({ [NAME]: spec }, { [NAME]: value })[0] ?? 0;
}

/**
 * The value at a position on a slider.
 * @param spec - A real or integer parameter.
 * @param position - A number in [0, 1].
 * @returns The value: rounded to an integer for an integer parameter, and to a few significant digits within the range for a real.
 * @throws RangeError when the position is outside [0, 1].
 */
export function valueAt(spec: ParameterSpec, position: number): ParameterValue {
  const value = decodeUnit({ [NAME]: spec }, [position])[NAME];
  if (value === undefined) {
    throw new RangeError("no value for the position");
  }
  if (spec.kind !== "real" || typeof value !== "number") {
    return value;
  }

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
