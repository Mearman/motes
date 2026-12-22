//! The golden values: exact outputs of the engine over fixed inputs, as canonical JSON.
//!
//! Each file is a JSON object with sorted keys. A double is written as the 16 hex digits of its bit pattern (any NaN as the string `"NaN"`, since platforms differ in the bits of a NaN that arithmetic produces), so no JSON reader rounds it; bytes are base64; cells, slots and generator words are plain integers. Regenerate the files with `cargo run -p motes --example golden` after a deliberate change, and review the diff: a golden value moving is a behaviour change.

use motes::continuous::{ContinuousAxis, ContinuousSpace};
use motes::cubic::{Axis, CubicLattice, Neighbourhood};
use motes::geodesic::GeodesicSphere;
use motes::hex::{HexLattice, HexLatticeOptions};
use motes::model::{instantiate, model_by_id};
use motes::network::NetworkSpace;
use motes::noise::{FractalOptions, fractal_noise, hash_to_unit, value_noise};
use motes::orbital::{OrbitalBodyKind, OrbitalBodySpec, OrbitalSystemSpace};
use motes::search::gaussian_process::{GaussianProcess, Hyperparameters, normal_cdf};
use motes::search::linear_algebra::{cholesky, symmetric_eigen, times};
use motes::search::objective::{Direction, ObjectiveSpec};
use motes::search::parameter::{ParameterSpace, ParameterSpec, Values};
use motes::search::run::{Metrics, SearchOptions, SearchResult, SearcherFactory, run_search};
use motes::search::searchers::annealing::{AnnealingOptions, AnnealingSearcher};
use motes::search::searchers::bayesian::{BayesianOptions, BayesianSearcher};
use motes::search::searchers::cmaes::{CmaesOptions, CmaesSearcher};
use motes::search::searchers::genetic::{GeneticOptions, GeneticSearcher};
use motes::search::searchers::grid::{GridOptions, GridSearcher};
use motes::search::searchers::latin_hypercube::{LatinHypercubeOptions, LatinHypercubeSearcher};
use motes::search::searchers::nsga2::{Nsga2Options, Nsga2Searcher};
use motes::search::searchers::random::RandomSearcher;
use motes::search::searchers::sobol::{SobolOptions, SobolSearcher};
use motes::search::sensitivity::morris::{MorrisOptions, morris};
use motes::search::sensitivity::sobol_indices::{SobolIndicesOptions, sobol};
use motes::topology::{Topology, coordinates};
use motes::topopolis::{DEFAULT_SECONDS_PER_TICK, TopopolisSpace, TopopolisSpec};
use motes::transfer::{DEFAULT_QUANTUM, Transfer, settle_transfers};
use motes::{
    Error, FieldSpec, KindSpec, Result, Rng, Signal, Space, SystemSpec, UpdateMode, World,
    WorldSpec, cells_within, js, math,
};
use serde_json::{Map, Value, json};
use std::sync::Arc;

use crate::benchmarks::{self, Benchmark};
use crate::digest::{self, digest_doubles};
use crate::worlds;

/// Schema version locked into `v3_manifest.json`.
pub const MANIFEST_FORMAT_VERSION: u32 = 3;
/// Canonical schema layout descriptor hashed into `MANIFEST_SCHEMA_HASH`.
pub const MANIFEST_SCHEMA_DESCRIPTOR: &str = "motes-v3-manifest|top:baselines,crossLanguageModels,formatVersion,maths,noise,rng,schemaHash,search,searchNumeric,spaces,transfers,worlds|space:axisSizes,cellContaining,cellCount,cellsWithin(0, 2),centres,kind,reverseEdge,rowStart,sources,targets|world:probesAfterEachTick,snapshots";

/// Computes the deterministic FNV-1a schema hash for `v3_manifest.json`.
#[must_use]
pub fn manifest_schema_hash() -> String {
    digest::fnv1a64(MANIFEST_SCHEMA_DESCRIPTOR.as_bytes())
}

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
///
/// # Errors
///
/// [`Error::OutOfRange`] when a sextet is beyond the alphabet, which no input produces.
pub fn base64(bytes: &[u8]) -> Result<String> {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let [a, b, c] = [0, 1, 2].map(|index| chunk.get(index).copied().map_or(0, u32::from));
        let group = (a << 16) | (b << 8) | c;
        for (position, shift) in [18_u32, 12, 6, 0].into_iter().enumerate() {
            if position <= chunk.len() {
                let [low, ..] = (group >> shift).to_le_bytes();
                let index = usize::from(low & 0x3f);
                let symbol = BASE64
                    .get(index)
                    .copied()
                    .ok_or_else(|| Error::OutOfRange(format!("no base64 symbol {index}")))?;
                out.push(char::from(symbol));
            } else {
                out.push('=');
            }
        }
    }
    Ok(out)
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
    for index in 0..64_u32 {
        let point = [f64::from(index) * 0.37, f64::from(index % 9) * 0.41];
        let options = FractalOptions {
            octaves: 1 + index % 5,
            lacunarity: affine(f64::from(index % 3), 0.25, 2.0),
            gain: 0.5,
        };
        fractal.push(bits(fractal_noise(index, &point, options)?));
    }
    Ok(json!({ "hashToUnit": hashes, "valueNoise": values, "fractalNoise": fractal }))
}

fn canonicalise_numbers(value: Value) -> Value {
    match value {
        Value::Number(num) => {
            if let Some(v) = num.as_f64()
                && v.is_finite()
                && !(v == 0.0 && v.is_sign_negative())
                && let Some(whole) = js::exact_u64(v.abs()).and_then(|w| i64::try_from(w).ok())
            {
                return if v < 0.0 { json!(-whole) } else { json!(whole) };
            }
            Value::Number(num)
        }
        Value::Array(items) => Value::Array(items.into_iter().map(canonicalise_numbers).collect()),
        Value::Object(map) => {
            Value::Object(map.into_iter().map(|(k, v)| (k, canonicalise_numbers(v))).collect())
        }
        other => other,
    }
}

fn space_entry(space: &dyn Space) -> Result<Value> {
    let topology = Topology::materialize(space, 4096)?;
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
        "axisSizes": space.axis_sizes(),
        "cellCount": space.cell_count(),
        "kind": canonicalise_numbers(json!(space.kind())),
        "rowStart": topology.row_start(),
        "targets": topology.targets(),
        "sources": topology.sources(),
        "reverseEdge": topology.reverse_edge(),
        "centres": centres,
        "cellContaining": containing,
        "cellsWithin(0, 2)": cells_within(space, 0, 2)?,
    }))
}

fn sample_orbital_space() -> Result<OrbitalSystemSpace> {
    OrbitalSystemSpace::new(
        "Eta Leporis",
        vec![
            OrbitalBodySpec {
                name: "Eta Leporis".to_owned(),
                body_kind: OrbitalBodyKind::Star,
                semi_major_au: 0.0,
                initial_angle_rad: 0.0,
                angular_velocity_rad_per_tick: 0.0,
                z_au: 0.0,
            },
            OrbitalBodySpec {
                name: "Quin".to_owned(),
                body_kind: OrbitalBodyKind::RockyDead,
                semi_major_au: 1.4,
                initial_angle_rad: 0.25,
                angular_velocity_rad_per_tick: 0.005,
                z_au: 0.0,
            },
            OrbitalBodySpec {
                name: "Sector 0".to_owned(),
                body_kind: OrbitalBodyKind::TopopolisSector,
                semi_major_au: 1.9,
                initial_angle_rad: 0.0,
                angular_velocity_rad_per_tick: 0.002,
                z_au: 0.02,
            },
            OrbitalBodySpec {
                name: "Sector 1".to_owned(),
                body_kind: OrbitalBodyKind::TopopolisSector,
                semi_major_au: 1.9,
                initial_angle_rad: 2.0,
                angular_velocity_rad_per_tick: 0.002,
                z_au: -0.02,
            },
            OrbitalBodySpec {
                name: "Dock 0".to_owned(),
                body_kind: OrbitalBodyKind::SpaceDock,
                semi_major_au: 1.9,
                initial_angle_rad: 1.0,
                angular_velocity_rad_per_tick: 0.002,
                z_au: 0.0,
            },
        ],
        DEFAULT_SECONDS_PER_TICK,
    )
}

/// The axis extents of the golden continuous spaces, taken in order for each dimension: whole and fractional lengths, some that the bins divide and some they do not.
const CONTINUOUS_EXTENTS: [f64; 4] = [3.0, 2.5, 1.75, 2.0];
/// The bin sizes of the golden continuous spaces: one that divides every extent's whole part and one that divides none of them.
const CONTINUOUS_BINS: [f64; 2] = [1.0, 0.75];

/// The wrap patterns of a golden continuous space, each with its label: every axis wrapped, every axis bounded, and from two dimensions alternating with the first axis wrapped.
fn continuous_wrap_patterns(dimensions: usize) -> Vec<(&'static str, Vec<bool>)> {
    let mut patterns =
        vec![("wrapped", vec![true; dimensions]), ("bounded", vec![false; dimensions])];
    if dimensions > 1 {
        patterns.push(("mixed", (0..dimensions).map(|axis| axis.is_multiple_of(2)).collect()));
    }
    patterns
}

/// Compressed rows, centres and point lookups of cubic, hexagonal, geodesic, network, topopolis, orbital and continuous spaces.
///
/// # Errors
///
/// Never in practice: every shape is valid.
pub fn spaces() -> Result<Value> {
    let mut out = Map::new();
    let sizes = [1_u64, 2, 3];
    for dimensions in 1..=4_usize {
        for wrap in [false, true] {
            for neighbourhood in [Neighbourhood::Moore, Neighbourhood::VonNeumann] {
                for size in sizes {
                    if dimensions == 4 && size > 2 {
                        continue;
                    }
                    let axes: Vec<Axis> = (0..dimensions)
                        .map(|axis| {
                            let extra = u64::from(!axis.is_multiple_of(2));
                            Axis { size: size + extra, wrap }
                        })
                        .collect();
                    let name = format!(
                        "cubic {dimensions}d size {size} {} {neighbourhood:?}",
                        if wrap { "wrapped" } else { "bounded" }
                    );
                    out.insert(name, space_entry(&CubicLattice::new(&axes, neighbourhood)?)?);
                }
            }
        }
    }
    for (columns, rows) in [(1_u64, 1_u64), (2, 3), (3, 3), (5, 4)] {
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
    let network = NetworkSpace::small_world(16, 2, 0.25, &mut Rng::new(77))?;
    out.insert("network small world 16".to_owned(), space_entry(&network)?);
    let topopolis = TopopolisSpace::new(TopopolisSpec {
        strands: 3,
        twists: 2,
        segments: 12,
        segment_length_miles: 560.0,
        tube_radius_miles: 56.0,
        orbit_radius_au: 1.9,
        braid_radius_au: 0.04,
        axial_cells: 1,
        circumferential_cells: 4,
        radial_shells: 1,
    })?;
    out.insert("topopolis sample".to_owned(), space_entry(&topopolis)?);
    out.insert("orbital sample".to_owned(), space_entry(&sample_orbital_space()?)?);
    for dimensions in 1..=CONTINUOUS_EXTENTS.len() {
        for (label, wraps) in continuous_wrap_patterns(dimensions) {
            for bin in CONTINUOUS_BINS {
                // The finer bin in four dimensions has a topology many times larger than every other space's, as the largest cubic lattices are left out in four dimensions.
                if dimensions == CONTINUOUS_EXTENTS.len() && bin < 1.0 {
                    continue;
                }
                let axes: Vec<ContinuousAxis> = CONTINUOUS_EXTENTS
                    .iter()
                    .zip(&wraps)
                    .take(dimensions)
                    .map(|(&extent, &wrap)| ContinuousAxis { extent, wrap })
                    .collect();
                out.insert(
                    format!("continuous {dimensions}d {label} bin {bin}"),
                    space_entry(&ContinuousSpace::new(&axes, bin)?)?,
                );
            }
        }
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
            let from = u64::from(generator.next_int(count)?);
            let to = u64::from(generator.next_int(count)?);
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
        snapshots.insert(format!("{ticks:03}"), json!(base64(&world.serialise()?)?));
    }
    let mut world = make()?;
    let mut probes = Vec::new();
    for _ in 0..PROBED_TICKS {
        world.step()?;
        probes.push(bits_all(probe(&mut world)?));
    }
    Ok(json!({ "snapshots": snapshots, "probesAfterEachTick": probes }))
}

fn sparse_signals_world() -> Result<World> {
    let space = Arc::new(CubicLattice::new(&[Axis::wrapped(128)], Neighbourhood::VonNeumann)?);
    let seg = KindSpec::anchored_sparse("seg", 16)
        .field(
            "energy",
            FieldSpec::f64(0.0).conserved(0.125).generated(motes::GeneratorSpec::new(
                42,
                16,
                |cell, _, _| Ok(js::u64_to_f64((cell % 8) + 1) * 0.5),
            )),
        )
        .field("alert", FieldSpec::f64(0.0));
    let ping = SystemSpec::active("ping", "seg", UpdateMode::Synchronous, 1, |mote| {
        let slot = mote.slot();
        if mote.tick() == 0 && slot == 10 {
            mote.emit(Signal {
                deliver_tick: 2,
                source: slot,
                target: 90,
                channel: 0,
                kind: 1,
                payload: [1.5, 0.0, 0.0, 0.0],
            })?;
        }
        let added: f64 = mote
            .signals_here()?
            .iter()
            .map(|sig| {
                let [delta, ..] = sig.payload;
                delta
            })
            .sum();
        if added != 0.0 {
            let next = mote.get("alert")? + added;
            mote.set("alert", next)?;
        }
        if slot == 10 {
            let next_cell = (slot + 1) % 128;
            mote.transfer("energy", slot, next_cell, 0.25)?;
        }
        Ok(())
    });
    let mut world =
        World::new(WorldSpec { space, seed: 5, kinds: vec![seg], systems: vec![ping] })?;
    world.add_focus(0, 10, 1)?;
    Ok(world)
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
        let mut values = vec![world.total("patch", "mud")?, js::u64_to_f64(world.count("walker")?)];
        for slot in 0..worlds::cross_writes::WALKERS {
            values.extend(world.position_of("walker", slot)?);
        }
        Ok(values)
    };
    let sparse_probe = |world: &mut World| -> Result<Vec<f64>> {
        Ok(vec![
            world.read("seg", 10, "energy")?,
            world.read("seg", 11, "energy")?,
            world.read("seg", 90, "alert")?,
            js::usize_to_f64(world.materialised_chunk_count("seg")?),
        ])
    };
    Ok(json!({
        "rich seed 1": world_entry(&|| worlds::rich::seeded(1), &worlds::rich::probe)?,
        "rich seed 7": world_entry(&|| worlds::rich::seeded(7), &worlds::rich::probe)?,
        "generated": world_entry(&|| World::new(worlds::generated::spec()?), &generated_probe)?,
        "occupants": world_entry(&worlds::occupants::populated, &occupants_probe)?,
        "cross writes": world_entry(&worlds::cross_writes::populated, &mud)?,
        "sparse signals": world_entry(&sparse_signals_world, &sparse_probe)?,
        "radius": world_entry(&worlds::radius::populated, &worlds::radius::probe)?,
        "drawing": world_entry(&worlds::drawing::populated, &worlds::drawing::probe)?,
        "hex drawing": world_entry(&worlds::hex_drawing::populated, &worlds::drawing::probe)?,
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
            .map_err(|error| Error::InvalidArgument(error.to_string()))?;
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
                "metricsDigest": digest_doubles(&metrics),
                "best": bits(best),
            }),
        );
    }
    Ok(Value::Object(entries))
}

/// The search settings of the numerical searchers' golden logs.
const NUMERIC_BATCH: usize = 8;
const CMAES_SEED: u32 = 3;
const CMAES_BUDGET: usize = 160;
const BAYESIAN_SEED: u32 = 2;
const BAYESIAN_BUDGET: usize = 12;
const MORRIS_TRAJECTORIES: usize = 8;
const SOBOL_ROWS: usize = 256;
const SOBOL_RESAMPLES: usize = 20;
const NUMERIC_SEED: u32 = 1;

/// A search log as the first objective of every evaluation (as bit patterns) and a digest of every parameter value of the log, in order.
fn search_log(result: &SearchResult) -> Result<Value> {
    let mut values = Vec::new();
    for record in &result.log {
        for (_, value) in record.candidate.values.iter() {
            values.push(value.as_number().ok_or_else(|| {
                Error::Range("a golden search has only numeric parameters".to_owned())
            })?);
        }
    }
    let objectives = result.evaluations.iter().filter_map(|e| e.objectives.first().copied());
    Ok(json!({
        "evaluations": result.evaluations.len(),
        "objectives": bits_all(objectives),
        "valuesDigest": digest_doubles(&values),
    }))
}

fn numeric_search_options(
    problem: &Benchmark,
    budget: usize,
    seed: u32,
    searcher: Arc<SearcherFactory>,
    batch_size: usize,
) -> SearchOptions {
    let mut options = SearchOptions::new(
        problem.space.clone(),
        problem.objectives.clone(),
        searcher,
        Arc::clone(&problem.evaluate),
        budget,
        1,
        seed,
    );
    options.batch_size = batch_size;
    options
}

fn index_bits(estimates: &[motes::search::sensitivity::sobol_indices::IndexEstimate]) -> Value {
    Value::Array(
        estimates
            .iter()
            .map(|e| json!({ "value": bits(e.value), "interval": bits_all(e.interval) }))
            .collect(),
    )
}

/// The golden values of the numerical searchers and sensitivity analyses.
///
/// They are the logs of fixed CMA-ES and Bayesian searches and the indices of fixed Morris and Sobol analyses as bit patterns, with the numerical building blocks they rest on (an eigendecomposition, a Cholesky factor, a Gaussian process likelihood and the normal distribution).
///
/// # Errors
///
/// Whatever the searches and analyses return.
pub fn search_numeric() -> Result<Value> {
    let cmaes_problem = benchmarks::rosenbrock(2);
    let cmaes = run_search(&numeric_search_options(
        &cmaes_problem,
        CMAES_BUDGET,
        CMAES_SEED,
        Arc::new(|context| Ok(Box::new(CmaesSearcher::new(CmaesOptions::new(context.clone()))?))),
        NUMERIC_BATCH,
    ))?;
    let bayesian_problem = benchmarks::multimodal_1d();
    let bayesian = run_search(&numeric_search_options(
        &bayesian_problem,
        BAYESIAN_BUDGET,
        BAYESIAN_SEED,
        Arc::new(|context| {
            Ok(Box::new(BayesianSearcher::new(BayesianOptions::new(context.clone()))?))
        }),
        1,
    ))?;
    let screened = morris(
        &MorrisOptions {
            dimension: 3,
            levels: 4,
            trajectories: MORRIS_TRAJECTORIES,
            seed: NUMERIC_SEED,
        },
        |point| {
            let [a, b, c] = coordinates::<3>(point)?;
            Ok(a + times(b, b) + math::sin(times(3.0, c))?)
        },
    )?;
    let pi = core::f64::consts::PI;
    let ishigami = sobol(
        &SobolIndicesOptions {
            dimension: 3,
            samples: SOBOL_ROWS,
            seed: NUMERIC_SEED,
            resamples: Some(SOBOL_RESAMPLES),
        },
        |point| {
            let x: Vec<f64> = point.iter().map(|u| -pi + times(2.0 * pi, *u)).collect();
            let [x1, x2, x3] = coordinates::<3>(&x)?;
            let first = math::sin(x1)?;
            let second = math::sin(x2)?;
            let third = math::pow_int(x3, 4);
            Ok(first + times(7.0, times(second, second)) + times(times(0.1, third), first))
        },
    )?;
    let symmetric = vec![
        vec![4.0, 1.0, -2.0, 0.5],
        vec![1.0, 3.0, 0.0, 1.5],
        vec![-2.0, 0.0, 5.0, -1.0],
        vec![0.5, 1.5, -1.0, 2.0],
    ];
    let eigen = symmetric_eigen(&symmetric)?;
    let factor = cholesky(&[vec![4.0, 2.0, 0.6], vec![2.0, 5.0, 1.0], vec![0.6, 1.0, 3.0]])?;
    let process = GaussianProcess::fit(
        &[vec![0.0], vec![0.15], vec![0.4], vec![0.55], vec![0.8], vec![1.0]],
        &[0.0, 0.7, 0.9, 0.4, -0.5, -0.9],
        &Hyperparameters { length_scales: vec![0.3], signal_variance: 1.0, noise_variance: 1e-4 },
    )?;
    let prediction = process.predict(&[0.3])?;
    let cdf_arguments = [-8.0, -5.0, -1.96, -0.5, 0.0, 0.5, 1.0, 1.96, 2.8, 3.0, 5.0];
    Ok(json!({
        "cmaes": search_log(&cmaes)?,
        "bayesian": search_log(&bayesian)?,
        "morris": screened
            .iter()
            .map(|own| json!({
                "mu": bits(own.mu),
                "muStar": bits(own.mu_star),
                "sigma": bits(own.sigma),
                "effects": bits_all(own.effects.iter().copied()),
            }))
            .collect::<Vec<Value>>(),
        "sobol": {
            "firstOrder": index_bits(&ishigami.first_order),
            "total": index_bits(&ishigami.total),
            "variance": bits(ishigami.variance),
        },
        "linearAlgebra": {
            "eigenvalues": bits_all(eigen.values.iter().copied()),
            "eigenvectors": bits_all(eigen.vectors.iter().flatten().copied()),
            "cholesky": bits_all(factor.iter().flatten().copied()),
        },
        "gaussianProcess": {
            "logMarginalLikelihood": bits(process.log_marginal_likelihood),
            "mean": bits(prediction.mean),
            "variance": bits(prediction.variance),
            "normalCdf": bits_all(cdf_arguments.iter().map(|z| normal_cdf(*z))),
        },
    }))
}

/// Cross-language model snapshot digests matching the Python and TypeScript examples.
///
/// # Errors
///
/// Whatever instantiating or running the 4 reference models returns.
pub fn cross_language_models() -> Result<Value> {
    const SEED: u32 = 7;
    const TICKS: u64 = 25;
    let specs = [
        ("flocking", "flocking"),
        ("forest-fire", "forest_fire"),
        ("heat-diffusion", "heat_diffusion"),
        ("life", "life"),
    ];
    let mut entries = Map::new();
    for (id, module) in specs {
        let model = model_by_id(id)?;
        let mut instance = instantiate(&model, &Values::new(), SEED)?;
        instance.run(TICKS)?;
        let digest_hex = digest::fnv1a64(&instance.serialise()?);
        entries.insert(
            id.to_owned(),
            json!({
                "digest": digest_hex,
                "module": module,
            }),
        );
    }
    Ok(json!({
        "models": entries,
        "seed": SEED,
        "ticks": TICKS,
    }))
}

/// The unified schema-locked v3 manifest covering primitives, spaces, worlds, searches, baselines, and cross-language models.
///
/// # Errors
///
/// Whatever building any section returns.
pub fn v3_manifest() -> Result<Value> {
    Ok(json!({
        "baselines": crate::baselines::all()?,
        "crossLanguageModels": cross_language_models()?,
        "formatVersion": MANIFEST_FORMAT_VERSION,
        "maths": maths()?,
        "noise": noise()?,
        "rng": rng()?,
        "schemaHash": manifest_schema_hash(),
        "search": searches()?,
        "searchNumeric": search_numeric()?,
        "spaces": spaces()?,
        "transfers": transfers()?,
        "worlds": worlds()?,
    }))
}

/// Every golden file: its name and its canonical value.
///
/// # Errors
///
/// As [`v3_manifest`].
pub fn files() -> Result<Vec<(&'static str, Value)>> {
    Ok(vec![("v3_manifest.json", v3_manifest()?)])
}

/// The text of a golden file: `JSON.stringify(value, null, 2)` form (two-space indentation, one member or element per line) with sorted keys and a final newline, the canonical form the repository's JSON lint enforces.
#[must_use]
pub fn render(value: &Value) -> String {
    let mut text = format!("{value:#}");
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
