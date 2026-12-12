//! A planet on a geodesic sphere, where systems of different speeds act on one conserved ledger of water and matter, and organisms with heritable genes live on, and return to, the soil.
//!
//! Three systems run at three rates: tectonics (slowest) lifts the flagged cells by drawing rock from their lowest neighbour; weather (medium) evaporates, rains, and moves water downhill carrying the sediment it has eroded; life (every tick) lets each organism feed on the soil of its cell, pay its upkeep back into that soil, reproduce into a free neighbouring cell with mutated genes, or die and return everything it holds. Every quantity is a whole number of units moved between pools, so nothing is created or lost: [`water_total`] and [`matter_total`] are the same at every tick.
//!
//! An organism's three genes interact: appetite sets how much it takes from the soil and, quadratically, what holding that appetite costs; thrift divides that cost, lengthens life and raises the biomass needed to reproduce; investment sets how much of its biomass a child receives. Which appetite pays therefore depends on the thrift beside it and on the model's `harshness`.

use crate::error::{Error, Result};
use crate::geodesic::GeodesicSphere;
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::model::shared::count;
use crate::model::{
    AgentLayerSpec, LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance,
    PaletteName, define_model,
};
use crate::noise::{FractalOptions, fractal_noise};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::topology::Space;
use crate::world::{Pass, SpawnInit, SystemSpec, World, WorldSpec};
use std::sync::Arc;

const FREQUENCY_MIN: f64 = 2.0;
const FREQUENCY_MAX: f64 = 16.0;
const FREQUENCY_DEFAULT: f64 = 6.0;
const ORGANISMS_MAX: f64 = 400.0;
const ORGANISMS_DEFAULT: f64 = 60.0;
const SOIL_MAX: f64 = 16.0;
const SOIL_DEFAULT: f64 = 12.0;
const UPLIFT_MAX: f64 = 4.0;
const UPLIFT_DEFAULT: f64 = 1.0;
const EVAPORATION_MAX: f64 = 8.0;
const EVAPORATION_DEFAULT: f64 = 1.0;
const HARSHNESS_MIN: f64 = 1.0;
const HARSHNESS_MAX: f64 = 8.0;
const HARSHNESS_DEFAULT: f64 = 2.0;
const MUTATION_DEFAULT: f64 = 0.1;
const BASELINE_TICKS: u64 = 200;
/// Separates the streams that shape the planet and place its organisms from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0x9a1e;
/// Separates the noise that lays out the continents from the noise that flags the cells tectonics lifts.
const TECTONIC_SALT: u32 = 0x7ec7;

/// Ticks between runs of the tectonic system.
pub const TECTONICS_PERIOD: u64 = 16;
/// Ticks between runs of the weather system.
pub const WEATHER_PERIOD: u64 = 4;
/// Ticks between runs of the life system.
pub const LIFE_PERIOD: u64 = 1;
/// The largest value of a gene.
pub const GENE_MAX: f64 = 15.0;
/// Water a cell keeps rather than shed downhill: soil moisture.
const RETENTION: f64 = 2.0;
/// Rock a flow detaches per unit of water, as a fraction `1 / EROSION_DENOMINATOR`.
const EROSION_DENOMINATOR: f64 = 8.0;
/// The surface height at which half of the vapour over a cell rains out.
const RAIN_HEIGHT: f64 = 200.0;
/// Rock below which a cell can be neither eroded nor drawn on by tectonics.
const ROCK_FLOOR: f64 = 8.0;
const BASE_ROCK: f64 = 100.0;
const ROCK_RANGE: f64 = 300.0;
const BASE_SEDIMENT: f64 = 2.0;
/// Biomass an organism starts with when the model scatters it.
const START_BIOMASS: f64 = 8.0;
/// Noise value above which tectonics lifts a cell.
const UPLIFT_THRESHOLD: f64 = 0.65;
/// The noise frequency of the continents, in features per radius of the sphere.
const CONTINENT_SCALE: f64 = 2.5;
const OCTAVES: u32 = 4;

/// The kind every cell of the sphere belongs to.
pub const CELL: &str = "cell";
/// The kind of the organisms.
pub const ORGANISM: &str = "organism";
/// Rock of a cell, in units: what tectonics moves and erosion wears.
pub const ROCK: &str = "rock";
/// Sediment of a cell, in units: eroded rock carried by water.
pub const SEDIMENT: &str = "sediment";
/// The soil pool of a cell, in units: what organisms feed on and return to.
pub const SOIL: &str = "soil";
/// Surface water of a cell, in units.
pub const WATER: &str = "water";
/// Water vapour over a cell, in units.
pub const VAPOUR: &str = "vapour";
/// 1 for a cell tectonics lifts, 0 otherwise.
pub const UPLIFT: &str = "uplift";
/// The cell vapour drifts to, one step downwind of this one.
pub const DOWNWIND: &str = "downwind";
/// The total water that has left this cell downhill.
pub const FLUX_OUT: &str = "flux_out";
/// The total water that has arrived in this cell from downhill-flowing neighbours.
pub const FLUX_IN: &str = "flux_in";
/// The appetite gene of the organism in the cell, 0 for none, refreshed when the life system visits the cell.
pub const GENE_LAYER: &str = "appetite_layer";
/// How many times the tectonic system has visited this cell.
pub const CLOCK_TECTONICS: &str = "clock_tectonics";
/// How many times the weather system has visited this cell.
pub const CLOCK_WEATHER: &str = "clock_weather";
/// How many times the life system has visited this cell.
pub const CLOCK_LIFE: &str = "clock_life";
/// Units of matter an organism holds.
pub const BIOMASS: &str = "biomass";
/// Gene 1: how much of the soil an organism takes each tick, and what that costs.
pub const APPETITE: &str = "appetite";
/// Gene 2: how far an organism's upkeep is divided, how long it lives and how much it must hold to reproduce.
pub const THRIFT: &str = "thrift";
/// Gene 3: the share of its biomass an organism gives a child.
pub const INVESTMENT: &str = "investment";
/// The tick an organism was born.
pub const BORN: &str = "born";
/// The last tick an organism acted, so none acts twice in a tick; -1 before it has acted.
pub const LAST: &str = "last";

/// `floor(total * numerator / denominator)` for whole non-negative numbers, exact while the product stays below 2^53.
fn share(total: f64, numerator: f64, denominator: f64) -> f64 {
    let product = total * numerator;
    (product - product % denominator) / denominator
}

/// The soil an organism takes in a tick: its appetite plus one, at most what the soil holds, and nothing without water.
#[must_use]
pub fn uptake(appetite: f64, soil: f64, wet: bool) -> f64 {
    if wet { js::min(soil, 1.0 + appetite) } else { 0.0 }
}

/// What holding its genes costs an organism each tick: one unit plus the square of its appetite scaled by `harshness` and divided by four plus its thrift.
#[must_use]
pub fn upkeep(appetite: f64, thrift: f64, harshness: f64) -> f64 {
    1.0 + share(harshness * appetite * appetite, 1.0, 4.0 + thrift)
}

/// The biomass at which an organism reproduces.
#[must_use]
pub fn reproduction_threshold(thrift: f64) -> f64 {
    6.0 + thrift
}

/// The ticks an organism lives at most.
#[must_use]
pub fn lifespan(thrift: f64) -> f64 {
    let growth = 5.0 * thrift;
    40.0 + growth
}

/// The biomass a parent gives a child, leaving the parent at least one unit.
#[must_use]
pub fn child_share(biomass: f64, investment: f64) -> f64 {
    js::min(share(biomass, investment + 1.0, 20.0), biomass - 1.0)
}

fn bump(mote: &mut Pass, clock: &str) -> Result<()> {
    let runs = mote.get(clock)?;
    mote.set(clock, runs + 1.0)
}

fn cell_at(mote: &mut Pass, cell: usize, field: &str) -> Result<f64> {
    mote.read(CELL, cell, field)
}

fn add(mote: &mut Pass, cell: usize, field: &str, amount: f64) -> Result<()> {
    let value = cell_at(mote, cell, field)?;
    mote.write(CELL, cell, field, value + amount)
}

fn surface(mote: &mut Pass, cell: usize) -> Result<f64> {
    Ok(cell_at(mote, cell, ROCK)? + cell_at(mote, cell, SEDIMENT)?)
}

/// Lifts a flagged cell by `amount` units of rock drawn from its lowest neighbour that has rock to spare.
fn lift(mote: &mut Pass, amount: f64) -> Result<()> {
    bump(mote, CLOCK_TECTONICS)?;
    if !js::equal(mote.get(UPLIFT)?, 1.0) {
        return Ok(());
    }
    let slot = mote.slot();
    let mut source = None;
    let mut lowest = f64::INFINITY;
    for neighbour in mote.space().neighbours(slot).to_vec() {
        if cell_at(mote, neighbour, ROCK)? < ROCK_FLOOR + amount {
            continue;
        }
        let level = surface(mote, neighbour)?;
        if level < lowest {
            lowest = level;
            source = Some(neighbour);
        }
    }
    if let Some(neighbour) = source {
        add(mote, neighbour, ROCK, -amount)?;
        add(mote, slot, ROCK, amount)?;
    }
    Ok(())
}

/// Moves `water` units, and the sediment they carry, from the visited cell to a lower neighbour, detaching rock on the way.
fn flow(mote: &mut Pass, to: usize, water: f64) -> Result<()> {
    let rock = mote.get(ROCK)?;
    let detached = js::min(js::max(rock - ROCK_FLOOR, 0.0), share(water, 1.0, EROSION_DENOMINATOR));
    mote.set(ROCK, rock - detached)?;
    let sediment = mote.get(SEDIMENT)? + detached;
    let present = mote.get(WATER)?;
    let carried = js::min(sediment, share(sediment, water, present));
    mote.set(SEDIMENT, sediment - carried)?;
    mote.set(WATER, present - water)?;
    add(mote, to, SEDIMENT, carried)?;
    add(mote, to, WATER, water)?;
    mote.set(FLUX_OUT, mote.get(FLUX_OUT)? + water)?;
    add(mote, to, FLUX_IN, water)
}

/// One visit of the weather system: evaporate, rain out part of the vapour and pass the rest downwind, then shed water downhill and turn sediment under water into soil.
fn weather(mote: &mut Pass, evaporation: f64) -> Result<()> {
    bump(mote, CLOCK_WEATHER)?;
    let slot = mote.slot();
    let water = mote.get(WATER)?;
    let evaporated = js::min(water, evaporation);
    mote.set(WATER, water - evaporated)?;
    let vapour = mote.get(VAPOUR)? + evaporated;
    let height = surface(mote, slot)?;
    let rain = share(vapour, height, height + RAIN_HEIGHT);
    mote.set(WATER, mote.get(WATER)? + rain)?;
    mote.set(VAPOUR, 0.0)?;
    let downwind = js::exact_usize(mote.get(DOWNWIND)?)
        .ok_or_else(|| Error::OutOfRange("a downwind cell is not a cell".to_owned()))?;
    add(mote, downwind, VAPOUR, vapour - rain)?;
    let present = mote.get(WATER)?;
    let movable = present - js::min(present, RETENTION);
    if movable > 0.0 {
        let level = height + present;
        let mut lower = Vec::new();
        for neighbour in mote.space().neighbours(slot).to_vec() {
            let there = surface(mote, neighbour)? + cell_at(mote, neighbour, WATER)?;
            if there < level {
                lower.push((neighbour, level - there));
            }
        }
        let parts = js::usize_to_f64(lower.len()) + 1.0;
        let mut remaining = movable;
        for (neighbour, drop) in lower {
            let amount = js::min(remaining, share(drop, 1.0, parts));
            if amount > 0.0 {
                flow(mote, neighbour, amount)?;
                remaining -= amount;
            }
        }
    }
    if mote.get(WATER)? > 0.0 && mote.get(SEDIMENT)? > 0.0 {
        mote.set(SEDIMENT, mote.get(SEDIMENT)? - 1.0)?;
        mote.set(SOIL, mote.get(SOIL)? + 1.0)?;
    }
    Ok(())
}

/// The genes of a child: the parent's, each moved one step up or down with probability `mutation` and kept within bounds.
fn inherit(mote: &mut Pass, parent: usize, mutation: f64) -> Result<[f64; 3]> {
    let mut genes = [0.0; 3];
    for (gene, name) in genes.iter_mut().zip([APPETITE, THRIFT, INVESTMENT]) {
        let mut value = mote.read(ORGANISM, parent, name)?;
        if mote.rng().next_float() < mutation {
            let step = if mote.rng().next_float() < 0.5 { -1.0 } else { 1.0 };
            value = js::min(js::max(value + step, 0.0), GENE_MAX);
        }
        *gene = value;
    }
    Ok(genes)
}

/// One organism's turn: feed, pay upkeep, grow old or starve and die, or reproduce.
fn act(mote: &mut Pass, organism: usize, harshness: f64, mutation: f64) -> Result<()> {
    let cell = mote.slot();
    let tick = js::u64_to_f64(mote.tick());
    if js::equal(mote.read(ORGANISM, organism, LAST)?, tick) {
        return Ok(());
    }
    mote.write(ORGANISM, organism, LAST, tick)?;
    let appetite = mote.read(ORGANISM, organism, APPETITE)?;
    let thrift = mote.read(ORGANISM, organism, THRIFT)?;
    let investment = mote.read(ORGANISM, organism, INVESTMENT)?;
    let biomass = mote.read(ORGANISM, organism, BIOMASS)?;
    let soil = mote.get(SOIL)?;
    let taken = uptake(appetite, soil, mote.get(WATER)? > 0.0);
    let paid = js::min(upkeep(appetite, thrift, harshness), biomass + taken);
    let held = biomass + taken - paid;
    mote.set(SOIL, soil - taken + paid)?;
    let age = tick - mote.read(ORGANISM, organism, BORN)?;
    if held <= 0.0 || age >= lifespan(thrift) {
        mote.set(SOIL, mote.get(SOIL)? + held)?;
        return mote.kill_mote(ORGANISM, organism);
    }
    mote.write(ORGANISM, organism, BIOMASS, held)?;
    if held < reproduction_threshold(thrift) {
        return Ok(());
    }
    let neighbours = mote.space().neighbours(cell).to_vec();
    let bound = u32::try_from(neighbours.len())
        .map_err(|_| Error::Range("a cell has too many neighbours".to_owned()))?;
    let pick = usize::try_from(mote.rng().next_int(bound)?)
        .map_err(|_| Error::Range("a neighbour pick does not fit".to_owned()))?;
    let target = neighbours
        .get(pick)
        .copied()
        .ok_or_else(|| Error::OutOfRange("a neighbour pick is out of range".to_owned()))?;
    if !mote.occupants(ORGANISM, target)?.is_empty() {
        return Ok(());
    }
    let given = child_share(held, investment);
    let genes = inherit(mote, organism, mutation)?;
    mote.write(ORGANISM, organism, BIOMASS, held - given)?;
    let centre = mote.space().centre_of(target)?;
    mote.spawn(
        ORGANISM,
        SpawnInit::at(centre)
            .with(BIOMASS, given)
            .with(APPETITE, genes[0])
            .with(THRIFT, genes[1])
            .with(INVESTMENT, genes[2])
            .with(BORN, tick)
            .with(LAST, tick),
    )
}

/// One visit of the life system: every organism in the cell acts, and the cell shows the appetite of the one that remains.
fn live(mote: &mut Pass, harshness: f64, mutation: f64) -> Result<()> {
    bump(mote, CLOCK_LIFE)?;
    let slot = mote.slot();
    for organism in mote.occupants(ORGANISM, slot)? {
        act(mote, organism, harshness, mutation)?;
    }
    let shown = match mote.occupants(ORGANISM, slot)?.first() {
        Some(&organism) => mote.read(ORGANISM, organism, APPETITE)?,
        None => 0.0,
    };
    mote.set(GENE_LAYER, shown)
}

/// The rates of the three systems and the model's selection settings, read from a model's values.
#[derive(Debug, Clone, Copy)]
struct Rules {
    frequency: usize,
    uplift: f64,
    evaporation: f64,
    harshness: f64,
    mutation: f64,
}

impl Rules {
    fn from_values(values: &Values) -> Result<Self> {
        Ok(Self {
            frequency: count(values, "planet", "size")?,
            uplift: values.number("uplift")?,
            evaporation: values.number("evaporation")?,
            harshness: values.number("harshness")?,
            mutation: values.number("mutation")?,
        })
    }
}

fn world_spec(rules: Rules, seed: u32) -> Result<WorldSpec> {
    let space = Arc::new(GeodesicSphere::new(rules.frequency)?);
    let Rules { uplift, evaporation, harshness, mutation, .. } = rules;
    let integer = |name: &'static str| (name, FieldSpec::i32(0.0));
    let mut cell = KindSpec::anchored(CELL);
    for (name, field) in [
        integer(ROCK),
        integer(SEDIMENT),
        integer(SOIL),
        integer(WATER),
        integer(VAPOUR),
        integer(UPLIFT),
        integer(DOWNWIND),
        integer(FLUX_OUT),
        integer(FLUX_IN),
        integer(GENE_LAYER),
        integer(CLOCK_TECTONICS),
        integer(CLOCK_WEATHER),
        integer(CLOCK_LIFE),
    ] {
        cell = cell.field(name, field);
    }
    let mut organism = KindSpec::free(ORGANISM);
    for name in [BIOMASS, APPETITE, THRIFT, INVESTMENT, BORN] {
        organism = organism.field(name, FieldSpec::i32(0.0));
    }
    // No tick is -1, so a new organism acts on the first tick it can.
    organism = organism.field(LAST, FieldSpec::i32(-1.0));
    let tectonics = SystemSpec::sequential("tectonics", CELL, move |mote| lift(mote, uplift))
        .every(TECTONICS_PERIOD);
    let weather = SystemSpec::sequential("weather", CELL, move |mote| weather(mote, evaporation))
        .every(WEATHER_PERIOD);
    let life = SystemSpec::sequential("life", CELL, move |mote| live(mote, harshness, mutation))
        .every(LIFE_PERIOD);
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![cell, organism],
        systems: vec![tectonics, weather, life],
    })
}

/// The world of the planet model for `values`, with an empty, flat, dry sphere.
///
/// It is what [`World::restore`] rebuilds a saved run from. The terrain, water and organisms are laid down by the model's build, after the world exists.
///
/// # Errors
///
/// [`Error::Range`] when a parameter is missing or `size` is not a whole count; [`Error::InvalidSpec`] when `size` is zero.
pub fn planet_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    world_spec(Rules::from_values(values)?, seed)
}

fn dot(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b).fold(0.0, |total, (x, y)| {
        let product = x * y;
        total + product
    })
}

/// The neighbour of a cell that lies furthest east, the direction the wind blows, or the first neighbour where there is no east (the poles).
fn downwind_of(space: &GeodesicSphere, cell: usize) -> Result<usize> {
    let centre = space.centre_of(cell)?;
    let [x, y, _] = centre.as_slice() else {
        return Err(Error::InvalidSpec("a sphere cell is not a point in space".to_owned()));
    };
    let east = [-y, *x, 0.0];
    let mut best = None;
    let mut best_dot = f64::NEG_INFINITY;
    for &neighbour in space.neighbours(cell) {
        let there = space.centre_of(neighbour)?;
        let offset: Vec<f64> = there.iter().zip(&centre).map(|(a, b)| a - b).collect();
        let along = dot(&offset, &east);
        if along > best_dot {
            best_dot = along;
            best = Some(neighbour);
        }
    }
    best.ok_or_else(|| Error::InvalidSpec("a cell has no neighbour".to_owned()))
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let rules = Rules::from_values(values)?;
    let spec = world_spec(rules, seed)?;
    let space = Arc::clone(&spec.space);
    let sphere = GeodesicSphere::new(rules.frequency)?;
    let mut world = World::new(spec)?;
    let cells = space.cell_count();
    let mut rocks = Vec::with_capacity(cells);
    for cell in 0..cells {
        let point: Vec<f64> =
            space.centre_of(cell)?.into_iter().map(|axis| axis * CONTINENT_SCALE).collect();
        let relief =
            fractal_noise(seed ^ INITIAL_STATE_SALT, &point, FractalOptions::new(OCTAVES))?;
        let lifted = fractal_noise(seed ^ TECTONIC_SALT, &point, FractalOptions::new(OCTAVES))?;
        let rock = BASE_ROCK + js::round(relief * ROCK_RANGE);
        rocks.push(rock);
        world.write(CELL, cell, ROCK, rock)?;
        world.write(CELL, cell, SEDIMENT, BASE_SEDIMENT)?;
        world.write(CELL, cell, SOIL, values.number("soil")?)?;
        world.write(CELL, cell, UPLIFT, if lifted > UPLIFT_THRESHOLD { 1.0 } else { 0.0 })?;
        world.write(CELL, cell, DOWNWIND, js::usize_to_f64(downwind_of(&sphere, cell)?))?;
    }
    // Oceans fill every cell lower than the median land to that level.
    let mut sorted = rocks.clone();
    sorted.sort_by(f64::total_cmp);
    let sea = sorted
        .get(cells / 2)
        .copied()
        .ok_or_else(|| Error::InvalidSpec("the planet has no cells".to_owned()))?;
    for (cell, rock) in rocks.iter().enumerate() {
        world.write(CELL, cell, WATER, js::max(sea - rock, 0.0))?;
    }
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    let wanted = count(values, "planet", "organisms")?;
    let mut taken = vec![false; cells];
    let bound = u32::try_from(cells)
        .map_err(|_| Error::Range("the planet has too many cells".to_owned()))?;
    let mut placed = 0;
    while placed < wanted.min(cells) {
        let cell = usize::try_from(scatter.next_int(bound)?)
            .map_err(|_| Error::Range("a cell index does not fit".to_owned()))?;
        let Some(slot) = taken.get_mut(cell) else { continue };
        if *slot {
            continue;
        }
        *slot = true;
        placed += 1;
        let mut genes = [0.0; 3];
        for gene in &mut genes {
            *gene = js::to_int32(scatter.next_float() * (GENE_MAX + 1.0)).into();
        }
        world.spawn(
            ORGANISM,
            &SpawnInit::at(space.centre_of(cell)?)
                .with(BIOMASS, START_BIOMASS)
                .with(APPETITE, genes[0])
                .with(THRIFT, genes[1])
                .with(INVESTMENT, genes[2]),
        )?;
    }
    let layers = vec![
        LayerSpec {
            kind: CELL.to_owned(),
            field: ROCK.to_owned(),
            label: "Rock".to_owned(),
            palette: PaletteName::Terrain,
            range: LayerRange::Auto,
        },
        LayerSpec {
            kind: CELL.to_owned(),
            field: WATER.to_owned(),
            label: "Water".to_owned(),
            palette: PaletteName::Water,
            range: LayerRange::Auto,
        },
        LayerSpec {
            kind: CELL.to_owned(),
            field: SOIL.to_owned(),
            label: "Soil".to_owned(),
            palette: PaletteName::Sequential,
            range: LayerRange::Auto,
        },
        LayerSpec {
            kind: CELL.to_owned(),
            field: GENE_LAYER.to_owned(),
            label: "Appetite gene".to_owned(),
            palette: PaletteName::Sequential,
            range: LayerRange::Fixed([0.0, GENE_MAX]),
        },
    ];
    let agents = vec![
        AgentLayerSpec::field(
            ORGANISM,
            "Organisms",
            APPETITE,
            PaletteName::Sequential,
            LayerRange::Fixed([0.0, GENE_MAX]),
        )
        .sized_by(BIOMASS, LayerRange::Auto),
    ];
    Ok(ModelInstance::new(world, space, layers, agents, move |world| measure(world, cells)))
}

/// Total water, the units on the surface and in the air.
///
/// # Errors
///
/// [`Error::UnknownKind`] or [`Error::UnknownField`] when the world is not a planet.
pub fn water_total(world: &mut World) -> Result<f64> {
    Ok(world.total(CELL, WATER)? + world.total(CELL, VAPOUR)?)
}

/// Total matter, the units in rock, sediment, soil and living biomass.
///
/// # Errors
///
/// [`Error::UnknownKind`] or [`Error::UnknownField`] when the world is not a planet.
pub fn matter_total(world: &mut World) -> Result<f64> {
    Ok(world.total(CELL, ROCK)?
        + world.total(CELL, SEDIMENT)?
        + world.total(CELL, SOIL)?
        + world.total(ORGANISM, BIOMASS)?)
}

fn measure(world: &mut World, cells: usize) -> Result<Metrics> {
    let living = js::usize_to_f64(world.count(ORGANISM)?);
    let mean = |world: &mut World, gene: &str| -> Result<f64> {
        if living > 0.0 { Ok(world.total(ORGANISM, gene)? / living) } else { Ok(0.0) }
    };
    let (mut highest, mut lowest) = (f64::NEG_INFINITY, f64::INFINITY);
    for cell in 0..cells {
        let height = world.read(CELL, cell, ROCK)? + world.read(CELL, cell, SEDIMENT)?;
        highest = js::max(highest, height);
        lowest = js::min(lowest, height);
    }
    Ok(Metrics::from([
        ("appetite".to_owned(), mean(world, APPETITE)?),
        ("biomass".to_owned(), world.total(ORGANISM, BIOMASS)?),
        ("investment".to_owned(), mean(world, INVESTMENT)?),
        ("matter".to_owned(), matter_total(world)?),
        ("organisms".to_owned(), living),
        ("relief".to_owned(), highest - lowest),
        ("thrift".to_owned(), mean(world, THRIFT)?),
        ("water".to_owned(), water_total(world)?),
    ]))
}

/// The planet model.
///
/// Parameters: `size` (the frequency of the geodesic sphere, whose cells number ten times its square plus two), `organisms` (how many start), `soil` (units of soil in every cell at the start), `uplift` (rock tectonics lifts a flagged cell by per run), `evaporation` (water a wet cell loses to the air per run of the weather), `harshness` (how steeply an appetite costs) and `mutation` (the chance a child's gene differs from its parent's). Metrics: the conserved `water` and `matter`, the living `organisms` and their `biomass`, the mean `appetite`, `thrift` and `investment` genes (0 with no organisms) and the `relief` of the surface.
///
/// A viewer draws the sphere through its equirectangular map; its layers are the rock, water, soil and the appetite gene of the organism in each cell.
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn planet() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "planet".to_owned(),
        title: "Planet".to_owned(),
        summary: "A geodesic planet where slow tectonics, medium weather and fast life share one ledger of water and matter, and organisms with interacting genes evolve on the soil their ancestors left.".to_owned(),
        category: ModelCategory::Showcase,
        parameters: ParameterSpace::new()
            .with("evaporation", ParameterSpec::integer(0.0, EVAPORATION_MAX))
            .with("harshness", ParameterSpec::integer(HARSHNESS_MIN, HARSHNESS_MAX))
            .with("mutation", ParameterSpec::real(0.0, 1.0))
            .with("organisms", ParameterSpec::integer(0.0, ORGANISMS_MAX))
            .with("size", ParameterSpec::integer(FREQUENCY_MIN, FREQUENCY_MAX))
            .with("soil", ParameterSpec::integer(0.0, SOIL_MAX))
            .with("uplift", ParameterSpec::integer(0.0, UPLIFT_MAX)),
        defaults: Values::new()
            .with("evaporation", EVAPORATION_DEFAULT)
            .with("harshness", HARSHNESS_DEFAULT)
            .with("mutation", MUTATION_DEFAULT)
            .with("organisms", ORGANISMS_DEFAULT)
            .with("size", FREQUENCY_DEFAULT)
            .with("soil", SOIL_DEFAULT)
            .with("uplift", UPLIFT_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::shared::at;
    use crate::model::testing::{TestResult, first, metric, resumes_identically, seeds};
    use crate::model::{evaluate_model, instantiate, resolve_values};
    use std::collections::BTreeSet;

    const SEEDS: u32 = 6;
    const SMALL: f64 = 3.0;
    const RUN_TICKS: u64 = 120;
    const PAUSE: u64 = 53;
    const CHECK_EVERY: u64 = 10;
    const CONSERVATION_TICKS: u64 = 300;
    const FLAT_ROCK: f64 = 100.0;
    /// Water on a source cell that sheds exactly one unit to each neighbour: `RETENTION` kept, six to share among at most seven parts.
    const SOURCE_WATER: f64 = 8.0;
    const HARSH: f64 = 3.0;
    const MILD: f64 = 1.0;
    const EVOLVE_TICKS: u64 = 120;
    /// Measured over seeds 1 to 6, the mean appetite of the mild planet after `EVOLVE_TICKS` fell at least 4.2 below where it began; the test asks for 3.
    const MIN_SHIFT: f64 = 3.0;
    /// Measured over seeds 1 to 6, the mean appetite of the mild planet exceeded the harsh one's by 1.1 on average; the test asks for 0.7.
    const MIN_CONTRAST: f64 = 0.7;

    fn values(pairs: &[(&str, f64)]) -> Result<Values> {
        let mut chosen = Values::new();
        for (name, value) in pairs {
            chosen.insert(*name, *value);
        }
        resolve_values(&planet()?, &chosen)
    }

    /// A flat, dry, quiet sphere of the given frequency: equal rock everywhere, no sea, no uplift, no evaporation, no organisms.
    fn flat(frequency: f64, extra: &[(&str, f64)]) -> Result<World> {
        let mut pairs = vec![("size", frequency), ("evaporation", 0.0)];
        pairs.extend_from_slice(extra);
        let mut world = World::new(planet_spec(&values(&pairs)?, 1)?)?;
        for cell in 0..world.space().cell_count() {
            world.write(CELL, cell, ROCK, FLAT_ROCK)?;
        }
        Ok(world)
    }

    fn organism(world: &mut World, cell: usize, biomass: f64, genes: [f64; 3]) -> Result<()> {
        let centre = world.space().centre_of(cell)?;
        world.spawn(
            ORGANISM,
            &SpawnInit::at(centre)
                .with(BIOMASS, biomass)
                .with(APPETITE, genes[0])
                .with(THRIFT, genes[1])
                .with(INVESTMENT, genes[2]),
        )?;
        Ok(())
    }

    fn genotypes(world: &mut World) -> Result<BTreeSet<[i64; 3]>> {
        let mut found = BTreeSet::new();
        for cell in 0..world.space().cell_count() {
            for slot in world.occupants(ORGANISM, cell)? {
                let mut genes = [0; 3];
                for (gene, name) in genes.iter_mut().zip([APPETITE, THRIFT, INVESTMENT]) {
                    *gene = i64::from(js::to_int32(world.read(ORGANISM, slot, name)?));
                }
                found.insert(genes);
            }
        }
        Ok(found)
    }

    #[test]
    fn has_symmetric_neighbours_at_every_frequency() -> TestResult {
        for frequency in 1..=5 {
            let sphere = GeodesicSphere::new(frequency)?;
            for cell in 0..sphere.cell_count() {
                for &neighbour in sphere.neighbours(cell) {
                    assert!(sphere.neighbours(neighbour).contains(&cell), "frequency {frequency}");
                }
            }
        }
        Ok(())
    }

    #[test]
    fn runs_each_system_at_its_own_period() -> TestResult {
        let runs = |ticks: u64, period: u64| js::u64_to_f64(ticks.div_ceil(period));
        let model = planet()?;
        let chosen = Values::new().with("size", SMALL);
        for ticks in [1, 16, 17, 70] {
            let mut instance = instantiate(&model, &chosen, 1)?;
            instance.world.run(ticks)?;
            for cell in 0..instance.space.cell_count() {
                // The documented periods, written out so that changing a constant fails here.
                for (clock, period) in [(CLOCK_TECTONICS, 16), (CLOCK_WEATHER, 4), (CLOCK_LIFE, 1)]
                {
                    assert!(
                        js::equal(instance.world.read(CELL, cell, clock)?, runs(ticks, period)),
                        "{clock} after {ticks} ticks"
                    );
                }
            }
        }
        Ok(())
    }

    #[test]
    fn conserves_water_and_matter_across_weather_life_and_death() -> TestResult {
        let model = planet()?;
        let chosen = Values::new().with("size", SMALL).with("mutation", 0.3);
        for seed in seeds(SEEDS) {
            let mut instance = instantiate(&model, &chosen, seed)?;
            let water = water_total(&mut instance.world)?;
            let matter = matter_total(&mut instance.world)?;
            let soil = instance.world.total(CELL, SOIL)?;
            let (mut births, mut deaths, mut previous) = (0, 0, instance.world.count(ORGANISM)?);
            for tick in 0..CONSERVATION_TICKS {
                instance.world.step()?;
                let now = instance.world.count(ORGANISM)?;
                births += usize::from(now > previous);
                deaths += usize::from(now < previous);
                previous = now;
                if tick % CHECK_EVERY == 0 {
                    assert!(
                        js::equal(water_total(&mut instance.world)?, water),
                        "seed {seed}, tick {tick}"
                    );
                    assert!(
                        js::equal(matter_total(&mut instance.world)?, matter),
                        "seed {seed}, tick {tick}"
                    );
                    for cell in 0..instance.space.cell_count() {
                        assert!(
                            instance.world.occupants(ORGANISM, cell)?.len() <= 1,
                            "seed {seed}"
                        );
                    }
                }
            }
            assert!(js::equal(water_total(&mut instance.world)?, water), "seed {seed}");
            assert!(js::equal(matter_total(&mut instance.world)?, matter), "seed {seed}");
            assert!(births > 0 && deaths > 0, "seed {seed}: {births} births, {deaths} deaths");
            assert!(
                !js::equal(instance.world.total(CELL, SOIL)?, soil),
                "seed {seed}: soil never moved"
            );
            let metrics = instance.metrics()?;
            assert!(js::equal(metric(&metrics, "water")?, water), "seed {seed}");
            assert!(js::equal(metric(&metrics, "matter")?, matter), "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn sends_the_water_that_leaves_a_cell_to_its_neighbours_from_every_cell() -> TestResult {
        for frequency in [2.0, 3.0] {
            let cells = GeodesicSphere::new(
                js::exact_usize(frequency).ok_or("the frequency is not a whole number")?,
            )?
            .cell_count();
            for source in 0..cells {
                let mut world = flat(frequency, &[])?;
                world.write(CELL, source, WATER, SOURCE_WATER)?;
                world.step()?;
                let neighbours = world.space().neighbours(source).to_vec();
                let given = js::usize_to_f64(neighbours.len());
                assert!(
                    js::equal(world.read(CELL, source, WATER)?, SOURCE_WATER - given),
                    "cell {source}"
                );
                assert!(js::equal(world.read(CELL, source, FLUX_OUT)?, given), "cell {source}");
                for cell in (0..cells).filter(|cell| *cell != source) {
                    let arrived = if neighbours.contains(&cell) { 1.0 } else { 0.0 };
                    assert!(
                        js::equal(world.read(CELL, cell, WATER)?, arrived),
                        "source {source}, cell {cell}"
                    );
                    assert!(
                        js::equal(world.read(CELL, cell, FLUX_IN)?, arrived),
                        "source {source}, cell {cell}"
                    );
                    assert!(
                        js::equal(world.read(CELL, cell, FLUX_OUT)?, 0.0),
                        "source {source}, cell {cell}"
                    );
                }
                assert!(js::equal(world.total(CELL, WATER)?, SOURCE_WATER), "cell {source}");
            }
        }
        Ok(())
    }

    #[test]
    fn balances_every_cells_water_against_its_flux_over_a_run() -> TestResult {
        let model = planet()?;
        for seed in seeds(SEEDS) {
            let chosen = Values::new().with("size", SMALL).with("evaporation", 0.0);
            let mut instance = instantiate(&model, &chosen, seed)?;
            let cells = instance.space.cell_count();
            let mut before = Vec::new();
            for cell in 0..cells {
                before.push(instance.world.read(CELL, cell, WATER)?);
            }
            instance.world.run(WEATHER_PERIOD * 10)?;
            let (mut out, mut arrived) = (0.0, 0.0);
            for (cell, then) in before.iter().enumerate() {
                let now = instance.world.read(CELL, cell, WATER)?;
                let flux_in = instance.world.read(CELL, cell, FLUX_IN)?;
                let flux_out = instance.world.read(CELL, cell, FLUX_OUT)?;
                let rain = now - then - flux_in + flux_out;
                assert!(
                    rain >= 0.0 || js::equal(instance.world.read(CELL, cell, VAPOUR)?, 0.0),
                    "seed {seed}"
                );
                out += flux_out;
                arrived += flux_in;
            }
            assert!(out > 0.0, "seed {seed}: nothing flowed");
            assert!(js::equal(out, arrived), "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn lifts_a_flagged_cell_with_rock_from_its_lowest_neighbour() -> TestResult {
        let mut world = flat(3.0, &[("uplift", 2.0)])?;
        let lifted = 7;
        let neighbours = world.space().neighbours(lifted).to_vec();
        let chosen = at(&neighbours, 2, "a neighbour of the lifted cell")?;
        world.write(CELL, lifted, UPLIFT, 1.0)?;
        world.write(CELL, chosen, ROCK, FLAT_ROCK - 30.0)?;
        let rock = world.total(CELL, ROCK)?;
        world.step()?;
        assert!(js::equal(world.read(CELL, lifted, ROCK)?, FLAT_ROCK + 2.0));
        assert!(js::equal(world.read(CELL, chosen, ROCK)?, FLAT_ROCK - 32.0));
        assert!(js::equal(world.total(CELL, ROCK)?, rock));
        Ok(())
    }

    #[test]
    fn feeds_an_organism_from_wet_soil_and_returns_its_upkeep() -> TestResult {
        let mut world = flat(2.0, &[])?;
        organism(&mut world, 3, 10.0, [3.0, 0.0, 0.0])?;
        world.write(CELL, 3, SOIL, 10.0)?;
        world.write(CELL, 3, WATER, 1.0)?;
        let matter = matter_total(&mut world)?;
        world.step()?;
        // Uptake 4, upkeep 1 + (2 * 9) / 4 = 5.
        assert!(js::equal(world.total(ORGANISM, BIOMASS)?, 9.0));
        assert!(js::equal(world.read(CELL, 3, SOIL)?, 11.0));
        assert!(js::equal(matter_total(&mut world)?, matter));
        Ok(())
    }

    #[test]
    fn starves_a_dry_organism_and_returns_what_it_held_to_the_soil() -> TestResult {
        let mut world = flat(2.0, &[])?;
        organism(&mut world, 3, 10.0, [3.0, 0.0, 0.0])?;
        world.write(CELL, 3, SOIL, 10.0)?;
        world.step()?;
        assert!(js::equal(world.total(ORGANISM, BIOMASS)?, 5.0));
        assert!(js::equal(world.read(CELL, 3, SOIL)?, 15.0));
        organism(&mut world, 4, 3.0, [3.0, 0.0, 0.0])?;
        let matter = matter_total(&mut world)?;
        world.step()?;
        assert!(js::equal(matter_total(&mut world)?, matter));
        // Both now hold no more than their upkeep, so both die and give back all they held.
        assert_eq!(world.count(ORGANISM)?, 0);
        assert!(js::equal(world.read(CELL, 4, SOIL)?, 3.0));
        assert!(js::equal(world.read(CELL, 3, SOIL)?, 20.0));
        Ok(())
    }

    #[test]
    fn returns_an_old_organisms_biomass_to_the_soil() -> TestResult {
        let mut world = flat(2.0, &[])?;
        organism(&mut world, 5, 12.0, [0.0, 0.0, 0.0])?;
        world.write(ORGANISM, 0, BORN, -100.0)?;
        world.write(CELL, 5, WATER, 1.0)?;
        let matter = matter_total(&mut world)?;
        world.step()?;
        assert_eq!(world.count(ORGANISM)?, 0);
        assert!(js::equal(world.read(CELL, 5, SOIL)?, 12.0));
        assert!(js::equal(matter_total(&mut world)?, matter));
        Ok(())
    }

    #[test]
    fn gives_a_child_its_share_and_its_parents_genes_into_a_free_neighbour() -> TestResult {
        let mut world = flat(2.0, &[("mutation", 0.0)])?;
        organism(&mut world, 3, 40.0, [1.0, 0.0, 10.0])?;
        world.write(CELL, 3, SOIL, 10.0)?;
        world.write(CELL, 3, WATER, 1.0)?;
        let matter = matter_total(&mut world)?;
        world.step()?;
        // Uptake 2, upkeep 1 + 2 / 4 = 1: held 41, the child takes 41 * 11 / 20 = 22.
        assert_eq!(world.count(ORGANISM)?, 2);
        assert!(js::equal(world.total(ORGANISM, BIOMASS)?, 41.0));
        let neighbours = world.space().neighbours(3).to_vec();
        let child_cell = neighbours
            .iter()
            .copied()
            .find(|cell| world.occupants(ORGANISM, *cell).is_ok_and(|found| !found.is_empty()));
        let child_cell = child_cell.ok_or("no child in a neighbouring cell")?;
        let child = world.occupants(ORGANISM, child_cell)?;
        assert!(js::equal(world.read(ORGANISM, first(&child, "the child")?, BIOMASS)?, 22.0));
        assert_eq!(genotypes(&mut world)?, BTreeSet::from([[1, 0, 10]]));
        assert!(js::equal(matter_total(&mut world)?, matter));
        Ok(())
    }

    #[test]
    fn leaves_a_crowded_organism_unborn_children() -> TestResult {
        let mut world = flat(2.0, &[])?;
        for cell in 0..world.space().cell_count() {
            organism(&mut world, cell, 40.0, [1.0, 0.0, 10.0])?;
        }
        let living = world.count(ORGANISM)?;
        world.step()?;
        assert_eq!(world.count(ORGANISM)?, living);
        Ok(())
    }

    #[test]
    fn mutates_genes_only_when_mutation_is_allowed() -> TestResult {
        let model = planet()?;
        let initial_and_after = |mutation: f64, seed: u32| -> Result<(usize, usize)> {
            let chosen = Values::new().with("size", SMALL).with("mutation", mutation);
            let mut instance = instantiate(&model, &chosen, seed)?;
            let start = genotypes(&mut instance.world)?;
            instance.world.run(EVOLVE_TICKS)?;
            let end = genotypes(&mut instance.world)?;
            Ok((start.len(), end.difference(&start).count()))
        };
        for seed in seeds(SEEDS) {
            assert_eq!(initial_and_after(0.0, seed)?.1, 0, "seed {seed}");
            assert!(initial_and_after(0.5, seed)?.1 > 0, "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn selects_a_lower_appetite_where_appetite_costs_more() -> TestResult {
        let model = planet()?;
        let mut contrast = 0.0;
        for seed in seeds(SEEDS) {
            let mut ends = [0.0; 2];
            let mut start = 0.0;
            for (end, harshness) in ends.iter_mut().zip([MILD, HARSH]) {
                let chosen = Values::new().with("size", SMALL).with("harshness", harshness);
                let mut instance = instantiate(&model, &chosen, seed)?;
                start = metric(&instance.metrics()?, "appetite")?;
                instance.world.run(EVOLVE_TICKS)?;
                *end = metric(&instance.metrics()?, "appetite")?;
                assert!(metric(&instance.metrics()?, "organisms")? > 0.0, "seed {seed}: extinct");
            }
            let [mild, harsh] = ends;
            assert!(start - mild >= MIN_SHIFT, "seed {seed}: {start} to {mild}");
            assert!(mild > harsh, "seed {seed}: mild {mild}, harsh {harsh}");
            contrast += mild - harsh;
        }
        assert!(
            contrast / f64::from(SEEDS) >= MIN_CONTRAST,
            "mean contrast {}",
            contrast / f64::from(SEEDS)
        );
        Ok(())
    }

    #[test]
    fn raises_the_relief_where_tectonics_lifts() -> TestResult {
        let model = planet()?;
        for seed in seeds(SEEDS) {
            let relief = |uplift: f64| -> Result<f64> {
                let chosen = Values::new().with("size", SMALL).with("uplift", uplift);
                let mut instance = instantiate(&model, &chosen, seed)?;
                instance.world.run(TECTONICS_PERIOD * 20)?;
                metric(&instance.metrics()?, "relief")
            };
            assert!(relief(4.0)? > relief(0.0)?, "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn repeats_a_run_exactly_from_the_same_seed_and_differs_between_seeds() -> TestResult {
        let model = planet()?;
        let chosen = Values::new().with("size", SMALL);
        let first = evaluate_model(&model, &chosen, 1, RUN_TICKS)?;
        assert_eq!(evaluate_model(&model, &chosen, 1, RUN_TICKS)?, first);
        assert_ne!(evaluate_model(&model, &chosen, 2, RUN_TICKS)?, first);
        Ok(())
    }

    #[test]
    fn resumes_from_a_snapshot_to_exactly_the_bytes_of_an_uninterrupted_run() -> TestResult {
        let model = planet()?;
        let chosen = Values::new().with("size", SMALL);
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(&model, planet_spec, &chosen, seed, RUN_TICKS, PAUSE)?,
                "seed {seed}"
            );
        }
        Ok(())
    }

    #[test]
    fn rules_give_the_genes_their_interaction() {
        assert!(js::equal(uptake(3.0, 10.0, true), 4.0));
        assert!(js::equal(uptake(3.0, 2.0, true), 2.0));
        assert!(js::equal(uptake(3.0, 10.0, false), 0.0));
        // A larger thrift divides the same appetite's cost further.
        assert!(upkeep(6.0, 0.0, 2.0) > upkeep(6.0, 12.0, 2.0));
        assert!(upkeep(6.0, 4.0, 4.0) > upkeep(6.0, 4.0, 1.0));
        assert!(upkeep(6.0, 4.0, 2.0) > upkeep(2.0, 4.0, 2.0));
        assert!(js::equal(child_share(10.0, 15.0), 8.0));
        assert!(js::equal(child_share(2.0, 15.0), 1.0));
    }
}
