/* Constant tables of published numbers. The magic-number rule is off for this file because each entry is data, named by the table it belongs to. */

/**
 * The 0.975 quantile of Student's t distribution for 1 to 30 degrees of freedom (index 0 is one degree), from `scipy.stats.t.ppf(0.975, df)`.
 */
export const T_QUANTILES_975: readonly number[] = [
  12.706204736174694, 4.302652729749462, 3.1824463052837078, 2.7764451051977934, 2.5705818356363146,
  2.446911851144979, 2.364624251592784, 2.306004135204166, 2.262157162798205, 2.228138851986274,
  2.2009851600916384, 2.1788128296672284, 2.1603686564627913, 2.144786687917804, 2.131449545559776,
  2.1199052992212546, 2.1098155778333156, 2.1009220402410382, 2.0930240544083087,
  2.0859634472658644, 2.0796138447276795, 2.0738730679040254, 2.0686576104190486, 2.063898561628024,
  2.0595385527532977, 2.0555294386428735, 2.0518305164802846, 2.048407141795245, 2.045229642132704,
  2.0422724563012378,
];

/**
 * Joe and Kuo's direction numbers (new-joe-kuo-6.21201), for the first sixteen dimensions: the primitive polynomial of each dimension as an integer whose bits are its coefficients (the top bit is the leading term, the bottom bit the constant term), and the free initial values m_1 to m_s, with s the degree. Dimension one is the van der Corput sequence and has no polynomial. Verified against `scipy.stats.qmc.Sobol`, which ships the same file.
 */
export const SOBOL_DIRECTIONS: readonly {
  readonly polynomial: number;
  readonly initial: readonly number[];
}[] = [
  { polynomial: 1, initial: [] },
  { polynomial: 3, initial: [1] },
  { polynomial: 7, initial: [1, 3] },
  { polynomial: 11, initial: [1, 3, 1] },
  { polynomial: 13, initial: [1, 1, 1] },
  { polynomial: 19, initial: [1, 1, 3, 3] },
  { polynomial: 25, initial: [1, 3, 5, 13] },
  { polynomial: 37, initial: [1, 1, 5, 5, 17] },
  { polynomial: 41, initial: [1, 1, 5, 5, 5] },
  { polynomial: 47, initial: [1, 1, 7, 11, 19] },
  { polynomial: 55, initial: [1, 1, 5, 1, 1] },
  { polynomial: 59, initial: [1, 1, 1, 3, 11] },
  { polynomial: 61, initial: [1, 3, 5, 5, 31] },
  { polynomial: 67, initial: [1, 3, 3, 9, 7, 49] },
  { polynomial: 91, initial: [1, 1, 1, 15, 21, 21] },
  { polynomial: 97, initial: [1, 3, 1, 13, 27, 49] },
];
