use super::*;
use crate::model::instantiate;
use crate::model::testing::{
    TestResult, deterministic_and_seed_sensitive, never_rises, resumes_identically, series,
};
use crate::pen::Stroke;

const SEEDS: [u32; 4] = [1, 2, 3, 4];
const RUN: u64 = 120;
/// The most pieces one step draws: a diagonal step across the corner of the torus crosses both seams.
const MOST_PIECES: usize = 3;

#[test]
fn each_walker_draws_its_current_trail_in_its_own_colour() -> TestResult {
    let model = trails()?;
    for seed in SEEDS {
        let mut instance = instantiate(&model, &Values::new(), seed)?;
        instance.run(RUN)?;
        let world = instance.world_mut()?;
        for slot in world.living_slots(WALKER)? {
            let pen = world.pen(WALKER, slot)?;
            assert!(pen.down, "seed {seed}: walker {slot} lifted its pen");
            assert_eq!(u64::from(pen.colour), slot % PEN_CLASSES, "seed {seed}: walker {slot}");
            assert!(js::equal(pen.width, WIDTH_DEFAULT), "seed {seed}: walker {slot}");
        }
        let walkers = world.living_slots(WALKER)?.len();
        let steps = world.total(WALKER, STEPS)?;
        let strokes = world.strokes().len();
        let drawn = js::exact_usize(steps).ok_or("the steps are not a whole number")?;
        // A walker draws at least one stroke a step since its last clear, and at most three.
        assert!(
            strokes >= drawn && strokes <= drawn * MOST_PIECES,
            "seed {seed}: {strokes} strokes for {drawn} steps"
        );
        assert_eq!(Some(walkers), js::exact_usize(WALKERS_DEFAULT), "seed {seed}");
        for stroke in world.strokes() {
            let distance: f64 =
                stroke.start.iter().zip(&stroke.end).map(|(a, b)| (a - b).abs()).sum();
            assert!(distance > 0.0 && distance <= 2.0, "seed {seed}: a stroke longer than a step");
        }
    }
    Ok(())
}

#[test]
fn a_trail_of_one_step_keeps_only_the_last_move() -> TestResult {
    let values = Values::new().with("trail", 1.0);
    let mut instance = instantiate(&trails()?, &values, 1)?;
    instance.run(RUN)?;
    let world = instance.world_mut()?;
    // Every walker clears its drawing after each step, so the drawing is empty and no trail is held.
    let empty: &[Stroke] = &[];
    assert_eq!(world.strokes(), empty);
    assert!(js::equal(world.total(WALKER, STEPS)?, 0.0));
    Ok(())
}

#[test]
fn the_explored_patches_never_shrink_and_the_trail_never_passes_its_length() -> TestResult {
    let model = trails()?;
    for seed in SEEDS {
        let explored = series(&model, &Values::new(), seed, RUN, "explored")?;
        let shrinking: Vec<f64> = explored.iter().rev().copied().collect();
        assert!(never_rises(&shrinking), "seed {seed}: the explored patches shrank");
        let trail = series(&model, &Values::new(), seed, RUN, "trail")?;
        let most = (TRAIL_DEFAULT - 1.0) * WALKERS_DEFAULT;
        assert!(trail.iter().all(|&steps| steps <= most), "seed {seed}");
    }
    Ok(())
}

#[test]
fn without_turning_a_walker_keeps_its_first_heading() -> TestResult {
    let values = Values::new().with("turn", 0.0);
    let mut instance = instantiate(&trails()?, &values, 1)?;
    let before: Vec<f64> = {
        let world = instance.world_mut()?;
        world
            .living_slots(WALKER)?
            .iter()
            .map(|&slot| world.read(WALKER, slot, HEADING))
            .collect::<Result<_>>()?
    };
    instance.run(RUN)?;
    let world = instance.world_mut()?;
    let after: Vec<f64> = world
        .living_slots(WALKER)?
        .iter()
        .map(|&slot| world.read(WALKER, slot, HEADING))
        .collect::<Result<_>>()?;
    assert_eq!(before, after);
    Ok(())
}

#[test]
fn is_deterministic_seed_sensitive_and_resumes_with_its_drawing() -> TestResult {
    let model = trails()?;
    let (same, different) = deterministic_and_seed_sensitive(&model, &Values::new(), RUN)?;
    assert!(same && different);
    assert!(resumes_identically(&model, trails_spec, &Values::new(), 1, RUN, RUN / 2)?);
    Ok(())
}
