//! Published numerical tables the search library relies on, as constant data.

/// The 0.975 quantile of Student's t distribution for 1 to 30 degrees of freedom (index 0 is one degree), from `scipy.stats.t.ppf(0.975, df)`.
pub const T_QUANTILES_975: [f64; 30] = [
    12.706_204_736_174_694,
    4.302_652_729_749_462,
    3.182_446_305_283_707_8,
    2.776_445_105_197_793_4,
    2.570_581_835_636_314_6,
    2.446_911_851_144_979,
    2.364_624_251_592_784,
    2.306_004_135_204_166,
    2.262_157_162_798_205,
    2.228_138_851_986_274,
    2.200_985_160_091_638_4,
    2.178_812_829_667_228_4,
    2.160_368_656_462_791_3,
    2.144_786_687_917_804,
    2.131_449_545_559_776,
    2.119_905_299_221_254_6,
    2.109_815_577_833_315_6,
    2.100_922_040_241_038_2,
    2.093_024_054_408_308_7,
    2.085_963_447_265_864_4,
    2.079_613_844_727_679_5,
    2.073_873_067_904_025_4,
    2.068_657_610_419_048_6,
    2.063_898_561_628_024,
    2.059_538_552_753_297_7,
    2.055_529_438_642_873_5,
    2.051_830_516_480_284_6,
    2.048_407_141_795_245,
    2.045_229_642_132_704,
    2.042_272_456_301_237_8,
];

/// The 0.975 quantile of the standard normal distribution to two decimal places, used beyond the last tabulated degree of freedom.
pub const NORMAL_QUANTILE_975: f64 = 1.96;

/// The direction numbers of one dimension of a Sobol sequence.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SobolDirection {
    /// The primitive polynomial as an integer whose bits are its coefficients: the top bit is the leading term, the bottom bit the constant term.
    pub polynomial: u32,
    /// The free initial values `m_1` to `m_s`, with `s` the polynomial's degree.
    pub initial: &'static [u32],
}

/// Joe and Kuo's direction numbers (new-joe-kuo-6.21201) for the first sixteen dimensions. Dimension one is the van der Corput sequence and has no polynomial. Verified against `scipy.stats.qmc.Sobol`, which ships the same file.
pub const SOBOL_DIRECTIONS: [SobolDirection; 16] = [
    SobolDirection { polynomial: 1, initial: &[] },
    SobolDirection { polynomial: 3, initial: &[1] },
    SobolDirection { polynomial: 7, initial: &[1, 3] },
    SobolDirection { polynomial: 11, initial: &[1, 3, 1] },
    SobolDirection { polynomial: 13, initial: &[1, 1, 1] },
    SobolDirection { polynomial: 19, initial: &[1, 1, 3, 3] },
    SobolDirection { polynomial: 25, initial: &[1, 3, 5, 13] },
    SobolDirection { polynomial: 37, initial: &[1, 1, 5, 5, 17] },
    SobolDirection { polynomial: 41, initial: &[1, 1, 5, 5, 5] },
    SobolDirection { polynomial: 47, initial: &[1, 1, 7, 11, 19] },
    SobolDirection { polynomial: 55, initial: &[1, 1, 5, 1, 1] },
    SobolDirection { polynomial: 59, initial: &[1, 1, 1, 3, 11] },
    SobolDirection { polynomial: 61, initial: &[1, 3, 5, 5, 31] },
    SobolDirection { polynomial: 67, initial: &[1, 3, 3, 9, 7, 49] },
    SobolDirection { polynomial: 91, initial: &[1, 1, 1, 15, 21, 21] },
    SobolDirection { polynomial: 97, initial: &[1, 3, 1, 13, 27, 49] },
];
