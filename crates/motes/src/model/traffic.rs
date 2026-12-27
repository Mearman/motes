//! The Nagel-Schreckenberg model of a single lane of traffic on a ring road.
//!
//! Cars accelerate, brake to the gap ahead and slow at random, so jams form and drift backwards. Flow rises with density up to a critical density and falls beyond it.

use crate::cubic::{Axis, CubicLattice, Neighbourhood};
use crate::error::Result;
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::model::shared::count;
use crate::model::{
    LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance, PaletteName, define_model,
};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::topology::CellId;
use crate::world::{SystemSpec, World, WorldSpec};
use std::sync::Arc;

const LENGTH_MIN: f64 = 20.0;
const LENGTH_MAX: f64 = 1000.0;
const LENGTH_DEFAULT: f64 = 100.0;
const DENSITY_DEFAULT: f64 = 0.38;
const SPEED_MAX: f64 = 10.0;
const SPEED_DEFAULT: f64 = 5.0;
const SLOWDOWN_DEFAULT: f64 = 0.3;
const BASELINE_TICKS: u64 = 100;
/// Separates the stream that places the initial cars from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0x7aff;

/// The kind of every cell of the ring road.
pub const ROAD: &str = "road";
/// The positive label of the car in a cell, 0 for none.
pub const LABEL: &str = "label";
/// The pace of the car in a cell, in cells per tick.
pub const SPEED: &str = "pace";

/// The values of the parameters of the traffic model.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TrafficParameters {
    /// The number of cells of the ring road.
    pub length: usize,
    /// The share of cells that hold a car at the start.
    pub density: f64,
    /// The fastest a car goes, in cells per tick.
    pub max_speed: usize,
    /// The probability that a moving car slows by one cell per tick.
    pub slowdown: f64,
}

/// Reads the traffic parameters out of the values a model is built with.
///
/// # Errors
///
/// [`crate::Error::Range`] when a parameter is missing or a count is not whole.
pub fn traffic_parameters(values: &Values) -> Result<TrafficParameters> {
    Ok(TrafficParameters {
        density: values.number("density")?,
        length: count(values, "traffic", "length")?,
        max_speed: count(values, "traffic", "maxSpeed")?,
        slowdown: values.number("slowdown")?,
    })
}

/// The world of the Nagel-Schreckenberg ring road with an empty road.
///
/// Each cell holds a car, identified by a positive label, or nothing. A first synchronous pass lets each car accelerate, brake to the gap ahead and slow at random from the state at the start of the tick; a second moves every car by its new pace, each cell gathering the car that lands in it.
///
/// # Errors
///
/// As [`traffic_parameters`], and [`crate::Error::InvalidSpec`] when the length is zero.
pub fn traffic_world_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let TrafficParameters { length, max_speed, slowdown, .. } = traffic_parameters(values)?;
    let road_len = js::usize_to_cell(length)?;
    let max_speed_u64 = js::usize_to_cell(max_speed)?;
    let space = Arc::new(CubicLattice::new(&[Axis::wrapped(road_len)], Neighbourhood::VonNeumann)?);
    let top_speed = js::usize_to_f64(max_speed);
    let drive = SystemSpec::synchronous("drive", ROAD, move |mote| {
        if js::equal(mote.get(LABEL)?, 0.0) {
            return Ok(());
        }
        let mut pace = js::min(mote.get(SPEED)? + 1.0, top_speed);
        let slot = mote.slot();
        for ahead in 1..=max_speed_u64 {
            if mote.read(ROAD, (slot + ahead) % road_len, LABEL)? > 0.0 {
                pace = js::u64_to_f64(ahead) - 1.0;
                break;
            }
        }
        if pace > 0.0 && mote.rng().next_float() < slowdown {
            pace -= 1.0;
        }
        mote.set(SPEED, pace)
    });
    let advance = SystemSpec::synchronous("move", ROAD, move |mote| {
        let mut label = 0.0;
        let mut pace = 0.0;
        for back in 0..=max_speed_u64 {
            let source = (mote.slot() + road_len - back) % road_len;
            let arriving = mote.read(ROAD, source, SPEED)?;
            if mote.read(ROAD, source, LABEL)? > 0.0 && js::equal(arriving, js::u64_to_f64(back)) {
                label = mote.read(ROAD, source, LABEL)?;
                pace = arriving;
                break;
            }
        }
        mote.set(LABEL, label)?;
        mote.set(SPEED, pace)
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![
            KindSpec::anchored(ROAD)
                .field(LABEL, FieldSpec::i32(0.0))
                .field(SPEED, FieldSpec::i32(0.0)),
        ],
        systems: vec![drive, advance],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let TrafficParameters { density, length, max_speed, .. } = traffic_parameters(values)?;
    let spec = traffic_world_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let road_len = js::usize_to_cell(length)?;
    let mut cells: Vec<CellId> = (0..road_len).collect();
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    let cars = js::exact_usize(js::round(density * js::usize_to_f64(length))).ok_or_else(|| {
        crate::Error::Range(format!("traffic.density: {density} gives no car count"))
    })?;
    // A partial Fisher-Yates shuffle picks `cars` distinct cells.
    for index in 0..cars {
        let remaining = u32::try_from(length - index)
            .map_err(|_| crate::Error::Range(format!("traffic.length: {length} is too long")))?;
        let offset = usize::try_from(scatter.next_int(remaining)?)
            .map_err(|_| crate::Error::Range("a pick is not a cell".to_owned()))?;
        cells.swap(index, index + offset);
    }
    let mut occupied: Vec<CellId> = cells.into_iter().take(cars).collect();
    occupied.sort_unstable();
    for (rank, cell) in occupied.into_iter().enumerate() {
        world.write(ROAD, cell, LABEL, js::usize_to_f64(rank + 1))?;
    }
    let layers = vec![
        LayerSpec {
            kind: ROAD.to_owned(),
            field: SPEED.to_owned(),
            label: "Speed".to_owned(),
            palette: PaletteName::Sequential,
            range: LayerRange::Fixed([0.0, js::usize_to_f64(max_speed)]),
        },
        LayerSpec {
            kind: ROAD.to_owned(),
            field: LABEL.to_owned(),
            label: "Car".to_owned(),
            palette: PaletteName::Categorical,
            range: LayerRange::Auto,
        },
    ];
    let road = js::usize_to_f64(length);
    Ok(ModelInstance::new(world, space, layers, Vec::new(), move |world| {
        let mut present = 0.0;
        let mut stopped = 0.0;
        let mut total = 0.0;
        for cell in 0..road_len {
            if world.read(ROAD, cell, LABEL)? > 0.0 {
                present += 1.0;
                let pace = world.read(ROAD, cell, SPEED)?;
                total += pace;
                stopped += if js::equal(pace, 0.0) { 1.0 } else { 0.0 };
            }
        }
        Ok(Metrics::from([
            ("cars".to_owned(), present),
            ("flow".to_owned(), total / road),
            ("jams".to_owned(), stopped),
            ("meanSpeed".to_owned(), if js::equal(present, 0.0) { 0.0 } else { total / present }),
        ]))
    }))
}

/// The traffic model.
///
/// Parameters: `density` (the share of cells holding a car), `length` (cells of the ring), `maxSpeed` (cells per tick) and `slowdown` (the chance a moving car slows). Metrics: `cars`, `flow` (cars passing a point per tick), `jams` (stopped cars) and `meanSpeed`.
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn traffic() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "traffic".to_owned(),
        title: "Traffic".to_owned(),
        summary: "The Nagel-Schreckenberg model of cars on a ring road: acceleration, braking to the gap and random slowdown produce jams that drift backwards.".to_owned(),
        category: ModelCategory::Collective,
        parameters: ParameterSpace::new()
            .with("density", ParameterSpec::real(0.0, 1.0))
            .with("length", ParameterSpec::integer(LENGTH_MIN, LENGTH_MAX))
            .with("maxSpeed", ParameterSpec::integer(1.0, SPEED_MAX))
            .with("slowdown", ParameterSpec::real(0.0, 1.0)),
        defaults: Values::new()
            .with("density", DENSITY_DEFAULT)
            .with("length", LENGTH_DEFAULT)
            .with("maxSpeed", SPEED_DEFAULT)
            .with("slowdown", SLOWDOWN_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::shared::at;
    use crate::model::testing::{TestResult, metric, resumes_identically, seeds};
    use crate::model::{evaluate_model, instantiate};

    const SEEDS: u32 = 5;
    const WARM_UP: u64 = 200;
    const AVERAGED: u64 = 50;
    const LOW_DENSITY: f64 = 0.05;
    const CRITICAL_DENSITY: f64 = 0.12;
    const HIGH_DENSITY: f64 = 0.6;
    const MAX_SPEED: f64 = 5.0;
    const RING: usize = 60;
    const SLOWDOWN: f64 = 0.3;
    /// Averaged over seeds 1 to 5 the flow was 0.235 at density 0.05, 0.538 at 0.12 and 0.313 at 0.6, so the rise is 2.3 and the fall 0.58; the bounds sit between those ratios and 1.
    const RISE: f64 = 1.5;
    const FALL: f64 = 0.7;
    /// Over seeds 1 to 40 at density 0.05 and slowdown 0.5 the mean speed after warm-up was at most 4.8 against the limit of 5, so a car held to the limit is told from a slowed one with this margin.
    const MARGIN: f64 = 0.1;
    const RING_DENSITY: f64 = 0.3;
    const RING_TICKS: u64 = 80;

    fn average_flow(density: f64, slowdown: f64) -> Result<f64> {
        let model = traffic()?;
        let values = Values::new().with("density", density).with("slowdown", slowdown);
        let mut total = 0.0;
        for seed in seeds(SEEDS) {
            let mut instance = instantiate(&model, &values, seed)?;
            instance.run(WARM_UP)?;
            for _ in 0..AVERAGED {
                instance.step()?;
                total += metric(&instance.metrics()?, "flow")?;
            }
        }
        Ok(total / (f64::from(SEEDS) * js::u64_to_f64(AVERAGED)))
    }

    fn labels_around(instance: &ModelInstance) -> Result<Vec<f64>> {
        let world = instance.world()?;
        let mut found = Vec::new();
        for cell in 0..instance.space.cell_count() {
            let label = world.read(ROAD, cell, LABEL)?;
            if label > 0.0 {
                found.push(label);
            }
        }
        Ok(found)
    }

    fn ring(density: f64, slowdown: Option<f64>, seed: u32) -> Result<ModelInstance> {
        let mut values = Values::new().with("density", density);
        if let Some(slowdown) = slowdown {
            values.insert("slowdown", slowdown);
        }
        instantiate(&traffic()?, &values, seed)
    }

    #[test]
    fn traces_the_fundamental_diagram_flow_rises_with_density_then_falls() -> TestResult {
        let low = average_flow(LOW_DENSITY, SLOWDOWN)?;
        let critical = average_flow(CRITICAL_DENSITY, SLOWDOWN)?;
        let high = average_flow(HIGH_DENSITY, SLOWDOWN)?;
        assert!(critical > low * RISE, "low {low}, critical {critical}");
        assert!(high < critical * FALL, "critical {critical}, high {high}");
        Ok(())
    }

    #[test]
    fn has_no_jams_without_random_slowdown_at_low_density() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = ring(LOW_DENSITY, Some(0.0), seed)?;
            instance.run(WARM_UP)?;
            assert!(js::equal(metric(&instance.metrics()?, "jams")?, 0.0), "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn lets_cars_reach_the_speed_limit_on_an_open_road_only_without_random_slowdown() -> TestResult
    {
        for seed in seeds(SEEDS) {
            let mut free = ring(LOW_DENSITY, Some(0.0), seed)?;
            free.run(WARM_UP)?;
            assert!(js::equal(metric(&free.metrics()?, "meanSpeed")?, MAX_SPEED), "seed {seed}");
            let mut slowed = ring(LOW_DENSITY, Some(0.5), seed)?;
            slowed.run(WARM_UP)?;
            let mean = metric(&slowed.metrics()?, "meanSpeed")?;
            assert!(mean <= MAX_SPEED - MARGIN, "seed {seed}: {mean}");
        }
        Ok(())
    }

    #[test]
    fn makes_jams_at_high_density() -> TestResult {
        let mut instance = ring(HIGH_DENSITY, None, 1)?;
        instance.run(WARM_UP)?;
        assert!(metric(&instance.metrics()?, "jams")? > 0.0);
        Ok(())
    }

    #[test]
    fn keeps_every_car_in_the_same_order_one_to_a_cell() -> TestResult {
        let model = traffic()?;
        for seed in seeds(SEEDS) {
            let values =
                Values::new().with("density", RING_DENSITY).with("length", js::usize_to_f64(RING));
            let mut instance = instantiate(&model, &values, seed)?;
            let cars = metric(&instance.metrics()?, "cars")?;
            for tick in 0..RING_TICKS {
                instance.step()?;
                let labels = labels_around(&instance)?;
                assert!(js::equal(js::usize_to_f64(labels.len()), cars), "seed {seed} tick {tick}");
                for (index, &label) in labels.iter().enumerate() {
                    let next = at(&labels, (index + 1) % labels.len(), "labels")?;
                    assert!(js::equal(next, label % cars + 1.0), "seed {seed} tick {tick}");
                }
            }
        }
        Ok(())
    }

    #[test]
    fn reports_cars_flow_jams_and_mean_speed_consistently() -> TestResult {
        let values =
            Values::new().with("density", RING_DENSITY).with("length", js::usize_to_f64(RING));
        let mut instance = instantiate(&traffic()?, &values, 1)?;
        instance.run(RING_TICKS)?;
        let metrics = instance.metrics()?;
        let cars = metric(&metrics, "cars")?;
        assert!(js::equal(cars, js::round(RING_DENSITY * js::usize_to_f64(RING))));
        let expected_flow = cars * metric(&metrics, "meanSpeed")? / js::usize_to_f64(RING);
        assert!((metric(&metrics, "flow")? - expected_flow).abs() < 1e-12);
        assert!(metric(&metrics, "jams")? <= cars);
        Ok(())
    }

    #[test]
    fn is_deterministic_and_resumes_from_a_snapshot_to_the_same_bytes() -> TestResult {
        let model = traffic()?;
        let first = evaluate_model(&model, &Values::new(), 7, WARM_UP)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 7, WARM_UP)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 8, WARM_UP)?, first);
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(
                    &model,
                    traffic_world_spec,
                    &Values::new(),
                    seed,
                    WARM_UP,
                    WARM_UP / 2
                )?,
                "seed {seed}"
            );
        }
        Ok(())
    }
}
