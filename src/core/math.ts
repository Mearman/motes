/**
 * Deterministic elementary functions.
 *
 * ECMAScript lets every engine approximate `Math.sin`, `Math.exp`, `Math.pow`, the `**` operator and the rest in its own way, so the same call can give different last bits on different browsers and machines. A shared simulation link must reproduce the same world everywhere, so the core uses only these functions. Each is built from addition, subtraction, multiplication, division and square root, which the specification requires to be correctly rounded, plus exact operations (`Math.round`, `Math.trunc`, bit access through a `DataView`), so the result is identical on every conforming engine.
 *
 * Accuracy is within a few units in the last place of the true value, and is checked against the engine's own functions in the tests.
 */

const BIAS = 1023;
const EXPONENT_MASK = 0x7ff;
const EXPONENT_SHIFT = 20;
const FRACTION_HIGH_MASK = 0x000fffff;
const MAX_NORMAL_EXPONENT = 1023;
const MIN_NORMAL_EXPONENT = -1022;
const MIN_SUBNORMAL_EXPONENT = -1074;
const SUBNORMAL_RESCALE_BITS = 54;
const QUADRANTS = 4;
const HALVES = 2;
const WORD_BITS = 32;

const bitView = new DataView(new ArrayBuffer(Float64Array.BYTES_PER_ELEMENT));

/**
 * Two raised to an integer exponent, exact in the range [-1074, 1023].
 * @param exponent - An integer.
 * @returns The power of two, or zero or infinity beyond the range.
 */
export function exactPowerOfTwo(exponent: number): number {
  if (exponent > MAX_NORMAL_EXPONENT) {
    return Number.POSITIVE_INFINITY;
  }
  if (exponent < MIN_SUBNORMAL_EXPONENT) {
    return 0;
  }
  if (exponent < MIN_NORMAL_EXPONENT) {
    // A subnormal power of two has a single set fraction bit.
    const fractionBit = exponent - MIN_SUBNORMAL_EXPONENT;
    const lowWord = fractionBit < WORD_BITS ? 1 << fractionBit : 0;
    const highWord = fractionBit < WORD_BITS ? 0 : 1 << (fractionBit - WORD_BITS);
    bitView.setUint32(0, highWord);
    bitView.setUint32(Uint32Array.BYTES_PER_ELEMENT, lowWord);

    return bitView.getFloat64(0);
  }
  bitView.setUint32(0, (exponent + BIAS) << EXPONENT_SHIFT);
  bitView.setUint32(Uint32Array.BYTES_PER_ELEMENT, 0);

  return bitView.getFloat64(0);
}

/**
 * `base` raised to an integer power by repeated squaring, using only multiplication and division, so every intermediate is correctly rounded.
 * @param base - Any number.
 * @param exponent - An integer.
 * @returns `base` to the power `exponent`.
 */
export function powInt(base: number, exponent: number): number {
  let remaining = Math.abs(exponent);
  let square = base;
  let result = 1;
  while (remaining > 0) {
    if (remaining % HALVES === 1) {
      result *= square;
    }
    square *= square;
    remaining = Math.floor(remaining / HALVES);
  }

  return exponent < 0 ? 1 / result : result;
}

const FACTORIAL_COUNT = 30;

/** 1/n! for n from 0, each by one division of a running product, so the table is the same on every engine. */
const RECIPROCAL_FACTORIALS: readonly number[] = (() => {
  const table = [1];
  let factorial = 1;
  for (let n = 1; n < FACTORIAL_COUNT; n++) {
    factorial *= n;
    table.push(1 / factorial);
  }

  return table;
})();

/**
 * Evaluates the polynomial with the given coefficients (constant term first) at `x` by Horner's rule.
 */
function horner(coefficients: readonly number[], x: number): number {
  let value = 0;
  for (const coefficient of coefficients.toReversed()) {
    value = value * x + coefficient;
  }

  return value;
}

// Cody-Waite splits: the leading parts have trailing zero bits, so a product with a small integer is exact.
const LN2 = 0.6931471805599453;
const LN2_HIGH = 0.69314718036912381649;
const LN2_LOW = 1.90821492927058770002e-10;
const PI = Math.PI;
const PI_LOW = 1.2246467991473532e-16;
const HALF_PI = PI / HALVES;
const HALF_PI_LOW = PI_LOW / HALVES;
const QUARTER_PI = PI / QUADRANTS;
const QUARTER_PI_LOW = PI_LOW / QUADRANTS;
const TWO_OVER_PI = 0.6366197723675814;
const PIO2_1 = 1.57079632673412561417;
const PIO2_2 = 6.0771005063039659766e-11;
const PIO2_3 = 2.0222662487111664558e-21;
const PIO2_3_TAIL = 8.47842766036889956997e-32;

/** The largest argument of `sin`, `cos` and `tan`: beyond it the multiple of pi/2 no longer fits the exact reduction. */
export const MAX_TRIG_ARGUMENT = 1_000_000;

const EXP_OVERFLOW = 709.782712893384;
const EXP_UNDERFLOW = -745.1332191019411;
const EXP_TERMS = 17;

/**
 * The exponential function.
 * @param x - Any number.
 * @returns e to the power `x`, within a few ulp.
 */
export function exp(x: number): number {
  if (Number.isNaN(x)) {
    return Number.NaN;
  }
  if (x > EXP_OVERFLOW) {
    return Number.POSITIVE_INFINITY;
  }
  if (x < EXP_UNDERFLOW) {
    return 0;
  }
  const k = Math.round(x / LN2);
  const r = x - k * LN2_HIGH - k * LN2_LOW;
  const half = Math.trunc(k / HALVES);
  const series = horner(RECIPROCAL_FACTORIALS.slice(0, EXP_TERMS), r);

  return series * exactPowerOfTwo(half) * exactPowerOfTwo(k - half);
}

const LOG_TERMS = 14;
const ODD_RECIPROCALS: readonly number[] = Array.from(
  { length: LOG_TERMS },
  (_, index) => 1 / (HALVES * index + 1),
);

/**
 * The natural logarithm.
 * @param x - Any number.
 * @returns The logarithm within a few ulp; NaN for negative or NaN input, -Infinity for zero.
 */
export function log(x: number): number {
  if (Number.isNaN(x) || x < 0) {
    return Number.NaN;
  }
  if (x === 0) {
    return Number.NEGATIVE_INFINITY;
  }
  if (x === Number.POSITIVE_INFINITY) {
    return x;
  }
  let value = x;
  let exponent = 0;
  if (value < exactPowerOfTwo(MIN_NORMAL_EXPONENT)) {
    value *= exactPowerOfTwo(SUBNORMAL_RESCALE_BITS);
    exponent -= SUBNORMAL_RESCALE_BITS;
  }
  bitView.setFloat64(0, value);
  const high = bitView.getUint32(0);
  exponent += ((high >>> EXPONENT_SHIFT) & EXPONENT_MASK) - BIAS;
  bitView.setUint32(0, (high & FRACTION_HIGH_MASK) | (BIAS << EXPONENT_SHIFT));
  let mantissa = bitView.getFloat64(0);
  if (mantissa > Math.SQRT2) {
    mantissa /= HALVES;
    exponent += 1;
  }
  const s = (mantissa - 1) / (mantissa + 1);
  const series = HALVES * s * horner(ODD_RECIPROCALS, s * s);

  return exponent * LN2_HIGH + (exponent * LN2_LOW + series);
}

const TRIG_TERMS = 13;
const SIN_COEFFICIENTS: readonly number[] = Array.from({ length: TRIG_TERMS }, (_, index) => {
  const sign = index % HALVES === 0 ? 1 : -1;

  return sign * (RECIPROCAL_FACTORIALS[HALVES * index + 1] ?? 0);
});
const COS_COEFFICIENTS: readonly number[] = Array.from({ length: TRIG_TERMS }, (_, index) => {
  const sign = index % HALVES === 0 ? 1 : -1;

  return sign * (RECIPROCAL_FACTORIALS[HALVES * index] ?? 0);
});

/** The quadrant (0 to 3) and remainder in [-pi/4, pi/4] of an argument measured in quarter turns of pi/2. */
function reduceQuarterTurns(x: number): { readonly quadrant: number; readonly remainder: number } {
  if (!Number.isFinite(x) || Math.abs(x) > MAX_TRIG_ARGUMENT) {
    throw new RangeError(
      `the argument must be finite with magnitude at most ${String(MAX_TRIG_ARGUMENT)}`,
    );
  }
  const n = Math.round(x * TWO_OVER_PI);
  const remainder = x - n * PIO2_1 - n * PIO2_2 - n * PIO2_3 - n * PIO2_3_TAIL;

  return { quadrant: ((n % QUADRANTS) + QUADRANTS) % QUADRANTS, remainder };
}

function sinKernel(r: number): number {
  return r * horner(SIN_COEFFICIENTS, r * r);
}

function cosKernel(r: number): number {
  return horner(COS_COEFFICIENTS, r * r);
}

/**
 * The sine of an angle in radians.
 * @param x - A finite angle with magnitude at most {@link MAX_TRIG_ARGUMENT}.
 * @returns The sine, within a few ulp.
 * @throws RangeError when `x` is not finite or is too large to reduce exactly.
 */
export function sin(x: number): number {
  const { quadrant, remainder } = reduceQuarterTurns(x);
  switch (quadrant) {
    case 0:
      return sinKernel(remainder);
    case 1:
      return cosKernel(remainder);
    case 2:
      return -sinKernel(remainder);
    default:
      return -cosKernel(remainder);
  }
}

/**
 * The cosine of an angle in radians.
 * @param x - A finite angle with magnitude at most {@link MAX_TRIG_ARGUMENT}.
 * @returns The cosine, within a few ulp.
 * @throws RangeError when `x` is not finite or is too large to reduce exactly.
 */
export function cos(x: number): number {
  const { quadrant, remainder } = reduceQuarterTurns(x);
  switch (quadrant) {
    case 0:
      return cosKernel(remainder);
    case 1:
      return -sinKernel(remainder);
    case 2:
      return -cosKernel(remainder);
    default:
      return sinKernel(remainder);
  }
}

/**
 * The tangent of an angle in radians.
 * @param x - A finite angle with magnitude at most {@link MAX_TRIG_ARGUMENT}.
 * @returns The tangent.
 * @throws RangeError when `x` is not finite or is too large to reduce exactly.
 */
export function tan(x: number): number {
  return sin(x) / cos(x);
}

const ATAN_TERMS = 26;
const ATAN_COEFFICIENTS: readonly number[] = Array.from({ length: ATAN_TERMS }, (_, index) => {
  const sign = index % HALVES === 0 ? 1 : -1;

  return sign / (HALVES * index + 1);
});
const TAN_EIGHTH_PI = 0.41421356237309503;

/** The arctangent of a value in [0, infinity]. */
function atanNonNegative(t: number): number {
  if (t === Number.POSITIVE_INFINITY) {
    return HALF_PI;
  }
  if (t > 1) {
    return HALF_PI - (atanNonNegative(1 / t) - HALF_PI_LOW);
  }
  if (t > TAN_EIGHTH_PI) {
    const u = (t - 1) / (t + 1);

    return QUARTER_PI + (u * horner(ATAN_COEFFICIENTS, u * u) + QUARTER_PI_LOW);
  }

  return t * horner(ATAN_COEFFICIENTS, t * t);
}

/**
 * The arctangent.
 * @param x - Any number.
 * @returns The angle in (-pi/2, pi/2), within a few ulp.
 */
export function atan(x: number): number {
  if (Number.isNaN(x)) {
    return Number.NaN;
  }

  return x < 0 || Object.is(x, -0) ? -atanNonNegative(-x) : atanNonNegative(x);
}

/**
 * The angle of the point (x, y) from the positive x axis, with the signed-zero and infinity cases of `Math.atan2`.
 * @param y - The y coordinate.
 * @param x - The x coordinate.
 * @returns The angle in [-pi, pi].
 */
export function atan2(y: number, x: number): number {
  if (Number.isNaN(x) || Number.isNaN(y)) {
    return Number.NaN;
  }
  const negativeY = y < 0 || Object.is(y, -0);
  const negativeX = x < 0 || Object.is(x, -0);
  const signed = (magnitude: number): number => (negativeY ? -magnitude : magnitude);
  if (y === 0) {
    return negativeX ? signed(PI) : signed(0);
  }
  if (x === 0) {
    return signed(HALF_PI);
  }
  if (!Number.isFinite(y)) {
    if (!Number.isFinite(x)) {
      return signed(negativeX ? PI - QUARTER_PI : QUARTER_PI);
    }

    return signed(HALF_PI);
  }
  if (!Number.isFinite(x)) {
    return negativeX ? signed(PI) : signed(0);
  }
  const angle = atanNonNegative(Math.abs(y) / Math.abs(x));

  return signed(negativeX ? PI - (angle - PI_LOW) : angle);
}

/**
 * The arcsine.
 * @param x - A number in [-1, 1].
 * @returns The angle in [-pi/2, pi/2], or NaN outside the domain.
 */
export function asin(x: number): number {
  if (Number.isNaN(x) || Math.abs(x) > 1) {
    return Number.NaN;
  }

  return atan2(x, Math.sqrt((1 - x) * (1 + x)));
}

/**
 * The arccosine.
 * @param x - A number in [-1, 1].
 * @returns The angle in [0, pi], or NaN outside the domain.
 */
export function acos(x: number): number {
  if (Number.isNaN(x) || Math.abs(x) > 1) {
    return Number.NaN;
  }

  return atan2(Math.sqrt((1 - x) * (1 + x)), x);
}

/**
 * The length of the vector (x, y), without intermediate overflow or underflow.
 * @param x - The first component.
 * @param y - The second component.
 * @returns The Euclidean norm.
 */
export function hypot(x: number, y: number): number {
  const a = Math.abs(x);
  const b = Math.abs(y);
  if (a === Number.POSITIVE_INFINITY || b === Number.POSITIVE_INFINITY) {
    return Number.POSITIVE_INFINITY;
  }
  const largest = Math.max(a, b);
  if (largest === 0 || Number.isNaN(largest)) {
    return largest;
  }
  const ratioA = a / largest;
  const ratioB = b / largest;

  return Math.sqrt(ratioA * ratioA + ratioB * ratioB) * largest;
}

/**
 * The cube root, with the sign of the argument.
 * @param x - Any number.
 * @returns The real cube root.
 */
export function cbrt(x: number): number {
  if (x === 0 || !Number.isFinite(x)) {
    return x;
  }
  const magnitude = Math.abs(x);
  let root = exp(log(magnitude) / (HALVES + 1));
  root -= (root * root * root - magnitude) / ((HALVES + 1) * root * root);

  return x < 0 ? -root : root;
}

const MAX_EXACT_INTEGER_EXPONENT = 2_147_483_648;

/**
 * `base` to the power `exponent`. Integer exponents use exact repeated multiplication; others use `exp(exponent * log(base))` and so need a positive base.
 * @param base - Any number.
 * @param exponent - Any number.
 * @returns The power, or NaN for a negative base with a non-integer exponent.
 */
export function pow(base: number, exponent: number): number {
  if (exponent === 0) {
    return 1;
  }
  if (Number.isNaN(base) || Number.isNaN(exponent)) {
    return Number.NaN;
  }
  if (Number.isInteger(exponent) && Math.abs(exponent) < MAX_EXACT_INTEGER_EXPONENT) {
    return powInt(base, exponent);
  }
  if (base < 0) {
    return Number.NaN;
  }
  if (base === 0) {
    return exponent > 0 ? 0 : Number.POSITIVE_INFINITY;
  }

  return exp(exponent * log(base));
}
