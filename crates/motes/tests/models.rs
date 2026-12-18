//! The model contract and the shipped models: definition checks, the Game of Life's patterns, determinism and resumption, and every model reproducing its stored baseline.

use motes::cubic::{Axis, CubicLattice, Neighbourhood};
use motes::model::life::{ALIVE, CELL, life, life_spec};
use motes::model::{
    AgentColour, LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance, PaletteName,
    define_model, evaluate_model, instantiate, models, resolve_values,
};
use motes::search::parameter::{ParameterSpace, ParameterSpec, Values};
use motes::search::run::Metrics;
use motes::{CellId, FieldSpec, KindSpec, SystemSpec, World, WorldSpec, js};
use motes_fixtures::{baselines, golden};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::sync::Arc;

type TestResult = Result<(), Box<dyn std::error::Error>>;

/// The member of a JSON value at a JSON pointer, or an error naming the pointer.
fn at<'a>(value: &'a Value, pointer: &str) -> Result<&'a Value, Box<dyn std::error::Error>> {
    value.pointer(pointer).ok_or_else(|| format!("no {pointer} in the fixture").into())
}

const RING_SIZE: f64 = 6.0;
/// `RING_SIZE` as a cell count.
const RING_CELLS: u64 = 6;
const STEPS: u64 = 7;
const SEED_A: u32 = 11;
const SEED_B: u32 = 12;
const HIGH: f64 = 10.0;
const OUT_OF_RANGE: f64 = 11.0;
const FRACTION: f64 = 2.5;
const DEFAULT_RATE: f64 = 0.5;

/// A small model whose only behaviour is a random walk of one counter, so its metrics depend on the seed.
fn toy() -> ModelDefinition {
    ModelDefinition {
        id: "toy".to_owned(),
        title: "Toy".to_owned(),
        summary: "A test model.".to_owned(),
        category: ModelCategory::Lattice,
        parameters: ParameterSpace::new()
            .with("mode", ParameterSpec::choice(["a", "b"]))
            .with("rate", ParameterSpec::real(0.0, 1.0))
            .with("size", ParameterSpec::integer(1.0, HIGH)),
        defaults: Values::new()
            .with("mode", "a")
            .with("rate", DEFAULT_RATE)
            .with("size", RING_SIZE),
        baseline_ticks: STEPS,
        build: Arc::new(|values, seed| {
            let rate = values.number("rate")?;
            let space = Arc::new(CubicLattice::new(
                &[Axis::wrapped(RING_CELLS)],
                Neighbourhood::VonNeumann,
            )?);
            let step = SystemSpec::sequential("step", "c", move |mote| {
                let draw = mote.rng().next_float();
                let step = rate * draw;
                let next = mote.get("n")? + step;
                mote.set("n", next)
            });
            let spec = WorldSpec {
                space: space.clone(),
                seed,
                kinds: vec![KindSpec::anchored("c").field("n", FieldSpec::f64(0.0))],
                systems: vec![step],
            };
            let layers = vec![LayerSpec {
                kind: "c".to_owned(),
                field: "n".to_owned(),
                label: "n".to_owned(),
                palette: PaletteName::Sequential,
                range: LayerRange::Auto,
            }];
            Ok(ModelInstance::new(World::new(spec)?, space, layers, Vec::new(), |world| {
                Ok(Metrics::from([("total".to_owned(), world.total("c", "n")?)]))
            }))
        }),
    }
}

#[test]
fn resolve_values_fills_from_the_defaults_and_lets_chosen_values_win() -> TestResult {
    let model = define_model(toy())?;
    let expected =
        Values::new().with("mode", "a").with("rate", DEFAULT_RATE).with("size", RING_SIZE);
    assert_eq!(resolve_values(&model, &Values::new())?, expected);
    assert_eq!(
        resolve_values(&model, &Values::new().with("mode", "b"))?,
        Values::new().with("mode", "b").with("rate", DEFAULT_RATE).with("size", RING_SIZE)
    );
    Ok(())
}

#[test]
fn resolve_values_rejects_unknown_names_bad_numbers_fractions_and_non_choices() -> TestResult {
    let model = define_model(toy())?;
    let bad = [
        Values::new().with("nope", 1.0),
        Values::new().with("size", OUT_OF_RANGE),
        Values::new().with("size", FRACTION),
        Values::new().with("rate", -1.0),
        Values::new().with("rate", f64::NAN),
        Values::new().with("mode", "c"),
        Values::new().with("rate", "fast"),
    ];
    let accepted: Vec<&Values> =
        bad.iter().filter(|values| resolve_values(&model, values).is_ok()).collect();
    assert!(accepted.is_empty(), "accepted {accepted:?}");
    Ok(())
}

#[test]
fn define_model_rejects_a_missing_or_out_of_range_default() {
    let mut missing = toy();
    missing.defaults = Values::new().with("mode", "a").with("rate", DEFAULT_RATE);
    assert!(define_model(missing).is_err());
    let mut outside = toy();
    outside.defaults =
        Values::new().with("mode", "a").with("rate", DEFAULT_RATE).with("size", OUT_OF_RANGE);
    assert!(define_model(outside).is_err());
}

#[test]
fn instantiate_builds_a_world_at_tick_zero_with_the_models_layers() -> TestResult {
    let instance = instantiate(&define_model(toy())?, &Values::new(), SEED_A)?;
    assert_eq!(instance.tick(), 0);
    assert_eq!(instance.layers.iter().map(|layer| layer.field.as_str()).collect::<Vec<_>>(), ["n"]);
    Ok(())
}

#[test]
fn evaluate_model_is_deterministic_for_a_seed_and_varies_across_seeds() -> TestResult {
    let model = define_model(toy())?;
    let first = evaluate_model(&model, &Values::new(), SEED_A, STEPS)?;
    assert_eq!(evaluate_model(&model, &Values::new(), SEED_A, STEPS)?, first);
    assert_ne!(evaluate_model(&model, &Values::new(), SEED_B, STEPS)?, first);
    Ok(())
}

#[test]
fn evaluate_model_uses_chosen_values() -> TestResult {
    let model = define_model(toy())?;
    let metrics = evaluate_model(&model, &Values::new().with("rate", 0.0), SEED_A, STEPS)?;
    assert_eq!(metrics, Metrics::from([("total".to_owned(), 0.0)]));
    Ok(())
}

const SIDE: u64 = 8;
const SEED: u32 = 3;
const GLIDER_PERIOD: u64 = 4;
const PERIOD_TWO: u64 = 2;

fn patterns() -> Result<Value, Box<dyn std::error::Error>> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/life-patterns.json");
    Ok(serde_json::from_str(&std::fs::read_to_string(path)?)?)
}

fn pattern(name: &str) -> Result<Vec<(CellId, CellId)>, Box<dyn std::error::Error>> {
    let cells: Vec<[CellId; 2]> =
        serde_json::from_value(at(&patterns()?, &format!("/{name}"))?.clone())?;
    Ok(cells.into_iter().map(<(CellId, CellId)>::from).collect())
}

fn empty() -> Result<ModelInstance, Box<dyn std::error::Error>> {
    let side = js::u64_to_f64(SIDE);
    Ok(instantiate(&life()?, &Values::new().with("density", 0.0).with("size", side), SEED)?)
}

fn place(world: &mut World, cells: &[(CellId, CellId)]) -> TestResult {
    for (x, y) in cells {
        world.write(CELL, x + y * SIDE, ALIVE, 1.0)?;
    }
    Ok(())
}

fn living_cells(world: &World) -> Result<BTreeSet<(CellId, CellId)>, motes::Error> {
    let mut found = BTreeSet::new();
    for cell in 0..SIDE * SIDE {
        if js::equal(world.read(CELL, cell, ALIVE)?, 1.0) {
            found.insert((cell % SIDE, cell / SIDE));
        }
    }
    Ok(found)
}

#[test]
fn life_keeps_a_block_still() -> TestResult {
    let mut instance = empty()?;
    place(instance.world_mut()?, &pattern("block")?)?;
    let before = living_cells(instance.world()?)?;
    instance.run(PERIOD_TWO)?;
    assert_eq!(living_cells(instance.world()?)?, before);
    Ok(())
}

#[test]
fn life_flips_a_blinker_every_tick_and_returns_after_two() -> TestResult {
    let mut instance = empty()?;
    let blinker = pattern("blinker")?;
    place(instance.world_mut()?, &blinker)?;
    let start = living_cells(instance.world()?)?;
    instance.step()?;
    let flipped = living_cells(instance.world()?)?;
    assert_ne!(flipped, start);
    assert_eq!(flipped.len(), blinker.len());
    instance.step()?;
    assert_eq!(living_cells(instance.world()?)?, start);
    Ok(())
}

#[test]
fn life_moves_a_glider_one_cell_diagonally_every_four_ticks() -> TestResult {
    let mut instance = empty()?;
    let glider = pattern("glider")?;
    place(instance.world_mut()?, &glider)?;
    instance.run(GLIDER_PERIOD)?;
    let moved: BTreeSet<(CellId, CellId)> = glider.iter().map(|(x, y)| (x + 1, y + 1)).collect();
    assert_eq!(living_cells(instance.world()?)?, moved);
    Ok(())
}

#[test]
fn life_reports_the_number_and_share_of_living_cells() -> TestResult {
    let mut instance = empty()?;
    let block = pattern("block")?;
    place(instance.world_mut()?, &block)?;
    let count = js::usize_to_f64(block.len());
    assert_eq!(
        instance.metrics()?,
        Metrics::from([
            ("alive".to_owned(), count),
            ("density".to_owned(), count / js::u64_to_f64(SIDE * SIDE)),
        ])
    );
    Ok(())
}

#[test]
fn life_resumes_from_a_snapshot_to_the_uninterrupted_run() -> TestResult {
    let model = life()?;
    let values = Values::new().with("size", 24.0);
    let mut uninterrupted = instantiate(&model, &values, SEED_A)?;
    uninterrupted.run(40)?;
    let mut first = instantiate(&model, &values, SEED_A)?;
    first.run(17)?;
    let bytes = first.serialise()?;
    let resolved = resolve_values(&model, &values)?;
    let mut resumed = World::restore(life_spec(&resolved, SEED_A)?, &bytes)?;
    resumed.run(23)?;
    assert_eq!(resumed.tick(), uninterrupted.tick());
    assert_eq!(resumed.serialise()?, uninterrupted.serialise()?);
    Ok(())
}

#[test]
fn life_is_deterministic_for_a_seed_and_varies_across_seeds() -> TestResult {
    let model = life()?;
    let values = Values::new().with("size", 16.0);
    let first = evaluate_model(&model, &values, SEED_A, 20)?;
    assert_eq!(evaluate_model(&model, &values, SEED_A, 20)?, first);
    assert_ne!(evaluate_model(&model, &values, SEED_B, 20)?, first);
    Ok(())
}

#[test]
fn the_registry_has_unique_ids_of_lower_case_words_and_hyphens() -> TestResult {
    let ids: Vec<String> = models()?.into_iter().map(|model| model.id).collect();
    let unique: BTreeSet<&String> = ids.iter().collect();
    assert_eq!(unique.len(), ids.len());
    let malformed: Vec<&String> = ids
        .iter()
        .filter(|id| {
            id.split('-')
                .any(|word| word.is_empty() || !word.bytes().all(|b| b.is_ascii_lowercase()))
        })
        .collect();
    assert!(malformed.is_empty(), "malformed ids {malformed:?}");
    Ok(())
}

const REFRESH: &str = "if the change is deliberate, refresh with `cargo run -p motes --example baselines` and review the diff";

fn stored_baselines() -> Result<Value, Box<dyn std::error::Error>> {
    let path = baselines::PATH
        .iter()
        .fold(Path::new(env!("CARGO_MANIFEST_DIR")).to_path_buf(), |path, part| path.join(part));
    let manifest: Value = serde_json::from_str(&std::fs::read_to_string(path)?)?;
    Ok(at(&manifest, "/baselines")?.clone())
}

#[test]
fn every_model_reproduces_its_stored_baseline_exactly_at_every_baseline_seed() -> TestResult {
    let stored = stored_baselines()?;
    let built = baselines::all()?;
    assert_eq!(golden::first_difference(&stored, &built), None, "{REFRESH}");
    Ok(())
}

#[test]
fn every_model_has_a_stored_baseline_for_each_baseline_seed_and_nothing_else() -> TestResult {
    let stored = stored_baselines()?;
    let stored_ids: Vec<&String> =
        stored.as_object().ok_or("the stored baselines are not an object")?.keys().collect();
    let mut model_ids: Vec<String> = models()?.into_iter().map(|model| model.id).collect();
    model_ids.sort();
    assert_eq!(
        stored_ids,
        model_ids.iter().collect::<Vec<_>>(),
        "a baseline for exactly the models there are; {REFRESH}"
    );
    let mut expected: Vec<String> =
        baselines::BASELINE_SEEDS.iter().map(ToString::to_string).collect();
    expected.sort();
    for (id, by_seed) in stored.as_object().into_iter().flatten() {
        let mut seeds: Vec<String> = by_seed
            .as_object()
            .ok_or("a model's baselines are not an object")?
            .keys()
            .cloned()
            .collect();
        seeds.sort();
        assert_eq!(
            seeds, expected,
            "{id} holds a baseline for exactly the baseline seeds; {REFRESH}"
        );
        for (seed, entry) in by_seed.as_object().into_iter().flatten() {
            assert_eq!(at(entry, "/seed")?.to_string(), *seed, "{id} entry keyed {seed}");
        }
    }
    let distinct: BTreeSet<u32> = baselines::BASELINE_SEEDS.iter().copied().collect();
    assert_eq!(distinct.len(), baselines::BASELINE_SEEDS.len(), "the baseline seeds are distinct");
    Ok(())
}

#[test]
fn the_baseline_entries_have_readable_numbers_matching_their_bits() -> TestResult {
    let stored = stored_baselines()?;
    let mut mismatched = Vec::new();
    for (id, by_seed) in stored.as_object().into_iter().flatten() {
        for (seed, baseline) in by_seed.as_object().into_iter().flatten() {
            for (name, metric) in at(baseline, "/metrics")?.as_object().into_iter().flatten() {
                let stored_bits = at(metric, "/bits")?;
                let readable = metric.get("value").map(|value| value.as_f64().map(golden::bits));
                if readable.is_some_and(|bits| bits.as_ref() != Some(stored_bits)) {
                    mismatched.push(format!("{id}.{seed}.{name}"));
                }
            }
        }
    }
    assert!(mismatched.is_empty(), "readable values differ from their bits: {mismatched:?}");
    Ok(())
}

fn find_tier_with_kind<'a>(
    instance: &'a ModelInstance,
    kind: &str,
) -> Result<&'a World, Box<dyn std::error::Error>> {
    for tier_idx in (0..instance.tier_count()).rev() {
        let tier = instance.tier(tier_idx)?;
        if tier.is_anchored(kind).is_ok() {
            return Ok(tier);
        }
    }
    Err(format!("kind {kind} missing from all {} tiers", instance.tier_count()).into())
}

#[test]
fn every_model_reports_finite_metrics_and_draws_fields_that_exist() -> TestResult {
    for model in models()? {
        let mut instance = instantiate(&model, &Values::new(), baselines::BASELINE_SEED)?;
        let layers = instance.layers.clone();
        for layer in layers {
            let tier = find_tier_with_kind(&instance, &layer.kind)?;
            tier.read(&layer.kind, 0, &layer.field)?;
        }
        instance.run(model.baseline_ticks)?;
        let metrics = instance.metrics()?;
        let infinite: Vec<&String> =
            metrics.iter().filter(|(_, value)| !value.is_finite()).map(|(name, _)| name).collect();
        assert!(infinite.is_empty(), "{}: non-finite metrics {infinite:?}", model.id);
    }
    Ok(())
}

#[test]
fn every_free_kind_of_every_model_is_drawn_by_an_agent_layer_of_fields_that_exist() -> TestResult {
    for model in models()? {
        let instance = instantiate(&model, &Values::new(), baselines::BASELINE_SEED)?;
        let mut free_kinds = Vec::new();
        for tier_idx in 0..instance.tier_count() {
            let tier = instance.tier(tier_idx)?;
            let dimensions = tier.space().dimensions();
            for kind in tier.kinds() {
                if !kind.anchored {
                    free_kinds.push((kind.name.clone(), dimensions, kind.clone()));
                }
            }
        }
        for (kind_name, _, _) in &free_kinds {
            assert!(
                instance.agents.iter().any(|agents| agents.kind == *kind_name),
                "{}: the free kind {} has no agent layer",
                model.id,
                kind_name
            );
        }
        for agents in &instance.agents {
            let (_, dimensions, kind) = free_kinds
                .iter()
                .find(|(name, _, _)| *name == agents.kind)
                .ok_or_else(|| format!("{}: no free kind {}", model.id, agents.kind))?;
            assert!(
                !kind.anchored,
                "{}: the agent layer {} is of an anchored kind",
                model.id, agents.label
            );
            for field in agents.fields() {
                assert!(
                    kind.fields.iter().any(|(name, _)| name == field),
                    "{}: the agent layer {} reads {field}, which {} does not have",
                    model.id,
                    agents.label,
                    kind.name
                );
            }
            if let Some(heading) = &agents.heading {
                assert_eq!(
                    heading.len(),
                    *dimensions,
                    "{}: one heading field per coordinate",
                    model.id
                );
            }
        }
    }
    Ok(())
}

#[test]
fn the_kinds_of_one_model_drawn_in_fixed_classes_are_drawn_in_different_classes() -> TestResult {
    for model in models()? {
        let instance = instantiate(&model, &Values::new(), baselines::BASELINE_SEED)?;
        let classes: Vec<u32> = instance
            .agents
            .iter()
            .filter_map(|agents| match agents.colour {
                AgentColour::Class { class } => Some(class),
                AgentColour::Field { .. } => None,
            })
            .collect();
        let distinct: BTreeSet<u32> = classes.iter().copied().collect();
        assert_eq!(distinct.len(), classes.len(), "{}: two kinds share a class", model.id);
    }
    Ok(())
}

const LAYER_MIN_VARIATION: f64 = 0.02;
const LAYER_VARIATION_DELTA: f64 = 1e-6;
const PALETTE_BUCKET_STEPS: f64 = 255.0;

fn layer_values(tier: &World, layer: &LayerSpec) -> Result<Vec<f64>, Box<dyn std::error::Error>> {
    let count = tier.count(&layer.kind)?;
    let mut values = Vec::with_capacity(js::cell_to_usize(count)?);
    for cell in 0..count {
        values.push(tier.read(&layer.kind, cell, &layer.field)?);
    }
    Ok(values)
}

/// Share of finite cells differing from the bit-exact mode by more than `LAYER_VARIATION_DELTA`.
fn significant_value_variation(values: &[f64]) -> Result<f64, Box<dyn std::error::Error>> {
    if values.is_empty() {
        return Ok(0.0);
    }
    let mut counts: BTreeMap<u64, usize> = BTreeMap::new();
    for &value in values {
        if value.is_finite() {
            let bits = (value + 0.0).to_bits();
            *counts.entry(bits).or_insert(0) += 1;
        }
    }
    let (&mode_bits, _) =
        counts.iter().max_by_key(|(_, count)| *count).ok_or("layer has no finite values")?;
    let mode = f64::from_bits(mode_bits);
    let varying = values
        .iter()
        .filter(|&&value| value.is_finite() && (value - mode).abs() > LAYER_VARIATION_DELTA)
        .count();
    Ok(js::usize_to_f64(varying) / js::usize_to_f64(values.len()))
}

/// Share of finite cells outside the dominant 8-bit palette bucket when mapped through `range`.
fn rendered_bucket_variation(values: &[f64], range: LayerRange) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let [low, high] = match range {
        LayerRange::Fixed(bounds) => bounds,
        LayerRange::Auto => {
            let mut min_value = f64::INFINITY;
            let mut max_value = f64::NEG_INFINITY;
            for &value in values {
                if value.is_finite() {
                    min_value = js::min(min_value, value);
                    max_value = js::max(max_value, value);
                }
            }
            [min_value, max_value]
        }
    };
    let span = high - low;
    let mut buckets: BTreeMap<u64, usize> = BTreeMap::new();
    let mut finite: usize = 0;
    for &value in values {
        if !value.is_finite() {
            continue;
        }
        finite += 1;
        let unit = if !span.is_finite() || span <= 0.0 {
            0.0
        } else {
            js::min(js::max((value - low) / span, 0.0), 1.0)
        };
        let bucket = (js::round(unit * PALETTE_BUCKET_STEPS) + 0.0).to_bits();
        *buckets.entry(bucket).or_insert(0) += 1;
    }
    if finite == 0 {
        return 0.0;
    }
    let mut dominant: usize = 0;
    for &count in buckets.values() {
        dominant = dominant.max(count);
    }
    js::usize_to_f64(finite - dominant) / js::usize_to_f64(finite)
}

#[test]
fn active_cell_layers_keep_their_visible_variation_through_their_palette_range() -> TestResult {
    for model in models()? {
        let mut instance = instantiate(&model, &Values::new(), baselines::BASELINE_SEED)?;
        if instance.tier_count() != 1 {
            continue;
        }
        instance.run(model.baseline_ticks)?;
        let tier = instance.tier(0)?;
        for layer in &instance.layers {
            if !tier.is_anchored(&layer.kind)? || layer.palette == PaletteName::Categorical {
                continue;
            }
            let values = layer_values(tier, layer)?;
            let raw_variation = significant_value_variation(&values)?;
            if raw_variation < LAYER_MIN_VARIATION {
                continue;
            }
            let rendered_variation = rendered_bucket_variation(&values, layer.range);
            assert!(
                rendered_variation >= LAYER_MIN_VARIATION,
                "{}.{}: raw variation {raw_variation:.4} collapsed to {rendered_variation:.4} under {:?}",
                model.id,
                layer.label,
                layer.range
            );
            if model.id == "reservoir-valley" && layer.field == "depth" {
                assert!(
                    rendered_bucket_variation(&values, LayerRange::Auto) < LAYER_MIN_VARIATION,
                    "Auto range unexpectedly preserved Reservoir valley water variation"
                );
            }
        }
    }
    Ok(())
}
