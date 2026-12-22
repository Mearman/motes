use super::*;
use crate::model::instantiate;
use crate::model::testing::{
    TestResult, deterministic_and_seed_sensitive, never_rises, resumes_identically, series,
};
use crate::pen::Stroke;
use crate::topology::Space;

const SEEDS: [u32; 4] = [1, 2, 3, 4];
const RUN: u64 = 120;
/// The most pieces one step draws: a step over the corner of the lattice crosses both seams.
const MOST_PIECES: usize = 3;
/// How far a piece of a stroke may be from a whole step: the ends are sums of irrational steps.
const TOLERANCE: f64 = 1e-9;

#[test]
fn each_heading_steps_to_the_centre_of_a_different_adjacent_hexagon() -> TestResult {
    assert!(js::equal(ACROSS, 3.0_f64.sqrt()));
    assert!(js::equal(HALF_ACROSS, ACROSS / 2.0));
    let space = lattice(&Values::new().with("size", SIZE_DEFAULT))?;
    let [x, y] = coordinates::<2>(&space.centre_of(0)?)?;
    let mut reached = Vec::new();
    for heading in 0..HEADINGS {
        let (across, down) = step_of(f64::from(heading))?;
        let point = [x + across, y + down];
        let cell = space.cell_containing(&point)?.ok_or("a step left the lattice")?;
        assert!(space.neighbours(0)?.contains(&cell), "heading {heading} reached {cell}");
        reached.push(cell);
    }
    reached.sort_unstable();
    reached.dedup();
    assert_eq!(reached.len(), 6);
    Ok(())
}

#[test]
fn each_walker_draws_its_current_trail_in_its_own_colour() -> TestResult {
    let model = hex_trails()?;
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
            let squared: f64 =
                stroke.start.iter().zip(&stroke.end).map(|(a, b)| (a - b) * (a - b)).sum();
            // A step is the square root of three long, and a piece of one is no longer.
            assert!(
                squared > 0.0 && squared <= 3.0 + TOLERANCE,
                "seed {seed}: a stroke longer than a step"
            );
        }
    }
    Ok(())
}

#[test]
fn a_trail_of_one_step_keeps_only_the_last_move() -> TestResult {
    let values = Values::new().with("trail", 1.0);
    let mut instance = instantiate(&hex_trails()?, &values, 1)?;
    instance.run(RUN)?;
    let world = instance.world_mut()?;
    // Every walker clears its drawing after each step, so the drawing is empty and no trail is held.
    let empty: &[Stroke] = &[];
    assert_eq!(world.strokes(), empty);
    assert!(js::equal(world.total(WALKER, STEPS)?, 0.0));
    Ok(())
}

#[test]
fn the_explored_hexagons_never_shrink_and_the_trail_never_passes_its_length() -> TestResult {
    let model = hex_trails()?;
    for seed in SEEDS {
        let explored = series(&model, &Values::new(), seed, RUN, "explored")?;
        let shrinking: Vec<f64> = explored.iter().rev().copied().collect();
        assert!(never_rises(&shrinking), "seed {seed}: the explored hexagons shrank");
        let trail = series(&model, &Values::new(), seed, RUN, "trail")?;
        let most = (TRAIL_DEFAULT - 1.0) * WALKERS_DEFAULT;
        assert!(trail.iter().all(|&steps| steps <= most), "seed {seed}");
    }
    Ok(())
}

#[test]
fn without_turning_a_walker_keeps_its_first_heading_and_comes_back_round_the_lattice() -> TestResult
{
    let values = Values::new().with("turn", 0.0).with("trail", TRAIL_MAX);
    let mut instance = instantiate(&hex_trails()?, &values, 1)?;
    let space = lattice(&Values::new().with("size", SIZE_DEFAULT))?;
    let cells_of = |instance: &mut ModelInstance| -> Result<Vec<Option<u64>>> {
        let world = instance.world_mut()?;
        world
            .living_slots(WALKER)?
            .iter()
            .map(|&slot| space.cell_containing(&world.position_of(WALKER, slot)?))
            .collect()
    };
    let headings_of = |instance: &mut ModelInstance| -> Result<Vec<f64>> {
        let world = instance.world_mut()?;
        world.living_slots(WALKER)?.iter().map(|&slot| world.read(WALKER, slot, HEADING)).collect()
    };
    let (cells, headings) = (cells_of(&mut instance)?, headings_of(&mut instance)?);
    // A straight walk along any heading crosses the lattice and is back where it started after as many steps as the lattice has columns, the same as its rows.
    let side = js::exact_u64(SIZE_DEFAULT).ok_or("the side is not whole")?;
    instance.run(side)?;
    assert_eq!(headings_of(&mut instance)?, headings);
    assert_eq!(cells_of(&mut instance)?, cells);
    Ok(())
}

#[test]
fn is_deterministic_seed_sensitive_and_resumes_with_its_drawing() -> TestResult {
    let model = hex_trails()?;
    let (same, different) = deterministic_and_seed_sensitive(&model, &Values::new(), RUN)?;
    assert!(same && different);
    assert!(resumes_identically(&model, hex_trails_spec, &Values::new(), 1, RUN, RUN / 2)?);
    Ok(())
}
