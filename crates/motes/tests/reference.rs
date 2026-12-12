//! Conformance with the TypeScript engine the crate was ported from.
//!
//! The expected digests were computed once by that engine (its cross-engine digest set and the worlds of its unit tests) and are fixed here as the specification: the same inputs must give the same bits.

use motes::math::{acos, asin, atan, atan2, cbrt, cos, exp, hypot, log, pow, sin, tan};
use motes::noise::{FractalOptions, fractal_noise, value_noise};
use motes::{Result, Rng, js};
use motes_fixtures::digest::{digest_doubles, fnv1a64};
use motes_fixtures::worlds;

const GRID: usize = 3001;
const ANGLE_SPAN: f64 = 400.0;
const EXP_SPAN: f64 = 1400.0;
const POSITIVE_FROM: f64 = 1e-9;
const POSITIVE_TO: f64 = 1000.0;
const NOISE_GRID: usize = 40;
const NOISE_STEP_X: f64 = 0.37;
const NOISE_STEP_Y: f64 = 0.41;
const NOISE_SEED: u32 = 5;
const NOISE_OCTAVES: u32 = 4;
const ATAN2_STRIDE: usize = 7;
const HYPOT_SECOND_ARGUMENT: f64 = 3.5;
const POW_CYCLE: usize = 9;
const POW_DIVISOR: f64 = 3.0;
const TAN_SCALE: f64 = 1.5;
const RNG_DRAWS: usize = 5000;
const RNG_SEED: u32 = 12_345;

fn grid(from: f64, to: f64) -> Vec<f64> {
    let last = js::usize_to_f64(GRID - 1);
    (0..GRID)
        .map(|index| {
            let scaled = (to - from) * js::usize_to_f64(index);
            from + scaled / last
        })
        .collect()
}

#[test]
fn elementary_functions_match_the_reference_digests() -> Result<()> {
    let angles = grid(-ANGLE_SPAN / 2.0, ANGLE_SPAN / 2.0);
    let exponents = grid(-EXP_SPAN / 2.0, EXP_SPAN / 2.0);
    let positives = grid(POSITIVE_FROM, POSITIVE_TO);
    let unit = grid(-1.0, 1.0);
    let map = |values: &[f64], function: fn(f64) -> f64| {
        values.iter().map(|x| function(*x)).collect::<Vec<_>>()
    };
    assert_eq!(digest_doubles(&map(&angles, atan)), "01ecc0b30eb58507", "atan");
    let atan2_values: Vec<f64> = angles
        .iter()
        .enumerate()
        .map(|(index, y)| {
            let x = angles
                .get((index * ATAN2_STRIDE) % GRID)
                .copied()
                .ok_or_else(|| motes::Error::OutOfRange(format!("no angle {index}")))?;
            Ok(atan2(*y, x))
        })
        .collect::<Result<_>>()?;
    assert_eq!(digest_doubles(&atan2_values), "1acab092f1444daf", "atan2");
    assert_eq!(digest_doubles(&map(&exponents, cbrt)), "360818a5f0363b97", "cbrt");
    assert_eq!(digest_doubles(&map(&exponents, exp)), "33f05a2e45a74d1e", "exp");
    let hypots: Vec<f64> = angles.iter().map(|x| hypot(*x, HYPOT_SECOND_ARGUMENT)).collect();
    assert_eq!(digest_doubles(&hypots), "9bddb8576e8cad82", "hypot");
    let mut inverse = map(&unit, asin);
    inverse.extend(map(&unit, acos));
    assert_eq!(digest_doubles(&inverse), "37a98da66e493204", "asin and acos");
    assert_eq!(digest_doubles(&map(&positives, log)), "6025690e8bb9d6c3", "log");
    let powers: Vec<f64> = positives
        .iter()
        .enumerate()
        .map(|(index, x)| pow(*x, js::usize_to_f64(index % POW_CYCLE) / POW_DIVISOR - 1.0))
        .collect();
    assert_eq!(digest_doubles(&powers), "3212bb1fedf1e145", "pow");
    let mut trigonometry = Vec::new();
    for x in &angles {
        trigonometry.push(sin(*x)?);
    }
    for x in &angles {
        trigonometry.push(cos(*x)?);
    }
    for x in &unit {
        trigonometry.push(tan(x * TAN_SCALE)?);
    }
    assert_eq!(digest_doubles(&trigonometry), "2f2c401e2fc4c392", "sin, cos and tan");
    Ok(())
}

#[test]
fn noise_and_random_stream_match_the_reference_digests() -> Result<()> {
    let mut noise = Vec::new();
    for index in 0..NOISE_GRID * NOISE_GRID {
        let point = [
            js::usize_to_f64(index % NOISE_GRID) * NOISE_STEP_X,
            js::usize_to_f64(index / NOISE_GRID) * NOISE_STEP_Y,
        ];
        noise.push(value_noise(NOISE_SEED, &point));
        noise.push(fractal_noise(NOISE_SEED, &point, FractalOptions::new(NOISE_OCTAVES))?);
    }
    assert_eq!(digest_doubles(&noise), "818c3f3543361e92", "noise");
    let mut rng = Rng::new(RNG_SEED);
    let bytes: Vec<u8> = (0..RNG_DRAWS).flat_map(|_| rng.next_u32().to_le_bytes()).collect();
    assert_eq!(fnv1a64(&bytes), "48755cad63bcce2d", "random stream");
    Ok(())
}

/// The snapshot digest and probe at ticks 0, 1, 7 and 60 of a world built afresh for each, as the reference engine recorded them.
fn check_ticks(
    name: &str,
    make: &dyn Fn() -> Result<motes::World>,
    probe: &dyn Fn(&mut motes::World) -> Result<Vec<f64>>,
    expected: &[(u64, &str, &[f64])],
) -> Result<()> {
    for (ticks, hash, values) in expected {
        let mut world = make()?;
        world.run(*ticks)?;
        assert_eq!(fnv1a64(&world.serialise()?), *hash, "{name} after {ticks} ticks");
        assert_eq!(probe(&mut world)?, values.to_vec(), "{name} probe after {ticks} ticks");
    }
    Ok(())
}

#[test]
fn rich_worlds_match_the_reference_snapshots() -> Result<()> {
    check_ticks(
        "rich world 1",
        &|| worlds::rich::seeded(1),
        &worlds::rich::probe,
        &[
            (0, "483675d58fb7e6d3", &[150.5, 0.0, 5.0, 20.0]),
            (1, "bb48b12c6f26fa04", &[150.5, 114.0, 5.0, 23.0]),
            (7, "31da53527395bdb7", &[150.5, 314.0, 6.0, 20.0]),
            (60, "114110793c999a7f", &[150.5, 1931.0, 3.0, 7.0]),
        ],
    )?;
    check_ticks(
        "rich world 7",
        &|| worlds::rich::seeded(7),
        &worlds::rich::probe,
        &[
            (0, "4c451b20cdf33dd5", &[150.5, 0.0, 5.0, 20.0]),
            (1, "a9d6ea47faa16d2a", &[150.5, 101.0, 5.0, 23.0]),
            (7, "2fb957032dceed1d", &[150.5, 283.0, 6.0, 19.0]),
            (60, "feefbf5f1cc5bd41", &[150.5, 1869.0, 7.0, 22.0]),
        ],
    )
}

#[test]
fn generated_worlds_match_the_reference_snapshots() -> Result<()> {
    let expected: [(u64, &str, &str); 4] = [
        (0, "9e185df459fb6234", "f7366f81b9265bb7"),
        (1, "5fe403b4280751ee", "5fe403b4280751ee"),
        (7, "daa7ca4c909e5f92", "daa7ca4c909e5f92"),
        (60, "440151b20d9faaa3", "440151b20d9faaa3"),
    ];
    for (ticks, before, after) in expected {
        let mut world = motes::World::new(worlds::generated::spec()?)?;
        world.run(ticks)?;
        assert_eq!(fnv1a64(&world.serialise()?), before, "generated world after {ticks} ticks");
        assert_eq!(world.read("ground", 5, "height")?, 50.125);
        assert_eq!(
            fnv1a64(&world.serialise()?),
            after,
            "generated world after {ticks} ticks and a read"
        );
    }
    let mut lazy = motes::World::new(worlds::generated::spec_with(Vec::new())?)?;
    assert_eq!(fnv1a64(&lazy.serialise()?), "9e185df459fb6234");
    lazy.read("ground", 70, "height")?;
    assert_eq!(fnv1a64(&lazy.serialise()?), "d3ffa4a667bc8325");
    lazy.write("ground", 3, "height", 1234.0)?;
    let bytes = lazy.serialise()?;
    assert_eq!(fnv1a64(&bytes), "4cf8b3c3e3d51927");
    assert_eq!(bytes.len(), 6493);
    Ok(())
}

#[test]
fn occupant_and_cross_write_worlds_match_the_reference_snapshots() -> Result<()> {
    let occupants_probe = |world: &mut motes::World| -> Result<Vec<f64>> {
        let mut values = vec![world.total("walker", "tag")?];
        values.extend(world.occupants("walker", 0)?.into_iter().map(js::usize_to_f64));
        Ok(values)
    };
    check_ticks(
        "occupants",
        &worlds::occupants::populated,
        &occupants_probe,
        &[
            (0, "4fac855f299d498f", &[0.0, 0.0]),
            (1, "c066f45f99d966fd", &[16.0]),
            (7, "96d662fe8b9e839b", &[120.0]),
            (60, "bb259d1a4b5f2e95", &[1053.0]),
        ],
    )?;
    let mud =
        |world: &mut motes::World| -> Result<Vec<f64>> { Ok(vec![world.total("patch", "mud")?]) };
    check_ticks(
        "cross writes",
        &worlds::cross_writes::populated,
        &mud,
        &[
            (0, "ccd9236a77f005db", &[0.0]),
            (1, "dcfd8dedeb28f988", &[6.0]),
            (7, "b6e5cbdee4a93e1c", &[42.0]),
            (60, "b1c0f3f00e2b948a", &[360.0]),
        ],
    )
}
