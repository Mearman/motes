//! Soft spheres in a wrapped continuous space of one to four dimensions.
//!
//! Each sphere finds the spheres within its radius through the space's radius query, pushes away from those it overlaps in proportion to the overlap, jitters a little and passes a share of its energy to each sphere it touches, so the energy evens out across clusters while its total is conserved exactly.

use crate::continuous::{ContinuousAxis, ContinuousSpace};
use crate::error::Result;
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::model::shared::{at, count};
use crate::model::torus::wrap_delta;
use crate::model::{
    AgentLayerSpec, LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance,
    PaletteName, define_model,
};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::transfer::DEFAULT_QUANTUM;
use crate::world::{SpawnInit, SystemSpec, World, WorldSpec};
use std::sync::Arc;

const COUNT_MIN: f64 = 2.0;
const COUNT_MAX: f64 = 300.0;
const COUNT_DEFAULT: f64 = 60.0;
const DIMENSIONS_MAX: f64 = 4.0;
const DIMENSIONS_DEFAULT: f64 = 2.0;
const EXCHANGE_DEFAULT: f64 = 0.2;
const JITTER_DEFAULT: f64 = 0.1;
const RADIUS_MIN: f64 = 1.0;
const RADIUS_MAX: f64 = 4.0;
const RADIUS_DEFAULT: f64 = 1.5;
const SIZE_MIN: f64 = 8.0;
const SIZE_MAX: f64 = 32.0;
const SIZE_DEFAULT: f64 = 12.0;
const STIFFNESS_DEFAULT: f64 = 0.5;
const BASELINE_TICKS: u64 = 100;
/// Separates the stream that scatters the spheres and gives them their energy from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0x5f4e;
/// A sphere starts with a whole number of units of energy below this.
const ENERGY_LEVELS: f64 = 10.0;

/// The kind of every sphere.
pub const PARTICLE: &str = "particle";
/// The conserved energy the spheres share.
pub const ENERGY: &str = "energy";

/// The values of the parameters of the particles model.
#[derive(Debug, Clone, Copy, PartialEq)]
struct ParticlesParameters {
    count: usize,
    dimensions: usize,
    exchange: f64,
    jitter: f64,
    radius: f64,
    size: f64,
    stiffness: f64,
}

fn parameters(values: &Values) -> Result<ParticlesParameters> {
    Ok(ParticlesParameters {
        count: count(values, "particles", "count")?,
        dimensions: count(values, "particles", "dimensions")?,
        exchange: values.number("exchange")?,
        jitter: values.number("jitter")?,
        radius: values.number("radius")?,
        size: values.number("size")?,
        stiffness: values.number("stiffness")?,
    })
}

/// The world of the spheres: a wrapped continuous space of `dimensions` axes each `size` long, binned at the radius, and one synchronous rule.
///
/// Every sphere reads the positions and energy from the start of the tick. It lists the spheres within the radius, then for each other one, in slot order, asks to pass it `exchange` times its energy over the number of the others, and where the two overlap pushes away along their wrapped difference by `stiffness` times the overlap over the distance. It then moves by the push and a jitter of up to `jitter` along each axis, drawn axis by axis from the world's stream. The world has no spheres yet; the model's build scatters them.
///
/// # Errors
///
/// [`crate::Error::Range`] when a parameter is missing or a count is not whole, and [`crate::Error::InvalidSpec`] for a space the engine refuses.
pub fn particles_world_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let ParticlesParameters { dimensions, exchange, jitter, radius, size, stiffness, .. } =
        parameters(values)?;
    let space =
        Arc::new(ContinuousSpace::new(&vec![ContinuousAxis::wrapped(size); dimensions], radius)?);
    let share = SystemSpec::synchronous("share", PARTICLE, move |mote| {
        let here = mote.position()?;
        let touching = mote.within_radius(PARTICLE, &here, radius)?;
        let others = js::usize_to_f64(touching.len()) - 1.0;
        let energy = mote.get(ENERGY)?;
        let mut shift = vec![0.0; dimensions];
        for other in touching {
            if other == mote.slot() {
                continue;
            }
            let there = mote.position_of(PARTICLE, other)?;
            let mut deltas = Vec::with_capacity(dimensions);
            let mut squared = 0.0;
            for axis in 0..dimensions {
                let delta = wrap_delta(
                    at(&there, axis, "a coordinate")? - at(&here, axis, "a coordinate")?,
                    size,
                );
                deltas.push(delta);
                // Squared and added in two roundings, never fused, as the document's arithmetic is.
                let square = delta * delta;
                squared += square;
            }
            let amount = exchange * energy / others;
            mote.transfer(ENERGY, mote.slot(), other, amount)?;
            if squared > 0.0 {
                let distance = squared.sqrt();
                let push = stiffness * (radius - distance) / distance;
                for (axis_shift, delta) in shift.iter_mut().zip(&deltas) {
                    let moved = delta * push;
                    *axis_shift -= moved;
                }
            }
        }
        let mut next = Vec::with_capacity(dimensions);
        for axis in 0..dimensions {
            // Doubled and shifted in two roundings, never fused, as the document's arithmetic is.
            let doubled = mote.rng().next_float() * 2.0;
            let drawn = doubled - 1.0;
            let wobble = drawn * jitter;
            next.push(at(&here, axis, "a coordinate")? + at(&shift, axis, "a shift")? + wobble);
        }
        mote.move_to(&next)
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![
            KindSpec::free(PARTICLE).field(ENERGY, FieldSpec::f64(0.0).conserved(DEFAULT_QUANTUM)),
        ],
        systems: vec![share],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let ParticlesParameters { count, dimensions, radius, size, .. } = parameters(values)?;
    let spec = particles_world_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    for _ in 0..count {
        let mut point = Vec::with_capacity(dimensions);
        for _ in 0..dimensions {
            point.push(scatter.next_float() * size);
        }
        world.spawn(PARTICLE, &SpawnInit::at(point))?;
    }
    for slot in world.living_slots(PARTICLE)? {
        let level = (scatter.next_float() * ENERGY_LEVELS).floor();
        world.write(PARTICLE, slot, ENERGY, level)?;
    }
    let range = LayerRange::Fixed([0.0, ENERGY_LEVELS - 1.0]);
    let layers = vec![LayerSpec {
        kind: PARTICLE.to_owned(),
        field: ENERGY.to_owned(),
        label: "Energy".to_owned(),
        palette: PaletteName::Sequential,
        range,
    }];
    let agents =
        vec![AgentLayerSpec::field(PARTICLE, "Particles", ENERGY, PaletteName::Sequential, range)];
    Ok(ModelInstance::new(world, space, layers, agents, move |world: &mut World| {
        measure(world, radius)
    }))
}

/// The total energy, the ordered pairs of spheres within the radius of each other, and the variance of the energy over the spheres, each folded in slot order.
fn measure(world: &World, radius: f64) -> Result<Metrics> {
    let slots = world.living_slots(PARTICLE)?;
    let total = world.total(PARTICLE, ENERGY)?;
    let mut contacts = 0.0;
    for &slot in &slots {
        let here = world.position_of(PARTICLE, slot)?;
        let found = world.within_radius(PARTICLE, &here, radius)?;
        contacts += js::usize_to_f64(found.len()) - 1.0;
    }
    let spheres = js::usize_to_f64(slots.len());
    let mean = total / spheres;
    let mut squares = 0.0;
    for &slot in &slots {
        let difference = world.read(PARTICLE, slot, ENERGY)? - mean;
        let square = difference * difference;
        squares += square;
    }
    Ok(Metrics::from([
        ("contacts".to_owned(), contacts),
        ("energy".to_owned(), total),
        ("spread".to_owned(), squares / spheres),
    ]))
}

/// The particles model.
///
/// Parameters: `count` (spheres), `dimensions` (1 to 4), `exchange` (the share of its energy a sphere passes to the spheres it touches each tick), `jitter` (the largest random step along an axis), `radius` (the reach of a sphere, which is also the side of the space's bins), `size` (the extent of every axis) and `stiffness` (how hard overlapping spheres push apart). Metrics: `contacts` (ordered pairs of spheres within the radius), `energy` (the conserved total) and `spread` (the variance of the energy over the spheres).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn particles() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "particles".to_owned(),
        title: "Particles".to_owned(),
        summary: "Soft spheres in a wrapped space of one to four dimensions push apart where they overlap and share a conserved energy with the spheres within their radius.".to_owned(),
        category: ModelCategory::Showcase,
        parameters: ParameterSpace::new()
            .with("count", ParameterSpec::integer(COUNT_MIN, COUNT_MAX))
            .with("dimensions", ParameterSpec::integer(1.0, DIMENSIONS_MAX))
            .with("exchange", ParameterSpec::real(0.0, 1.0))
            .with("jitter", ParameterSpec::real(0.0, 1.0))
            .with("radius", ParameterSpec::real(RADIUS_MIN, RADIUS_MAX))
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX))
            .with("stiffness", ParameterSpec::real(0.0, 1.0)),
        defaults: Values::new()
            .with("count", COUNT_DEFAULT)
            .with("dimensions", DIMENSIONS_DEFAULT)
            .with("exchange", EXCHANGE_DEFAULT)
            .with("jitter", JITTER_DEFAULT)
            .with("radius", RADIUS_DEFAULT)
            .with("size", SIZE_DEFAULT)
            .with("stiffness", STIFFNESS_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}
