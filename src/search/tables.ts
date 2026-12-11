import sobolDirections from "./sobol-directions.json" with { type: "json" };
import tQuantiles975 from "./t-quantiles-975.json" with { type: "json" };

/**
 * The 0.975 quantile of Student's t distribution for 1 to 30 degrees of freedom (index 0 is one degree), from `scipy.stats.t.ppf(0.975, df)`. The values live in `t-quantiles-975.json`.
 */
export const T_QUANTILES_975: readonly number[] = tQuantiles975;

/**
 * Joe and Kuo's direction numbers (new-joe-kuo-6.21201), for the first sixteen dimensions: the primitive polynomial of each dimension as an integer whose bits are its coefficients (the top bit is the leading term, the bottom bit the constant term), and the free initial values m_1 to m_s, with s the degree. Dimension one is the van der Corput sequence and has no polynomial. Verified against `scipy.stats.qmc.Sobol`, which ships the same file. The values live in `sobol-directions.json`.
 */
export const SOBOL_DIRECTIONS: readonly {
  readonly polynomial: number;
  readonly initial: readonly number[];
}[] = sobolDirections;
