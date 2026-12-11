//! The golden values: exact outputs of the engine over fixed inputs, as canonical JSON.
//!
//! Each file is a JSON object with sorted keys. A double is written as the 16 hex digits of its bit pattern (any NaN as the string `"NaN"`, since platforms differ in the bits of a NaN that arithmetic produces), so no JSON reader rounds it; bytes are base64; cells, slots and generator words are plain integers. Regenerate the files with `cargo run -p motes --example golden` after a deliberate change, and review the diff: a golden value moving is a behaviour change.

use motes::cubic::{Axis, CubicLattice, Neighbourhood};
use motes::geodesic::GeodesicSphere;
use motes::hex::{HexLattice, HexLatticeOptions};
use motes::noise::{FractalOptions, fractal_noise, hash_to_unit, value_noise};
use motes::search::objective::{Direction, ObjectiveSpec};
use motes::search::parameter::{ParameterSpace, ParameterSpec, Values};
use motes::search::run::{Metrics, SearchOptions, SearcherFactory, run_search};
use motes::search::searchers::annealing::{AnnealingOptions, AnnealingSearcher};
use motes::search::searchers::genetic::{GeneticOptions, GeneticSearcher};
use motes::search::searchers::grid::{GridOptions, GridSearcher};
use motes::search::searchers::latin_hypercube::{LatinHypercubeOptions, LatinHypercubeSearcher};
use motes::search::searchers::nsga2::{Nsga2Options, Nsga2Searcher};
use motes::search::searchers::random::RandomSearcher;
use motes::search::searchers::sobol::{SobolOptions, SobolSearcher};
use motes::transfer::{DEFAULT_QUANTUM, Transfer, settle_transfers};
use motes::{Result, Rng, Space, World, cells_within, js, math};
use serde_json::{Map, Value, json};
use std::sync::Arc;

use crate::digest;
use crate::worlds;

/// The number of points in each grid of arguments of the elementary functions.
const GRID: usize = 401;
const RNG_SEEDS: [u32; 7] = [0, 1, 7, 42, 12_345, 0x8000_0000, u32::MAX];
const RNG_DRAWS: usize = 64;
const RNG_BOUNDS: [u32; 6] = [1, 2, 3, 10, 1000, 0xffff_fff0];
const RNG_BOUNDED_DRAWS: usize = 16;
const TICK_COUNTS: [u64; 4] = [0, 1, 7, 60];
const PROBED_TICKS: u64 = 60;
/// The number of points looked up in each space.
const POINT_LOOKUPS: usize = 64;
const BASE64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// A double as its bit pattern in 16 hex digits, or `"NaN"`.
#[must_use]
pub fn bits(value: f64) -> Value {
    if value.is_nan() { json!("NaN") } else { json!(format!("{:016x}", value.to_bits())) }
}

fn bits_all(values: impl IntoIterator<Item = f64>) -> Value {
    Value::Array(values.into_iter().map(bits).collect())
}

/// Bytes as standard base64 with padding.
#[must_use]
pub fn base64(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let [a, b, c] = [0, 1, 2].map(|index| chunk.get(index).copied().map_or(0, u32::from));
        let group = (a << 16) | (b << 8) | c;
        for (position, shift) in [18_u32, 12, 6, 0].into_iter().enumerate() {
            if position <= chunk.len() {
                let index = usize::try_from((group >> shift) & 0x3f).unwrap_or(0);
                out.push(char::from(BASE64.get(index).copied().unwrap_or(b'=')));
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// `x * scale + offset`, the product rounded before the sum.
fn affine(x: f64, scale: f64, offset: f64) -> f64 {
    let scaled = x * scale;
    scaled + offset
}

fn grid(from: f64, to: f64) -> Vec<f64> {
    let last = js::usize_to_f64(GRID - 1);
    (0..GRID)
        .map(|index| {
            let scaled = (to - from) * js::usize_to_f64(index);
            from + scaled / last
        })
        .collect()
}

/// Arguments every function also sees: zeros, infinities, NaN, the extremes and values on either side of the branch points.
fn special_values() -> Vec<f64> {
    vec![
        0.0,
        -0.0,
        1.0,
        -1.0,
        0.5,
        -0.5,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NAN,
        f64::MIN_POSITIVE,
        f64::from_bits(1),
        f64::MAX,
        -f64::MAX,
        f64::EPSILON,
        core::f64::consts::PI,
        core::f64::consts::FRAC_PI_2,
        core::f64::consts::FRAC_PI_4,
        0.414_213_562_373_095_03,
        math::MAX_TRIG_ARGUMENT,
        -math::MAX_TRIG_ARGUMENT,
        709.782_712_893_384,
        -745.133_219_101_941_1,
        1e-300,
        123_456.789,
    ]
}

fn unary(name: &str, inputs: &[f64], function: impl Fn(f64) -> Value) -> (String, Value) {
    (name.to_owned(), Value::Array(inputs.iter().map(|x| function(*x)).collect()))
}

fn fallible(result: Result<f64>) -> Value {
    result.map_or_else(|_| json!("error"), bits)
}

/// Every elementary function over its grid and the special values; inputs and outputs as bit patterns.
///
/// # Errors
///
/// Never in practice; the signature leaves room for a function that refuses its input.
pub fn maths() -> Result<Value> {
    let specials = special_values();
    let with_specials = |mut values: Vec<f64>| {
        values.extend(&specials);
        values
    };
    let angles = with_specials(grid(-400.0, 400.0));
    let exponents = with_specials(grid(-750.0, 750.0));
    let positives = with_specials(grid(1e-9, 1000.0));
    let unit = with_specials(grid(-1.0, 1.0));
    let wide = with_specials(grid(-1e6, 1e6));
    let mut inputs = Map::new();
    for (name, values) in [
        ("angles", &angles),
        ("exponents", &exponents),
        ("positives", &positives),
        ("unit", &unit),
        ("wide", &wide),
    ] {
        inputs.insert(name.to_owned(), bits_all(values.iter().copied()));
    }
    let mut outputs = Map::new();
    let entries = [
        unary("sin(angles)", &angles, |x| fallible(math::sin(x))),
        unary("cos(angles)", &angles, |x| fallible(math::cos(x))),
        unary("tan(angles)", &angles, |x| fallible(math::tan(x))),
        unary("sin(wide)", &wide, |x| fallible(math::sin(x))),
        unary("atan(wide)", &wide, |x| bits(math::atan(x))),
        unary("asin(unit)", &unit, |x| bits(math::asin(x))),
        unary("acos(unit)", &unit, |x| bits(math::acos(x))),
        unary("exp(exponents)", &exponents, |x| bits(math::exp(x))),
        unary("log(positives)", &positives, |x| bits(math::log(x))),
        unary("log(exponents)", &exponents, |x| bits(math::log(x))),
        unary("cbrt(exponents)", &exponents, |x| bits(math::cbrt(x))),
        unary("hypot(angles, 3.5)", &angles, |x| bits(math::hypot(x, 3.5))),
        unary("atan2(angles, reversed angles)", &angles, |y| {
            bits(math::atan2(y, affine(-y, 0.75, 1.0)))
        }),
        unary("pow(positives, angles / 40)", &positives, |x| {
            bits(math::pow(x, (x * 7.0).floor() / 40.0 - 2.0))
        }),
        unary("pow(angles, 3)", &angles, |x| bits(math::pow(x, 3.0))),
        unary("round(angles / 2)", &angles, |x| bits(js::round(x / 2.0))),
    ];
    for (name, values) in entries {
        outputs.insert(name, values);
    }
    let specials_pairs: Vec<Value> = specials
        .iter()
        .flat_map(|y| specials.iter().map(move |x| (*y, *x)))
        .map(|(y, x)| {
            json!([
                bits(math::atan2(y, x)),
                bits(math::pow(y, x)),
                bits(math::hypot(y, x)),
                bits(js::max(y, x)),
                bits(js::min(y, x))
            ])
        })
        .collect();
    outputs.insert(
        "atan2, pow, hypot, max, min (specials x specials)".to_owned(),
        Value::Array(specials_pairs),
    );
    let powers: Vec<Value> =
        (-1080..=1030).map(|exponent| bits(math::exact_power_of_two(exponent))).collect();
    outputs.insert("exact_power_of_two(-1080..=1030)".to_owned(), Value::Array(powers));
    let conversions: Vec<Value> = angles
        .iter()
        .chain(&exponents)
        .map(|x| {
            let scaled = x * 1e7;
            json!([js::to_int32(scaled), js::to_uint32(scaled), js::to_uint8(*x * 3.7)])
        })
        .collect();
    outputs.insert(
        "to_int32, to_uint32 (x * 1e7), to_uint8 (x * 3.7)".to_owned(),
        Value::Array(conversions),
    );
    Ok(json!({ "inputs": inputs, "outputs": outputs }))
}

/// The generator's state and stream for several seeds.
///
/// # Errors
///
/// Never in practice: every bound drawn from is positive.
pub fn rng() -> Result<Value> {
    let mut seeds = Map::new();
    for seed in RNG_SEEDS {
        let mut generator = Rng::new(seed);
        let state = generator.state();
        let stream: Vec<u32> = (0..RNG_DRAWS).map(|_| generator.next_u32()).collect();
        let floats = bits_all((0..RNG_BOUNDED_DRAWS).map(|_| generator.next_float()));
        let mut bounded = Map::new();
        for bound in RNG_BOUNDS {
            let mut draws = Vec::new();
            for _ in 0..RNG_BOUNDED_DRAWS {
                draws.push(generator.next_int(bound)?);
            }
            bounded.insert(bound.to_string(), json!(draws));
        }
        seeds.insert(
            format!("{seed:010}"),
            json!({ "seedState": state, "stream": stream, "floats": floats, "nextInt": bounded, "stateAfter": generator.state() }),
        );
    }
    Ok(Value::Object(seeds))
}

/// Hashes, value noise in one to four dimensions and fractal noise over fixed points.
///
/// # Errors
///
/// Never in practice: every octave count is positive.
pub fn noise() -> Result<Value> {
    let coordinates: [&[u32]; 5] =
        [&[], &[0], &[1, 2], &[u32::MAX, 0x8000_0000, 7], &[3, 1, 4, 1, 5]];
    let hashes: Vec<Value> = [0_u32, 1, 99, u32::MAX]
        .iter()
        .flat_map(|seed| coordinates.iter().map(move |point| bits(hash_to_unit(*seed, point))))
        .collect();
    let mut values = Map::new();
    for dimensions in 1..=4_usize {
        let points: Vec<Vec<f64>> = (0..64_usize)
            .map(|index| {
                (0..dimensions)
                    .map(|axis| affine(js::usize_to_f64(index * (axis + 3)), 0.173, -4.9))
                    .collect()
            })
            .collect();
        values.insert(
            format!("{dimensions}d"),
            bits_all(points.iter().map(|point| value_noise(5, point))),
        );
    }
    let mut fractal = Vec::new();
    for index in 0..64_usize {
        let point = [js::usize_to_f64(index) * 0.37, js::usize_to_f64(index % 9) * 0.41];
        let options = FractalOptions {
            octaves: 1 + u32::try_from(index % 5).unwrap_or(0),
            lacunarity: affine(js::usize_to_f64(index % 3), 0.25, 2.0),
            gain: 0.5,
        };
        fractal.push(bits(fractal_noise(u32::try_from(index).unwrap_or(0), &point, options)?));
    }
    Ok(json!({ "hashToUnit": hashes, "valueNoise": values, "fractalNoise": fractal }))
}

fn space_entry(space: &dyn Space) -> Result<Value> {
    let topology = space.topology();
    let centres: Vec<Value> = (0..space.cell_count())
        .map(|cell| space.centre_of(cell).map(bits_all))
        .collect::<Result<_>>()?;
    let dimensions = space.dimensions();
    let mut containing = Vec::new();
    for index in 0..POINT_LOOKUPS {
        let point: Vec<f64> = (0..dimensions)
            .map(|axis| affine(js::usize_to_f64((index * (2 * axis + 7)) % 113), 0.087, -1.3))
            .collect();
        containing.push(json!(space.cell_containing(&point)?));
    }
    Ok(json!({
        "rowStart": topology.row_start(),
        "targets": topology.targets(),
        "sources": topology.sources(),
        "reverseEdge": topology.reverse_edge(),
        "centres": centres,
        "cellContaining": containing,
        "cellsWithin(0, 2)": cells_within(topology, 0, 2)?,
    }))
}

/// Compressed rows, centres and point lookups of cubic, hexagonal and geodesic spaces.
///
/// # Errors
///
/// Never in practice: every shape is valid.
pub fn spaces() -> Result<Value> {
    let mut out = Map::new();
    let sizes = [1_usize, 2, 3];
    for dimensions in 1..=4_usize {
        for wrap in [false, true] {
            for neighbourhood in [Neighbourhood::Moore, Neighbourhood::VonNeumann] {
                for size in sizes {
                    // A four-dimensional lattice grows as the fourth power of its side, so only the small sides are recorded.
                    if dimensions == 4 && size > 2 {
                        continue;
                    }
                    let axes: Vec<Axis> =
                        (0..dimensions).map(|axis| Axis { size: size + axis % 2, wrap }).collect();
                    let name = format!(
                        "cubic {dimensions}d size {size} {} {neighbourhood:?}",
                        if wrap { "wrapped" } else { "bounded" }
                    );
                    out.insert(name, space_entry(&CubicLattice::new(&axes, neighbourhood)?)?);
                }
            }
        }
    }
    for (columns, rows) in [(1_usize, 1_usize), (2, 3), (3, 3), (5, 4)] {
        for wrap_q in [false, true] {
            for wrap_r in [false, true] {
                let hex = HexLattice::new(HexLatticeOptions { columns, rows, wrap_q, wrap_r })?;
                out.insert(
                    format!("hex {columns}x{rows} wrap q {wrap_q} r {wrap_r}"),
                    space_entry(&hex)?,
                );
            }
        }
    }
    for frequency in 1..=3 {
        out.insert(format!("geodesic {frequency}"), space_entry(&GeodesicSphere::new(frequency)?)?);
    }
    Ok(Value::Object(out))
}

/// Settlements of seeded random batches of transfers, some over-asking.
///
/// # Errors
///
/// Never in practice: every request is valid.
pub fn transfers() -> Result<Value> {
    let mut generator = Rng::new(2024);
    let mut cases = Vec::new();
    for case in 0..40_u32 {
        let count = 2 + generator.next_int(10)?;
        let quantum = if case % 2 == 0 { DEFAULT_QUANTUM } else { 0.25 };
        let mut balances = Vec::new();
        for _ in 0..count {
            let units = f64::from(generator.next_int(4000)?);
            let overdrawn = if case % 7 == 0 { 3.0 } else { 0.0 };
            balances.push(affine(units, quantum, -overdrawn));
        }
        let mut requests = Vec::new();
        for _ in 0..generator.next_int(30)? {
            let from = usize::try_from(generator.next_int(count)?).unwrap_or(0);
            let to = usize::try_from(generator.next_int(count)?).unwrap_or(0);
            let amount = generator.next_float() * f64::from(generator.next_int(2000)?);
            requests.push(Transfer { from, to, amount });
        }
        let change = settle_transfers(&balances, &requests, quantum)?;
        cases.push(json!({
            "quantum": bits(quantum),
            "balances": bits_all(balances),
            "requests": requests.iter().map(|request| json!([request.from, request.to, bits(request.amount)])).collect::<Vec<_>>(),
            "change": bits_all(change),
        }));
    }
    Ok(Value::Array(cases))
}

fn world_entry(
    make: &dyn Fn() -> Result<World>,
    probe: &dyn Fn(&mut World) -> Result<Vec<f64>>,
) -> Result<Value> {
    let mut snapshots = Map::new();
    for ticks in TICK_COUNTS {
        let mut world = make()?;
        world.run(ticks)?;
        snapshots.insert(format!("{ticks:03}"), json!(base64(&world.serialise()?)));
    }
    let mut world = make()?;
    let mut probes = Vec::new();
    for _ in 0..PROBED_TICKS {
        world.step()?;
        probes.push(bits_all(probe(&mut world)?));
    }
    Ok(json!({ "snapshots": snapshots, "probesAfterEachTick": probes }))
}

/// Snapshots of the shared worlds after several tick counts, and reads after every tick of a run.
///
/// # Errors
///
/// Whatever the worlds' behaviours return, which for these models is nothing.
pub fn worlds() -> Result<Value> {
    let occupants_probe = |world: &mut World| -> Result<Vec<f64>> {
        let mut values = vec![world.total("walker", "tag")?];
        for cell in 0..world.space().cell_count() {
            values.push(js::usize_to_f64(world.occupants("walker", cell)?.len()));
        }
        Ok(values)
    };
    let generated_probe = |world: &mut World| -> Result<Vec<f64>> {
        Ok(vec![
            world.total("ground", "height")?,
            world.total("ground", "mark")?,
            world.read("ground", 5, "height")?,
            world.read("ground", 777, "mark")?,
        ])
    };
    let mud = |world: &mut World| -> Result<Vec<f64>> {
        let mut values =
            vec![world.total("patch", "mud")?, js::usize_to_f64(world.count("walker")?)];
        for slot in 0..worlds::cross_writes::WALKERS {
            values.extend(world.position_of("walker", slot)?);
        }
        Ok(values)
    };
    Ok(json!({
        "rich seed 1": world_entry(&|| worlds::rich::seeded(1), &worlds::rich::probe)?,
        "rich seed 7": world_entry(&|| worlds::rich::seeded(7), &worlds::rich::probe)?,
        "generated": world_entry(&|| World::new(worlds::generated::spec()?), &generated_probe)?,
        "occupants": world_entry(&worlds::occupants::populated, &occupants_probe)?,
        "cross writes": world_entry(&worlds::cross_writes::populated, &mud)?,
    }))
}

const SEARCH_SEED: u32 = 20_260;
const SEARCH_BUDGET: usize = 120;
const SEARCH_REPLICATES: u32 = 2;
const SEARCH_BATCH: usize = 5;
const SEARCH_DIMENSIONS: usize = 3;

fn square(x: f64) -> f64 {
    x * x
}

/// The model of the searches: two metrics, `near`, the squared distance from the origin plus a bias that depends only on the replicate seed, and `far`, the squared distance from the point (2, ..., 2).
fn search_model(values: &Values, seed: u32) -> Metrics {
    let mut near = f64::from(seed % 1000) / 1000.0;
    let mut far = 0.0;
    for x in values.iter().filter_map(|(_, value)| value.as_number()) {
        near += square(x);
        far += square(x - 2.0);
    }
    Metrics::from([("near".to_owned(), near), ("far".to_owned(), far)])
}

fn searcher_factories() -> Vec<(&'static str, usize, Arc<SearcherFactory>)> {
    let grid: Arc<SearcherFactory> =
        Arc::new(|c| Ok(Box::new(GridSearcher::new(GridOptions::new(c.clone(), 4))?)));
    let random: Arc<SearcherFactory> = Arc::new(|c| Ok(Box::new(RandomSearcher::new(c.clone())?)));
    let latin: Arc<SearcherFactory> = Arc::new(|c| {
        Ok(Box::new(LatinHypercubeSearcher::new(LatinHypercubeOptions {
            context: c.clone(),
            samples: 40,
        })?))
    });
    let sobol: Arc<SearcherFactory> =
        Arc::new(|c| Ok(Box::new(SobolSearcher::new(SobolOptions::new(c.clone()))?)));
    let annealing: Arc<SearcherFactory> = Arc::new(|c| {
        Ok(Box::new(AnnealingSearcher::new(AnnealingOptions {
            context: c.clone(),
            initial_temperature: 5.0,
            final_temperature: 0.05,
            cooling_moves: 60,
            step_size: 0.15,
        })?))
    });
    let genetic: Arc<SearcherFactory> = Arc::new(|c| {
        Ok(Box::new(GeneticSearcher::new(GeneticOptions {
            population_size: 8,
            ..GeneticOptions::new(c.clone())
        })?))
    });
    let nsga2: Arc<SearcherFactory> = Arc::new(|c| {
        Ok(Box::new(Nsga2Searcher::new(Nsga2Options {
            population_size: 8,
            ..Nsga2Options::new(c.clone())
        })?))
    });
    vec![
        ("grid", 1, grid),
        ("random", 1, random),
        ("latin-hypercube", 1, latin),
        ("sobol", 1, sobol),
        ("annealing", 1, annealing),
        ("genetic", 1, genetic),
        ("nsga2 one objective", 1, Arc::clone(&nsga2)),
        ("nsga2 two objectives", 2, nsga2),
    ]
}

/// One search per searcher at a fixed seed, budget and batch size.
///
/// Each entry holds the number of runs and candidates, the FNV-1a digest of the log's JSON text (parameter values, replicate seeds and metrics, in order), the digest of every metric's bits and the best first objective as bits.
///
/// # Errors
///
/// Whatever a search returns, which for these searchers is nothing.
pub fn searches() -> Result<Value> {
    let space = (0..SEARCH_DIMENSIONS).fold(ParameterSpace::new(), |space, index| {
        space.with(format!("x{index}"), ParameterSpec::real(-3.0, 3.0))
    });
    let mut entries = Map::new();
    for (name, objective_count, make) in searcher_factories() {
        let mut objectives = vec![ObjectiveSpec::new("near", Direction::Minimise)];
        if objective_count == 2 {
            objectives.push(ObjectiveSpec::new("far", Direction::Minimise));
        }
        let options = SearchOptions::new(
            space.clone(),
            objectives,
            make,
            Arc::new(|values, seed| Ok(search_model(values, seed))),
            SEARCH_BUDGET,
            SEARCH_REPLICATES,
            SEARCH_SEED,
        )
        .with_batch_size(SEARCH_BATCH);
        let result = run_search(&options)?;
        let text = serde_json::to_string(&result.log)
            .map_err(|error| motes::Error::InvalidArgument(error.to_string()))?;
        let metrics: Vec<f64> =
            result.log.iter().flat_map(|record| record.metrics.values().copied()).collect();
        let best = result
            .evaluations
            .iter()
            .filter_map(|evaluation| evaluation.objectives.first().copied())
            .fold(f64::INFINITY, js::min);
        entries.insert(
            name.to_owned(),
            json!({
                "runs": result.log.len(),
                "candidates": result.evaluations.len(),
                "logDigest": digest::fnv1a64(text.as_bytes()),
                "metricsDigest": digest::digest_doubles(&metrics),
                "best": bits(best),
            }),
        );
    }
    Ok(Value::Object(entries))
}

/// Every golden file: its name and its canonical value.
///
/// # Errors
///
/// As the builders above.
pub fn files() -> Result<Vec<(&'static str, Value)>> {
    Ok(vec![
        ("maths.json", maths()?),
        ("rng.json", rng()?),
        ("noise.json", noise()?),
        ("spaces.json", spaces()?),
        ("transfers.json", transfers()?),
        ("worlds.json", worlds()?),
        ("search.json", searches()?),
    ])
}

/// The text of a golden file: `JSON.stringify(value, null, 2)` form (two-space indentation, one member or element per line) with sorted keys and a final newline, the canonical form the repository's JSON lint enforces.
#[must_use]
pub fn render(value: &Value) -> String {
    let mut text = serde_json::to_string_pretty(value).unwrap_or_default();
    text.push('\n');
    text
}

/// The path of the first difference between two JSON values, or `None` when they are equal.
#[must_use]
pub fn first_difference(expected: &Value, actual: &Value) -> Option<String> {
    match (expected, actual) {
        (Value::Object(left), Value::Object(right)) => {
            for key in left.keys().chain(right.keys()) {
                match (left.get(key), right.get(key)) {
                    (Some(a), Some(b)) => {
                        if let Some(path) = first_difference(a, b) {
                            return Some(format!("/{key}{path}"));
                        }
                    }
                    _ => return Some(format!("/{key} (present on one side only)")),
                }
            }
            None
        }
        (Value::Array(left), Value::Array(right)) => {
            for (index, (a, b)) in left.iter().zip(right).enumerate() {
                if let Some(path) = first_difference(a, b) {
                    return Some(format!("/{index}{path}"));
                }
            }
            (left.len() != right.len())
                .then(|| format!(" (lengths {} and {})", left.len(), right.len()))
        }
        _ => (expected != actual).then(|| format!(": expected {expected}, found {actual}")),
    }
}
