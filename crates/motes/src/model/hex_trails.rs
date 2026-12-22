//! Hex trails: walkers wander a wrapped hexagonal lattice with their pens down, each drawing in its own colour of the palette.
//!
//! Each tick a walker may turn one of its six headings to its left or right, then steps to the centre of the adjacent hexagon along its heading and marks the cell it reaches as explored. Once a walker has drawn a trail of a fixed number of steps it clears what it drew and starts a new one, so the picture holds each walker's recent path rather than every path it has taken.
//!
//! A walker's position is never folded back onto the lattice: it steps in the plane the hexagons tile, so a step over a seam is one short stroke, which the engine splits at the seam, never a line across the whole lattice.

use crate::error::{Error, Result};
use crate::hex::{HexLattice, HexLatticeOptions};
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::model::shared::{count, layer, pick_cell};
use crate::model::{
    AgentLayerSpec, LayerRange, ModelCategory, ModelDefinition, ModelInstance, PaletteName,
    define_model,
};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::topology::coordinates;
use crate::world::{SpawnInit, SystemSpec, World, WorldSpec};
use std::sync::Arc;

#[cfg(test)]
mod tests;

/// The categorical class walkers are drawn in: sky blue.
const WALKER_CLASS: u32 = 1;
const SIZE_MIN: f64 = 4.0;
const SIZE_MAX: f64 = 96.0;
const SIZE_DEFAULT: f64 = 24.0;
const WALKERS_MAX: f64 = 200.0;
const WALKERS_DEFAULT: f64 = 12.0;
const TURN_DEFAULT: f64 = 0.25;
const TRAIL_MAX: f64 = 500.0;
const TRAIL_DEFAULT: f64 = 40.0;
const WIDTH_MIN: f64 = 0.05;
const WIDTH_DEFAULT: f64 = 0.5;
const BASELINE_TICKS: u64 = 200;
/// The headings of a hexagon's six neighbours, counted from east towards increasing y.
pub const HEADINGS: u32 = 6;
/// The distance between the centres of two hexagons side by side, the square root of three for hexagons of circumradius 1, and half of it, written out so the template document can hold the same numbers.
const ACROSS: f64 = 1.732_050_807_568_877_2;
const HALF_ACROSS: f64 = 0.866_025_403_784_438_6;
/// The distance between two rows of hexagons.
const DOWN: f64 = 1.5;
/// The step in the plane of each heading, to the centre of the adjacent hexagon: along the row, then round the hexagon.
const STEP_ACROSS: [f64; 6] =
    [ACROSS, HALF_ACROSS, -HALF_ACROSS, -ACROSS, -HALF_ACROSS, HALF_ACROSS];
const STEP_DOWN: [f64; 6] = [0.0, DOWN, DOWN, 0.0, -DOWN, -DOWN];
/// A turn of one heading to the left, and one to the right as five to the left, so the heading stays a whole number from 0 below six.
const LEFT: f64 = 1.0;
const RIGHT: f64 = 5.0;
/// The chance a turn is to the left.
const LEFT_CHANCE: f64 = 0.5;
/// The palette classes the walkers' pens cycle through, the categorical palette's.
pub const PEN_CLASSES: u64 = 8;
/// Separates the stream that places the walkers from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0x4e75_0017;

/// The kind of every hexagon.
pub const PATCH: &str = "patch";
/// Whether a walker has reached the hexagon: 1 once one has, 0 before.
pub const SEEN: &str = "seen";
/// The kind of a walker.
pub const WALKER: &str = "walker";
/// A walker's heading, a whole number from 0 below [`HEADINGS`].
pub const HEADING: &str = "heading";
/// The steps of a walker's current trail.
pub const STEPS: &str = "steps";

#[derive(Clone, Copy)]
struct Rules {
    turn: f64,
    trail: f64,
}

fn rules(values: &Values) -> Result<Rules> {
    Ok(Rules { turn: values.number("turn")?, trail: values.number("trail")? })
}

/// The step in the plane of a heading.
fn step_of(heading: f64) -> Result<(f64, f64)> {
    let index = js::exact_usize(heading)
        .ok_or_else(|| Error::OutOfRange(format!("{heading} is not a heading")))?;
    match (STEP_ACROSS.get(index), STEP_DOWN.get(index)) {
        (Some(&across), Some(&down)) => Ok((across, down)),
        _ => Err(Error::OutOfRange(format!("{heading} is not a heading"))),
    }
}

/// The lattice of a side: `size` columns and `size` rows, both wrapped.
fn lattice(values: &Values) -> Result<HexLattice> {
    let side = js::usize_to_cell(count(values, "hex-trails", "size")?)?;
    HexLattice::new(HexLatticeOptions { columns: side, rows: side, wrap_q: true, wrap_r: true })
}

/// The world of a hex trails model with the values' parameters: every hexagon unexplored and no walker yet.
///
/// It is what [`World::restore`] rebuilds a saved run from. The walkers and their pens are placed by the model's build, after the world exists.
///
/// # Errors
///
/// [`Error::Range`] when a parameter is missing or `size` is not a whole number of cells; [`Error::InvalidSpec`] when it is zero.
pub fn hex_trails_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let space = Arc::new(lattice(values)?);
    let rules = rules(values)?;
    let walk = SystemSpec::sequential("walk", WALKER, move |mote| {
        let mut heading = mote.get(HEADING)?;
        if mote.rng().next_float() < rules.turn {
            let turn = if mote.rng().next_float() < LEFT_CHANCE { LEFT } else { RIGHT };
            heading = (heading + turn) % f64::from(HEADINGS);
        }
        let (across, down) = step_of(heading)?;
        let [x, y] = coordinates::<2>(&mote.position()?)?;
        mote.move_to(&[x + across, y + down])?;
        let here =
            mote.cell()?.ok_or_else(|| Error::OutOfRange("a walker left the world".to_owned()))?;
        mote.write(PATCH, here, SEEN, 1.0)?;
        let steps = mote.get(STEPS)? + 1.0;
        if steps >= rules.trail {
            mote.clear_drawing()?;
            mote.set(STEPS, 0.0)?;
        } else {
            mote.set(STEPS, steps)?;
        }
        mote.set(HEADING, heading)
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![
            KindSpec::anchored(PATCH).field(SEEN, FieldSpec::u8(0.0)),
            KindSpec::free(WALKER)
                .field(HEADING, FieldSpec::f64(0.0))
                .field(STEPS, FieldSpec::f64(0.0)),
        ],
        systems: vec![walk],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = hex_trails_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let width = values.number("width")?;
    let cells = space.cell_count();
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    for walker in 0..js::usize_to_cell(count(values, "hex-trails", "walkers")?)? {
        let cell = pick_cell(&mut scatter, cells)?;
        let heading = f64::from(scatter.next_int(HEADINGS)?);
        world.spawn(WALKER, &SpawnInit::at(space.centre_of(cell)?).with(HEADING, heading))?;
        // No walker is removed while the setup runs, so the walker spawned n-th is in slot n.
        let colour = u32::try_from(walker % PEN_CLASSES)
            .map_err(|_| Error::OutOfRange(format!("no pen colour for walker {walker}")))?;
        world.pen_down(WALKER, walker)?;
        world.set_pen_colour(WALKER, walker, colour)?;
        world.set_pen_width(WALKER, walker, width)?;
    }
    let layers =
        vec![layer(PATCH, SEEN, "Explored", PaletteName::Binary, LayerRange::Fixed([0.0, 1.0]))];
    let agents = vec![AgentLayerSpec::class(WALKER, "Walkers", WALKER_CLASS)];
    Ok(ModelInstance::new(world, space, layers, agents, |world| {
        Ok(Metrics::from([
            ("explored".to_owned(), world.total(PATCH, SEEN)?),
            ("trail".to_owned(), world.total(WALKER, STEPS)?),
        ]))
    }))
}

/// The hex trails model.
///
/// Parameters: `size` (the columns and the rows of the wrapped hexagonal lattice), `walkers`, `turn` (the chance a tick that a walker turns one heading to its left or right, either equally likely), `trail` (the steps a walker draws before it clears its trail and starts a new one) and `width` (the width of every pen, in units of the plane, where neighbouring centres are the square root of three apart). Metrics: `explored` (hexagons a walker has reached) and `trail` (the steps of every walker's current trail, added up).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
///
/// ```
/// use motes::model::{evaluate_model, hex_trails::hex_trails};
/// use motes::search::parameter::Values;
/// let metrics = evaluate_model(&hex_trails()?, &Values::new(), 1, 10)?;
/// assert!(metrics["explored"] > 0.0);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn hex_trails() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "hex-trails".to_owned(),
        title: "Hex trails".to_owned(),
        summary: "Walkers wander a hexagonal lattice with their pens down, each drawing its recent path in its own colour until it clears it and starts again.".to_owned(),
        category: ModelCategory::Showcase,
        parameters: ParameterSpace::new()
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX))
            .with("walkers", ParameterSpec::integer(1.0, WALKERS_MAX))
            .with("turn", ParameterSpec::real(0.0, 1.0))
            .with("trail", ParameterSpec::integer(1.0, TRAIL_MAX))
            .with("width", ParameterSpec::real(WIDTH_MIN, 1.0)),
        defaults: Values::new()
            .with("size", SIZE_DEFAULT)
            .with("walkers", WALKERS_DEFAULT)
            .with("turn", TURN_DEFAULT)
            .with("trail", TRAIL_DEFAULT)
            .with("width", WIDTH_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}
