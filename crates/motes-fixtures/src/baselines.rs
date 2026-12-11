//! The stored baselines of the shipped models: the metrics each model reaches from its default parameters, the baseline seed and its own tick count.
//!
//! The file is canonical JSON with sorted keys, like the golden files. Each metric holds its double twice: `bits`, the 16 hex digits of its bit pattern, which the test compares, and `value`, the same number written as JSON for a reader (the shortest decimal that parses back to those bits). Regenerate the file with `cargo run -p motes --example baselines` after a deliberate change to a model, and review the diff: a baseline moving is a behaviour change.

use motes::Result;
use motes::model::{ModelDefinition, evaluate_model, models};
use motes::search::parameter::Values;
use serde_json::{Map, Value, json};

use crate::golden::bits;

/// The seed every stored baseline is computed from.
pub const BASELINE_SEED: u32 = 1;

/// The file's path relative to the `motes` crate's manifest directory.
pub const PATH: [&str; 3] = ["tests", "baselines", "models.json"];

/// The baseline of one model: its metrics after `baseline_ticks` ticks from its defaults and [`BASELINE_SEED`].
///
/// # Errors
///
/// Whatever building or running the model returns.
pub fn baseline_for(model: &ModelDefinition) -> Result<Value> {
    let metrics = evaluate_model(model, &Values::new(), BASELINE_SEED, model.baseline_ticks)?;
    let mut entries = Map::new();
    for (name, value) in metrics {
        entries.insert(name, json!({ "bits": bits(value), "value": value }));
    }
    Ok(json!({ "metrics": entries, "seed": BASELINE_SEED, "ticks": model.baseline_ticks }))
}

/// The baselines of every registered model, keyed by model id.
///
/// # Errors
///
/// As [`baseline_for`].
pub fn all() -> Result<Value> {
    let mut entries = Map::new();
    for model in models()? {
        entries.insert(model.id.clone(), baseline_for(&model)?);
    }
    Ok(Value::Object(entries))
}
