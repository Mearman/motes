//! Boids flock on a torus.
//!
//! Each sees the boids within a number of rings of cells and steers away from those that are too close, toward the mean velocity of those it sees and toward their centre. Polarisation near 1 means the flock moves as one.

use crate::cells_within::cells_within;
use crate::cubic::Neighbourhood;
use crate::error::{Error, Result};
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::math::hypot;
use crate::model::shared::{count, square_torus};
use crate::model::torus::{
    Point, group_sizes, mean_nearest_neighbour, wrap_coordinate, wrap_delta,
};
use crate::model::{
    AgentLayerSpec, LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance,
    PaletteName, define_model,
};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::world::{SpawnInit, SystemSpec, World, WorldSpec};
use std::sync::Arc;

const SIZE_MIN: f64 = 16.0;
const SIZE_MAX: f64 = 96.0;
const SIZE_DEFAULT: f64 = 24.0;
const COUNT_MIN: f64 = 2.0;
const COUNT_MAX: f64 = 400.0;
const COUNT_DEFAULT: f64 = 60.0;
const VISION_MAX: f64 = 6.0;
const VISION_DEFAULT: f64 = 3.0;
const SPEED_LIMIT_MIN: f64 = 0.05;
const SPEED_LIMIT_MAX: f64 = 2.0;
const SPEED_LIMIT_DEFAULT: f64 = 0.4;
const SEPARATION_DISTANCE_MIN: f64 = 0.5;
const SEPARATION_DISTANCE_MAX: f64 = 6.0;
const SEPARATION_DISTANCE_DEFAULT: f64 = 1.5;
const SEPARATION_DEFAULT: f64 = 0.4;
const ALIGNMENT_DEFAULT: f64 = 0.3;
const COHESION_DEFAULT: f64 = 0.1;
const BASELINE_TICKS: u64 = 100;
/// Separates the stream that scatters the initial boids from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0xf10c;

/// The kind of every boid.
pub const BOID: &str = "boid";
/// The categorical class boids are drawn in: bluish green, apart from the orange and purple of the velocity palette beneath them.
const BOID_CLASS: u32 = 2;

/// The values of the parameters of the flocking model.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FlockingParameters {
    /// The side of the torus, in cells.
    pub size: usize,
    /// The number of boids.
    pub count: usize,
    /// How many rings of cells around its own a boid sees.
    pub vision: usize,
    /// The largest speed a boid may have, in cells per tick.
    pub speed_limit: f64,
    /// Neighbours closer than this push a boid away.
    pub separation_distance: f64,
    /// The strength of the push away from close neighbours.
    pub separation: f64,
    /// The share of the difference to the neighbours' mean velocity removed each tick.
    pub alignment: f64,
    /// The strength of the pull toward the neighbours' centre.
    pub cohesion: f64,
}

/// Reads the flocking parameters out of the values a model is built with.
///
/// # Errors
///
/// [`Error::Range`] when a parameter is missing or a count is not whole.
pub fn flocking_parameters(values: &Values) -> Result<FlockingParameters> {
    Ok(FlockingParameters {
        alignment: values.number("alignment")?,
        cohesion: values.number("cohesion")?,
        count: count(values, "flocking", "count")?,
        separation: values.number("separation")?,
        separation_distance: values.number("separationDistance")?,
        size: count(values, "flocking", "size")?,
        speed_limit: values.number("speedLimit")?,
        vision: count(values, "flocking", "vision")?,
    })
}

fn limited(vx: f64, vy: f64, limit: f64) -> (f64, f64) {
    let speed = hypot(vx, vy);
    if speed > limit { ((vx / speed) * limit, (vy / speed) * limit) } else { (vx, vy) }
}

/// The world of a flock: boids with a position and a velocity on a torus, each steering by separation, alignment and cohesion with the boids it sees.
///
/// Every boid reads the state from the start of the tick, so the steering does not depend on the order of visit. The world has no boids yet; the model's build scatters them.
///
/// # Errors
///
/// As [`flocking_parameters`], and [`Error::InvalidSpec`] when the size is zero.
pub fn flocking_world_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let parameters = flocking_parameters(values)?;
    let FlockingParameters { size, speed_limit, vision, .. } = parameters;
    let side = js::usize_to_f64(size);
    let vision_float = js::usize_to_f64(vision);
    let space = Arc::new(square_torus(size, Neighbourhood::Moore)?);
    let steer = SystemSpec::synchronous("steer", BOID, move |mote| {
        let cell = mote
            .cell()?
            .ok_or_else(|| Error::OutOfRange("a boid has left the torus".to_owned()))?;
        let x = mote.get("x")?;
        let y = mote.get("y")?;
        let mut visible = 0.0;
        let (mut velocity_x, mut velocity_y) = (0.0, 0.0);
        let (mut offset_x, mut offset_y) = (0.0, 0.0);
        let (mut push_x, mut push_y) = (0.0, 0.0);
        let near_cells = cells_within(mote.space().topology(), cell, vision)?;
        for near in near_cells {
            for other in mote.occupants(BOID, near)? {
                if other == mote.slot() {
                    continue;
                }
                let dx = wrap_delta(mote.read(BOID, other, "x")? - x, side);
                let dy = wrap_delta(mote.read(BOID, other, "y")? - y, side);
                let distance = hypot(dx, dy);
                visible += 1.0;
                velocity_x += mote.read(BOID, other, "vx")?;
                velocity_y += mote.read(BOID, other, "vy")?;
                offset_x += dx;
                offset_y += dy;
                if distance > 0.0 && distance < parameters.separation_distance {
                    let push = (parameters.separation_distance - distance)
                        / (parameters.separation_distance * distance);
                    let (shift_x, shift_y) = (dx * push, dy * push);
                    push_x -= shift_x;
                    push_y -= shift_y;
                }
            }
        }
        let heading_a = mote.get("vx")?;
        let heading_b = mote.get("vy")?;
        let drive = parameters.separation * speed_limit;
        let mut steer_x = push_x * drive;
        let mut steer_y = push_y * drive;
        if visible > 0.0 {
            let align_x = parameters.alignment * (velocity_x / visible - heading_a);
            let align_y = parameters.alignment * (velocity_y / visible - heading_b);
            steer_x += align_x;
            steer_y += align_y;
            let pull = (parameters.cohesion * speed_limit) / (vision_float * visible);
            let pull_x = offset_x * pull;
            let pull_y = offset_y * pull;
            steer_x += pull_x;
            steer_y += pull_y;
        }
        let (vx, vy) = limited(heading_a + steer_x, heading_b + steer_y, speed_limit);
        let next_x = wrap_coordinate(x + vx, side);
        let next_y = wrap_coordinate(y + vy, side);
        mote.set("vx", vx)?;
        mote.set("vy", vy)?;
        mote.set("x", next_x)?;
        mote.set("y", next_y)?;
        mote.move_to(&[next_x, next_y])
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![
            KindSpec::free(BOID)
                .field("vx", FieldSpec::f64(0.0))
                .field("vy", FieldSpec::f64(0.0))
                .field("x", FieldSpec::f64(0.0))
                .field("y", FieldSpec::f64(0.0)),
        ],
        systems: vec![steer],
    })
}

fn boid_points(world: &mut World) -> Result<Vec<Point>> {
    let mut points = Vec::new();
    for slot in 0..world.count(BOID)? {
        points.push(Point { x: world.read(BOID, slot, "x")?, y: world.read(BOID, slot, "y")? });
    }
    Ok(points)
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let parameters = flocking_parameters(values)?;
    let FlockingParameters { size, speed_limit, vision, .. } = parameters;
    let side = js::usize_to_f64(size);
    let spec = flocking_world_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    for _ in 0..parameters.count {
        let x = scatter.next_float() * side;
        let y = scatter.next_float() * side;
        let doubled_x = scatter.next_float() * 2.0;
        let heading_x = (doubled_x - 1.0) * speed_limit;
        let doubled_y = scatter.next_float() * 2.0;
        let heading_y = (doubled_y - 1.0) * speed_limit;
        let (vx, vy) = limited(heading_x, heading_y, speed_limit);
        world.spawn(
            BOID,
            &SpawnInit::at(vec![x, y]).with("vx", vx).with("vy", vy).with("x", x).with("y", y),
        )?;
    }
    let layers = vec![LayerSpec {
        kind: BOID.to_owned(),
        field: "vx".to_owned(),
        label: "Horizontal velocity".to_owned(),
        palette: PaletteName::Diverging,
        range: LayerRange::Fixed([-speed_limit, speed_limit]),
    }];
    let link = js::usize_to_f64(vision);
    let agents = vec![AgentLayerSpec::class(BOID, "Boids", BOID_CLASS).heading(&["vx", "vy"])];
    Ok(ModelInstance::new(world, space, layers, agents, move |world| {
        let points = boid_points(world)?;
        let (mut heading_x, mut heading_y) = (0.0, 0.0);
        for slot in 0..points.len() {
            let vx = world.read(BOID, slot, "vx")?;
            let vy = world.read(BOID, slot, "vy")?;
            let magnitude = hypot(vx, vy);
            if magnitude > 0.0 {
                heading_x += vx / magnitude;
                heading_y += vy / magnitude;
            }
        }
        let polarisation = if points.is_empty() {
            0.0
        } else {
            hypot(heading_x, heading_y) / js::usize_to_f64(points.len())
        };
        Ok(Metrics::from([
            ("flocks".to_owned(), js::usize_to_f64(group_sizes(&points, side, link).len())),
            ("meanNearestNeighbour".to_owned(), mean_nearest_neighbour(&points, side)),
            ("polarisation".to_owned(), polarisation),
        ]))
    }))
}

/// The flocking model.
///
/// Parameters: `alignment`, `cohesion`, `separation` (the strengths of the three steering rules), `count` (boids), `separationDistance`, `size` (cells a side), `speedLimit` and `vision` (rings of cells a boid sees). Metrics: `flocks` (groups of boids linked within the vision), `meanNearestNeighbour` and `polarisation` (1 when every boid heads the same way).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn flocking() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "flocking".to_owned(),
        title: "Flocking".to_owned(),
        summary: "Boids flock on a torus by steering away from close neighbours, toward their mean velocity and toward their centre.".to_owned(),
        category: ModelCategory::Collective,
        parameters: ParameterSpace::new()
            .with("alignment", ParameterSpec::real(0.0, 1.0))
            .with("cohesion", ParameterSpec::real(0.0, 1.0))
            .with("count", ParameterSpec::integer(COUNT_MIN, COUNT_MAX))
            .with("separation", ParameterSpec::real(0.0, 1.0))
            .with(
                "separationDistance",
                ParameterSpec::real(SEPARATION_DISTANCE_MIN, SEPARATION_DISTANCE_MAX),
            )
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX))
            .with("speedLimit", ParameterSpec::real(SPEED_LIMIT_MIN, SPEED_LIMIT_MAX))
            .with("vision", ParameterSpec::integer(1.0, VISION_MAX)),
        defaults: Values::new()
            .with("alignment", ALIGNMENT_DEFAULT)
            .with("cohesion", COHESION_DEFAULT)
            .with("count", COUNT_DEFAULT)
            .with("separation", SEPARATION_DEFAULT)
            .with("separationDistance", SEPARATION_DISTANCE_DEFAULT)
            .with("size", SIZE_DEFAULT)
            .with("speedLimit", SPEED_LIMIT_DEFAULT)
            .with("vision", VISION_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::testing::{TestResult, metric, resumes_identically, seeds};
    use crate::model::{evaluate_model, instantiate, resolve_values};

    const SEEDS: u32 = 5;
    const TICKS: u64 = 100;
    const SIZE: f64 = 24.0;
    /// Over seeds 1 to 40 with alignment alone the polarisation after the run was at least 0.986, rising by at least 0.69.
    const POLARISED: f64 = 0.9;
    const RISE: f64 = 0.5;
    const CROWD: usize = 40;
    const CROWD_ORIGIN: f64 = 10.0;
    const CROWD_SIDE: f64 = 4.0;
    const SPREAD_TICKS: u64 = 40;
    const SPREAD_FACTOR: f64 = 1.5;
    const SPEED_TOLERANCE: f64 = 1e-9;

    fn weights(alignment: f64, cohesion: f64, separation: f64) -> Values {
        Values::new()
            .with("alignment", alignment)
            .with("cohesion", cohesion)
            .with("separation", separation)
    }

    #[test]
    fn aligns_a_random_start_when_only_alignment_acts_on_every_seed() -> TestResult {
        let model = flocking()?;
        for seed in seeds(SEEDS) {
            let mut instance = instantiate(&model, &weights(1.0, 0.0, 0.0), seed)?;
            let before = metric(&instance.metrics()?, "polarisation")?;
            instance.world.run(TICKS)?;
            let after = metric(&instance.metrics()?, "polarisation")?;
            assert!(after > POLARISED && after > before + RISE, "seed {seed}: {before} -> {after}");
        }
        Ok(())
    }

    fn crowd_spread(chosen: &Values, seed: u32) -> Result<f64> {
        let model = flocking()?;
        let resolved = resolve_values(
            &model,
            &chosen.clone().with("count", js::usize_to_f64(CROWD)).with("size", SIZE),
        )?;
        let mut world = World::new(flocking_world_spec(&resolved, seed)?)?;
        let mut scatter = Rng::new(seed);
        for _ in 0..CROWD {
            let offset_x = scatter.next_float() * CROWD_SIDE;
            let x = CROWD_ORIGIN + offset_x;
            let offset_y = scatter.next_float() * CROWD_SIDE;
            let y = CROWD_ORIGIN + offset_y;
            world.spawn(BOID, &SpawnInit::at(vec![x, y]).with("x", x).with("y", y))?;
        }
        let nearest = |world: &mut World| -> Result<f64> {
            Ok(mean_nearest_neighbour(&boid_points(world)?, SIZE))
        };
        let before = nearest(&mut world)?;
        world.run(SPREAD_TICKS)?;
        Ok(nearest(&mut world)? / before)
    }

    #[test]
    fn spreads_a_dense_start_when_only_separation_acts_and_not_when_nothing_acts() -> TestResult {
        for seed in seeds(SEEDS) {
            let ratio = crowd_spread(&weights(0.0, 0.0, 1.0), seed)?;
            assert!(ratio >= SPREAD_FACTOR, "seed {seed}: ratio {ratio}");
            let idle = crowd_spread(&weights(0.0, 0.0, 0.0), seed)?;
            assert!(js::equal(idle, 1.0), "seed {seed}: idle ratio {idle}");
        }
        Ok(())
    }

    #[test]
    fn never_exceeds_the_speed_limit_and_stays_on_the_torus() -> TestResult {
        let limit = 0.4;
        let model = flocking()?;
        for seed in seeds(SEEDS) {
            let values = Values::new().with("size", SIZE).with("speedLimit", limit);
            let mut instance = instantiate(&model, &values, seed)?;
            for tick in 0..TICKS {
                instance.world.step()?;
                for slot in 0..instance.world.count(BOID)? {
                    let x = instance.world.read(BOID, slot, "x")?;
                    let y = instance.world.read(BOID, slot, "y")?;
                    let speed = hypot(
                        instance.world.read(BOID, slot, "vx")?,
                        instance.world.read(BOID, slot, "vy")?,
                    );
                    let position = instance.world.position_of(BOID, slot)?;
                    let at = position.first().zip(position.get(1)).map(|(&px, &py)| (px, py));
                    assert!(
                        speed <= limit + SPEED_TOLERANCE,
                        "seed {seed} tick {tick} slot {slot}"
                    );
                    assert!(
                        (0.0..SIZE).contains(&x) && (0.0..SIZE).contains(&y),
                        "seed {seed} tick {tick}"
                    );
                    assert_eq!(at, Some((x, y)), "seed {seed} tick {tick} slot {slot}");
                }
            }
        }
        Ok(())
    }

    #[test]
    fn reports_finite_metrics() -> TestResult {
        let metrics = instantiate(&flocking()?, &Values::new(), 1)?.metrics()?;
        assert!(metrics.values().all(|value| value.is_finite()));
        let names: Vec<&str> = metrics.keys().map(String::as_str).collect();
        assert_eq!(names, ["flocks", "meanNearestNeighbour", "polarisation"]);
        Ok(())
    }

    #[test]
    fn is_deterministic_for_a_seed_and_varies_across_seeds() -> TestResult {
        let model = flocking()?;
        let first = evaluate_model(&model, &Values::new(), 7, TICKS)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 7, TICKS)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 8, TICKS)?, first);
        Ok(())
    }

    #[test]
    fn resumes_from_a_snapshot_to_exactly_the_bytes_of_an_uninterrupted_run() -> TestResult {
        let model = flocking()?;
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(
                    &model,
                    flocking_world_spec,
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
