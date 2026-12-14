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

#[test]
fn cross_write_worlds_match_the_reference_probes() -> Result<()> {
    let mud =
        |world: &mut motes::World| -> Result<Vec<f64>> { Ok(vec![world.total("patch", "mud")?]) };
    let mud_expected: [(u64, &[f64]); 4] = [(0, &[0.0]), (1, &[6.0]), (7, &[42.0]), (60, &[360.0])];
    for (ticks, expected) in mud_expected {
        let mut world = worlds::cross_writes::populated()?;
        world.run(ticks)?;
        assert_eq!(mud(&mut world)?, expected.to_vec());
        let bytes = world.serialise()?;
        assert_eq!(
            motes::World::restore(worlds::cross_writes::spec()?, &bytes)?.serialise()?,
            bytes
        );
    }
    Ok(())
}

#[test]
fn transfers_match_the_frozen_layer_a_digest() -> Result<()> {
    let text = motes_fixtures::golden::render(&motes_fixtures::golden::transfers()?);
    assert_eq!(fnv1a64(text.as_bytes()), "033224735ba6a888", "Layer-A transfer settlement digest");
    Ok(())
}

/// The probe at ticks 0, 1, 7 and 60 plus v3 snapshot round-trip verification.
fn check_ticks(
    name: &str,
    make: &dyn Fn() -> Result<motes::World>,
    probe: &dyn Fn(&mut motes::World) -> Result<Vec<f64>>,
    spec: &dyn Fn() -> Result<motes::WorldSpec>,
    expected: &[(u64, &[f64])],
) -> Result<()> {
    for (ticks, values) in expected {
        let mut world = make()?;
        world.run(*ticks)?;
        assert_eq!(probe(&mut world)?, values.to_vec(), "{name} probe after {ticks} ticks");
        let bytes = world.serialise()?;
        let restored = motes::World::restore(spec()?, &bytes)?;
        assert_eq!(restored.serialise()?, bytes, "{name} v3 round-trip after {ticks} ticks");
    }
    Ok(())
}

#[test]
fn rich_worlds_match_the_reference_probes() -> Result<()> {
    check_ticks(
        "rich world 1",
        &|| worlds::rich::seeded(1),
        &worlds::rich::probe,
        &|| worlds::rich::spec(1),
        &[
            (0, &[150.5, 0.0, 5.0, 20.0]),
            (1, &[150.5, 114.0, 5.0, 23.0]),
            (7, &[150.5, 314.0, 6.0, 20.0]),
            (60, &[150.5, 1931.0, 3.0, 7.0]),
        ],
    )?;
    check_ticks(
        "rich world 7",
        &|| worlds::rich::seeded(7),
        &worlds::rich::probe,
        &|| worlds::rich::spec(7),
        &[
            (0, &[150.5, 0.0, 5.0, 20.0]),
            (1, &[150.5, 101.0, 5.0, 23.0]),
            (7, &[150.5, 283.0, 6.0, 19.0]),
            (60, &[150.5, 1869.0, 7.0, 22.0]),
        ],
    )
}

#[test]
fn generated_worlds_are_observation_invariant() -> Result<()> {
    for ticks in [0_u64, 1, 7, 60] {
        let mut world = motes::World::new(worlds::generated::spec()?)?;
        world.run(ticks)?;
        let before = world.serialise()?;
        assert_eq!(world.read("ground", 5, "height")?, 50.125);
        assert_eq!(
            world.serialise()?,
            before,
            "reading generated world after {ticks} ticks must not change v3 snapshot"
        );
    }
    let mut pure_world = motes::World::new(worlds::generated::spec_with(Vec::new())?)?;
    let initial = pure_world.serialise()?;
    pure_world.read("ground", 70, "height")?;
    assert_eq!(
        pure_world.serialise()?,
        initial,
        "reading untouched sparse cell leaves snapshot identical"
    );
    pure_world.write("ground", 3, "height", 1234.0)?;
    let edited = pure_world.serialise()?;
    assert_eq!(
        edited.len(),
        initial.len() + 16,
        "sparse edit adds 16 bytes (u64 cell + f64 value)"
    );
    Ok(())
}

#[test]
fn occupant_worlds_match_the_reference_probes() -> Result<()> {
    let occupants_probe = |world: &mut motes::World| -> Result<Vec<f64>> {
        let mut values = vec![world.total("walker", "tag")?];
        values.extend(world.occupants("walker", 0)?.into_iter().map(js::u64_to_f64));
        Ok(values)
    };
    check_ticks(
        "occupants",
        &worlds::occupants::populated,
        &occupants_probe,
        &worlds::occupants::spec,
        &[(0, &[0.0, 0.0]), (1, &[16.0]), (7, &[120.0]), (60, &[1053.0])],
    )
}
