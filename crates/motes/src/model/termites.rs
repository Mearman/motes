//! Termites wander over a torus, pick up a wood chip when they meet one with empty hands and put theirs down beside the next chip they meet, walking away for a while after each.
//!
//! Nobody plans piles, yet the chips gather into fewer and larger piles.

use crate::cubic::Neighbourhood;
use crate::error::{Error, Result};
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::model::shared::{at, count, square_torus};
use crate::model::{
    AgentLayerSpec, LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance,
    PaletteName, define_model,
};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::topology::{CellId, Space};
use crate::world::{Pass, SpawnInit, SystemSpec, World, WorldSpec};
use std::sync::Arc;

const SIZE_MIN: f64 = 8.0;
const SIZE_MAX: f64 = 128.0;
const SIZE_DEFAULT: f64 = 24.0;
const TERMITES_MAX: f64 = 500.0;
const TERMITES_DEFAULT: f64 = 40.0;
const DENSITY_MAX: f64 = 0.5;
const DENSITY_DEFAULT: f64 = 0.2;
const BASELINE_TICKS: u64 = 200;
/// How many ticks a termite walks on after it takes a chip or puts one down before it minds another, so it carries chips from pile to pile: one that turned back at once would pick at the edge of a single pile and pull it apart as fast as it built it.
const WALK_AWAY: f64 = 20.0;
/// The value of a termite's last action tick before it has acted: long enough before the first tick that it has walked away already.
const NEVER: f64 = -WALK_AWAY - 1.0;
const NO_ACTION: f64 = 0.0;
const PICKED_UP: f64 = 1.0;
const PUT_DOWN: f64 = 2.0;
/// Separates the stream that scatters the initial chips and termites from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0x7e51;

/// The kind of every cell of the torus.
pub const PATCH: &str = "patch";
/// The kind of every termite.
pub const TERMITE: &str = "termite";
/// Whether a cell holds a chip: 1 or 0.
pub const CHIP: &str = "chip";
/// Whether a termite carries a chip: 1 or 0.
pub const CARRYING: &str = "carrying";
const ACTION: &str = "action";
const ACTION_TICK: &str = "actionTick";
const DROP_CELL: &str = "dropCell";

fn pick(rng: &mut Rng, length: usize) -> Result<usize> {
    let bound = u32::try_from(length)
        .map_err(|_| Error::Range(format!("{length} choices are too many")))?;
    usize::try_from(rng.next_int(bound)?)
        .map_err(|_| Error::Range("a pick is not an index".to_owned()))
}

/// Whether a termite acted on this tick in a given way, by its slot.
fn acted(pass: &Pass<'_>, other: CellId, action: f64) -> Result<bool> {
    let tick = js::u64_to_f64(pass.tick());
    Ok(js::equal(pass.read(TERMITE, other, ACTION_TICK)?, tick)
        && js::equal(pass.read(TERMITE, other, ACTION)?, action))
}

/// How many chips a cell holds once the actions termites have already taken this tick are counted.
///
/// A chip picked up where the termite stands is gone, and a chip put down on the cell from the termite's own or a neighbouring cell is there. Only termites that acted this tick count, so two termites cannot take the same chip or fill the same cell.
fn chips_after_actions(pass: &Pass<'_>, cell: CellId) -> Result<f64> {
    let mut chips = pass.read(PATCH, cell, CHIP)?;
    for other in pass.occupants(TERMITE, cell)? {
        if acted(pass, other, PICKED_UP)? {
            chips -= 1.0;
        }
    }
    let mut near_cells = vec![cell];
    near_cells.extend(pass.space().neighbours(cell)?);
    let cell_value = js::u64_to_f64(cell);
    for near in near_cells {
        for other in pass.occupants(TERMITE, near)? {
            if acted(pass, other, PUT_DOWN)?
                && js::equal(pass.read(TERMITE, other, DROP_CELL)?, cell_value)
            {
                chips += 1.0;
            }
        }
    }
    Ok(chips)
}

/// The world of the termites, with no termites and no chips yet.
///
/// Termites wander over a torus of cells that each hold a wood chip or not. A termite with empty hands that stands on a chip picks it up; one carrying a chip that stands on another puts its own down on a free neighbouring cell. After either it walks on for a while before it minds another chip. Termites only write themselves, so each records its action and the chip cells settle the books in a second pass; a termite reads the actions already taken this tick, so no chip is taken twice and none is lost.
///
/// # Errors
///
/// [`Error::Range`] when `size` is missing or not whole; [`Error::InvalidSpec`] when it is zero.
pub fn termites_world_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let size = count(values, "termites", "size")?;
    let space = Arc::new(square_torus(size, Neighbourhood::Moore)?);
    let forage = SystemSpec::sequential("forage", TERMITE, move |mote| {
        let cell = mote
            .cell()?
            .ok_or_else(|| Error::OutOfRange("a termite has left the torus".to_owned()))?;
        let around = mote.space().neighbours(cell)?;
        let step = pick(mote.rng(), around.len())?;
        let here = at(&around, step, "neighbours")?;
        let centre = mote.space().centre_of(here)?;
        mote.move_to(&centre)?;
        let tick = js::u64_to_f64(mote.tick());
        if tick - mote.get(ACTION_TICK)? <= WALK_AWAY {
            return Ok(());
        }
        if js::equal(chips_after_actions(mote, here)?, 0.0) {
            return Ok(());
        }
        if js::equal(mote.get(CARRYING)?, 0.0) {
            mote.set(CARRYING, 1.0)?;
            mote.set(ACTION, PICKED_UP)?;
            return mote.set(ACTION_TICK, tick);
        }
        let mut free = Vec::new();
        for neighbour in mote.space().neighbours(here)? {
            if js::equal(chips_after_actions(mote, neighbour)?, 0.0) {
                free.push(neighbour);
            }
        }
        let chosen = pick(mote.rng(), free.len().max(1))?;
        if let Some(&target) = free.get(chosen) {
            mote.set(CARRYING, 0.0)?;
            mote.set(ACTION, PUT_DOWN)?;
            mote.set(ACTION_TICK, tick)?;
            mote.set(DROP_CELL, js::u64_to_f64(target))?;
        }
        Ok(())
    });
    let settle = SystemSpec::synchronous("settle", PATCH, move |mote| {
        let mut chips = mote.get(CHIP)?;
        let slot = mote.slot();
        let tick = js::u64_to_f64(mote.tick());
        let mut near_cells = vec![slot];
        near_cells.extend(mote.space().neighbours(slot)?);
        let slot_value = js::u64_to_f64(slot);
        for near in near_cells {
            for other in mote.occupants(TERMITE, near)? {
                if !js::equal(mote.read(TERMITE, other, ACTION_TICK)?, tick) {
                    continue;
                }
                let action = mote.read(TERMITE, other, ACTION)?;
                if js::equal(action, PICKED_UP) && near == slot {
                    chips -= 1.0;
                } else if js::equal(action, PUT_DOWN)
                    && js::equal(mote.read(TERMITE, other, DROP_CELL)?, slot_value)
                {
                    chips += 1.0;
                }
            }
        }
        mote.set(CHIP, chips)
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![
            KindSpec::anchored(PATCH).field(CHIP, FieldSpec::u8(0.0)),
            KindSpec::free(TERMITE)
                .field(ACTION, FieldSpec::u8(NO_ACTION))
                .field(ACTION_TICK, FieldSpec::i32(NEVER))
                .field(CARRYING, FieldSpec::u8(0.0))
                .field(DROP_CELL, FieldSpec::i32(0.0)),
        ],
        systems: vec![forage, settle],
    })
}

/// The sizes of the piles of chips on the ground: maximal sets of cells holding a chip that are joined by neighbour links.
fn piles(world: &World, space: &dyn Space) -> Result<Vec<usize>> {
    let cell_count = js::cell_to_usize(space.cell_count())?;
    let mut seen = vec![false; cell_count];
    let mut sizes = Vec::new();
    for start in 0..cell_count {
        let start_cell = js::usize_to_cell(start)?;
        if js::equal(world.read(PATCH, start_cell, CHIP)?, 0.0) || at(&seen, start, "visited")? {
            continue;
        }
        if let Some(flag) = seen.get_mut(start) {
            *flag = true;
        }
        let mut pending = vec![start_cell];
        let mut size = 0;
        while let Some(next) = pending.pop() {
            size += 1;
            for neighbour in space.neighbours(next)? {
                let neighbour_idx = js::cell_to_usize(neighbour)?;
                if js::equal(world.read(PATCH, neighbour, CHIP)?, 1.0)
                    && !at(&seen, neighbour_idx, "visited")?
                {
                    if let Some(flag) = seen.get_mut(neighbour_idx) {
                        *flag = true;
                    }
                    pending.push(neighbour);
                }
            }
        }
        sizes.push(size);
    }
    Ok(sizes)
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let size = count(values, "termites", "size")?;
    let termites = count(values, "termites", "termites")?;
    let density = values.number("density")?;
    let spec = termites_world_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    for cell in 0..space.cell_count() {
        let chip = if scatter.next_float() < density { 1.0 } else { 0.0 };
        world.write(PATCH, cell, CHIP, chip)?;
    }
    for _ in 0..termites {
        let x = js::usize_to_f64(pick(&mut scatter, size)?);
        let y = js::usize_to_f64(pick(&mut scatter, size)?);
        world.spawn(TERMITE, &SpawnInit::at(vec![x, y]))?;
    }
    let layers = vec![LayerSpec {
        kind: PATCH.to_owned(),
        field: CHIP.to_owned(),
        label: "Wood chip".to_owned(),
        palette: PaletteName::Binary,
        range: LayerRange::Fixed([0.0, 1.0]),
    }];
    let measured = Arc::clone(&space);
    let agents = vec![AgentLayerSpec::field(
        TERMITE,
        "Termites",
        CARRYING,
        PaletteName::Categorical,
        LayerRange::Fixed([0.0, 1.0]),
    )];
    Ok(ModelInstance::new(world, space, layers, agents, move |world| {
        let sizes = piles(world, measured.as_ref())?;
        let on_ground: usize = sizes.iter().sum();
        let ground = js::usize_to_f64(on_ground);
        Ok(Metrics::from([
            ("chips".to_owned(), ground + world.total(TERMITE, CARRYING)?),
            ("clusters".to_owned(), js::usize_to_f64(sizes.len())),
            (
                "meanPileSize".to_owned(),
                if sizes.is_empty() { 0.0 } else { ground / js::usize_to_f64(sizes.len()) },
            ),
        ]))
    }))
}

/// The termites model.
///
/// Parameters: `density` (the share of cells holding a chip at the start), `size` (cells a side) and `termites`. Metrics: `chips` (on the ground and carried), `clusters` (piles on the ground) and `meanPileSize`.
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn termites() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "termites".to_owned(),
        title: "Termites".to_owned(),
        summary: "Termites move wood chips at random, picking one up when they meet it and putting it down by the next, until the chips lie in a few piles.".to_owned(),
        category: ModelCategory::Collective,
        parameters: ParameterSpace::new()
            .with("density", ParameterSpec::real(0.0, DENSITY_MAX))
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX))
            .with("termites", ParameterSpec::integer(1.0, TERMITES_MAX)),
        defaults: Values::new()
            .with("density", DENSITY_DEFAULT)
            .with("size", SIZE_DEFAULT)
            .with("termites", TERMITES_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::testing::{TestResult, metric, resumes_identically, seeds};
    use crate::model::{evaluate_model, instantiate};

    const SEEDS: u32 = 5;
    const TICKS: u64 = 200;
    const CELLS: u64 = 24 * 24;
    /// Over seeds 1 to 40 and 400 ticks the number of piles fell to between 0.28 and 0.75 of its start and the mean pile size grew by a factor of 1.003 to 2.8; a single run can be short of larger piles at 200 ticks (a factor of 0.91 was measured), so the gathering is judged at the longer run, with the bounds just outside those extremes.
    const GATHER_TICKS: u64 = 400;
    const GATHER_SEEDS: u32 = 20;
    /// Long after the piles have stopped growing.
    const LASTING_TICKS: u64 = 3000;
    const LASTING_SAMPLES: u32 = 10;
    const A_FEW: f64 = 0.35;
    const LARGE: f64 = 2.5;
    const FEWER: f64 = 0.85;
    const LARGER: f64 = 1.0;

    #[test]
    fn gathers_the_chips_into_fewer_larger_piles_on_every_seed() -> TestResult {
        let model = termites()?;
        for seed in seeds(GATHER_SEEDS) {
            let mut instance = instantiate(&model, &Values::new(), seed)?;
            let before = instance.metrics()?;
            instance.run(GATHER_TICKS)?;
            let after = instance.metrics()?;
            assert!(
                metric(&after, "clusters")? < metric(&before, "clusters")? * FEWER
                    && metric(&after, "meanPileSize")? > metric(&before, "meanPileSize")? * LARGER,
                "seed {seed}: {before:?} -> {after:?}"
            );
        }
        Ok(())
    }

    #[test]
    fn leaves_the_chips_in_a_few_large_piles_that_last() -> TestResult {
        // Judged over the seeds together, since the piles of one run merge and split from sample to sample.
        let model = termites()?;
        let (mut piles, mut larger) = (0.0, 0.0);
        for seed in seeds(SEEDS) {
            let mut instance = instantiate(&model, &Values::new(), seed)?;
            let before = instance.metrics()?;
            instance.run(LASTING_TICKS)?;
            for _ in 0..LASTING_SAMPLES {
                instance.run(TICKS)?;
                let after = instance.metrics()?;
                piles += metric(&after, "clusters")? / metric(&before, "clusters")?;
                larger += metric(&after, "meanPileSize")? / metric(&before, "meanPileSize")?;
            }
        }
        let samples = f64::from(SEEDS * LASTING_SAMPLES);
        assert!(piles / samples < A_FEW, "{} of the piles are left", piles / samples);
        assert!(larger / samples > LARGE, "they are {} times as large", larger / samples);
        Ok(())
    }

    #[test]
    fn neither_loses_nor_makes_a_chip_and_never_stacks_two_on_a_cell() -> TestResult {
        let model = termites()?;
        for seed in seeds(SEEDS) {
            let mut instance = instantiate(&model, &Values::new(), seed)?;
            let chips = metric(&instance.metrics()?, "chips")?;
            for tick in 0..TICKS {
                instance.step()?;
                let held = instance.world()?.total(TERMITE, CARRYING)?;
                let ground = instance.world()?.total(PATCH, CHIP)?;
                assert!(js::equal(held + ground, chips), "seed {seed} tick {tick}");
                for cell in 0..CELLS {
                    assert!(
                        instance.world()?.read(PATCH, cell, CHIP)? <= 1.0,
                        "seed {seed} tick {tick}"
                    );
                }
            }
        }
        Ok(())
    }

    #[test]
    fn holds_still_when_there_are_no_chips() -> TestResult {
        let mut instance = instantiate(&termites()?, &Values::new().with("density", 0.0), 1)?;
        instance.run(TICKS)?;
        let metrics = instance.metrics()?;
        for name in ["chips", "clusters", "meanPileSize"] {
            assert!(js::equal(metric(&metrics, name)?, 0.0), "{name}");
        }
        Ok(())
    }

    #[test]
    fn is_deterministic_and_resumes_from_a_snapshot_to_the_same_bytes() -> TestResult {
        let model = termites()?;
        let first = evaluate_model(&model, &Values::new(), 7, TICKS)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 7, TICKS)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 8, TICKS)?, first);
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(
                    &model,
                    termites_world_spec,
                    &Values::new(),
                    seed,
                    TICKS,
                    TICKS / 2
                )?,
                "seed {seed}"
            );
        }
        Ok(())
    }
}
