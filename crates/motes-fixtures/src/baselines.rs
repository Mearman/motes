//! The stored baselines of the shipped models: the metrics each model reaches from its default parameters, for each of the baseline seeds and the model's tick count.
//!
//! The manifest holds each model's baselines keyed by seed, one entry for every seed of [`BASELINE_SEEDS`]; that constant is the one definition of the set, and the bindings' tests read the seeds they check from the manifest, which the structural test here keeps equal to it.
//!
//! Each baseline also holds the readout of each agent layer then, in layer order: the kind, the number of motes and an FNV-1a digest of the little-endian bytes of each array, the slots taken as doubles; and the FNV-1a digest of the world's snapshot, taken after the metrics are read, since reading a generated field realises its chunks, which the snapshot records.
//!
//! The file is canonical JSON with sorted keys, like the golden files. Each metric holds its double twice: `bits`, the 16 hex digits of its bit pattern, which the test compares, and `value`, the same number as JSON for a reader, written in its RFC 8785 form (the shortest decimal that parses back to those bits) and left out in the rare case `serde_json` cannot write that form. Regenerate the file with `cargo run -p motes --example baselines` after a deliberate change to a model, and review the diff: a baseline moving is a behaviour change.

use motes::model::{AgentData, ModelDefinition, instantiate, models};
use motes::search::parameter::Values;
use motes::{Result, js};
use serde_json::{Map, Value, json};

use crate::digest::{digest_doubles, fnv1a64};
use crate::golden::bits;

/// The seeds every model's baseline is stored for, distinct and in ascending order: the one definition of the set, shared through the manifest by the Rust, WebAssembly and Python tests.
pub const BASELINE_SEEDS: [u32; 3] = [1, 2, 3];

/// The seed the gallery and application checks compare a single baseline at: the first of [`BASELINE_SEEDS`].
pub const BASELINE_SEED: u32 = BASELINE_SEEDS[0];

/// The unified v3 manifest's path relative to the `motes` crate's manifest directory.
pub const PATH: [&str; 3] = ["tests", "golden", "v3_manifest.json"];

/// The text ECMAScript's `Number::toString` (and so RFC 8785) gives a finite double, from the shortest round-trip digits `serde_json` writes.
fn canonical_text(value: f64) -> Option<String> {
    let shortest = serde_json::to_string(&value).ok()?;
    let (negative, unsigned) =
        shortest.strip_prefix('-').map_or((false, shortest.as_str()), |rest| (true, rest));
    let exponential_found = unsigned.split_once('e');
    let exponential = exponential_found.unwrap_or((unsigned, "0"));
    let (mantissa, exponent) = exponential;
    let exponent: i64 = exponent.parse().ok()?;
    let decimal_found = mantissa.split_once('.');
    let decimal = decimal_found.unwrap_or((mantissa, ""));
    let (whole, fraction) = decimal;
    let joined = format!("{whole}{fraction}");
    let digits = joined.trim_start_matches('0');
    let leading_zeros = i64::try_from(joined.len() - digits.len()).ok()?;
    let digits = digits.trim_end_matches('0');
    if digits.is_empty() {
        return Some("0".to_owned());
    }
    // The value is 0.d1d2...dk times 10^point.
    let point = i64::try_from(whole.len()).ok()? - leading_zeros + exponent;
    let count = i64::try_from(digits.len()).ok()?;
    let body = if count <= point && point <= 21 {
        format!("{digits}{}", "0".repeat(usize::try_from(point - count).ok()?))
    } else if 0 < point && point <= 21 {
        let (head, tail) = digits.split_at(usize::try_from(point).ok()?);
        format!("{head}.{tail}")
    } else if -6 < point && point <= 0 {
        format!("0.{}{digits}", "0".repeat(usize::try_from(-point).ok()?))
    } else {
        let (first, rest) = digits.split_at(1);
        let power = point - 1;
        let sign = if power > 0 { "+" } else { "-" };
        let rest = if rest.is_empty() { String::new() } else { format!(".{rest}") };
        format!("{first}{rest}e{sign}{}", power.abs())
    };
    Some(if negative { format!("-{body}") } else { body })
}

/// A double as a JSON number for a reader, or `None` when `serde_json` cannot write it in the RFC 8785 form the repository's JSON lint requires (the bits stay authoritative either way).
fn readable(value: f64) -> Option<Value> {
    let number =
        js::exact_u64(value.abs()).and_then(|whole| i64::try_from(whole).ok()).map_or_else(
            || json!(value),
            |whole| if value < 0.0 { json!(-whole) } else { json!(whole) },
        );
    (Some(number.to_string()) == canonical_text(value)).then_some(number)
}

/// The readout of one agent layer as a baseline holds it: the number of motes and a digest of each array, so every bit of every position and drawn field is pinned in a few lines.
fn agents_entry(kind: &str, data: &AgentData) -> Value {
    let slots: Vec<f64> = data.slots.iter().map(|slot| js::u64_to_f64(*slot)).collect();
    json!({
        "colour": digest_doubles(&data.colour),
        "count": data.slots.len(),
        "heading": digest_doubles(&data.heading),
        "kind": kind,
        "positions": digest_doubles(&data.positions),
        "size": digest_doubles(&data.size),
        "slots": digest_doubles(&slots),
    })
}

/// The baseline of one model at one seed, after `baseline_ticks` ticks from its defaults and `seed`.
///
/// It holds the metrics, the readout of each agent layer and the digest of the snapshot, taken once the metrics and agents are read.
///
/// # Errors
///
/// Whatever building or running the model, or reading its agents, returns.
pub fn baseline_for(model: &ModelDefinition, seed: u32) -> Result<Value> {
    let mut instance = instantiate(model, &Values::new(), seed)?;
    instance.run(model.baseline_ticks)?;
    let metrics = instance.metrics()?;
    let mut entries = Map::new();
    for (name, value) in metrics {
        let mut metric = Map::new();
        metric.insert("bits".to_owned(), bits(value));
        if let Some(number) = readable(value) {
            metric.insert("value".to_owned(), number);
        }
        entries.insert(name, Value::Object(metric));
    }
    let kinds: Vec<String> = instance.agents.iter().map(|layer| layer.kind.clone()).collect();
    let mut agents = Vec::with_capacity(kinds.len());
    for (index, kind) in kinds.iter().enumerate() {
        agents.push(agents_entry(kind, &instance.agent_data(index)?));
    }
    Ok(json!({
        "agents": agents,
        "digest": fnv1a64(&instance.serialise()?),
        "metrics": entries,
        "seed": seed,
        "ticks": model.baseline_ticks,
    }))
}

/// The baselines of every registered model, keyed by model id and then by the decimal text of each seed of [`BASELINE_SEEDS`].
///
/// # Errors
///
/// As [`baseline_for`].
pub fn all() -> Result<Value> {
    let mut entries = Map::new();
    for model in models()? {
        let mut by_seed = Map::new();
        for seed in BASELINE_SEEDS {
            by_seed.insert(seed.to_string(), baseline_for(&model, seed)?);
        }
        entries.insert(model.id.clone(), Value::Object(by_seed));
    }
    Ok(Value::Object(entries))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_text_writes_numbers_as_ecmascript_does() {
        let cases: [(f64, &str); 10] = [
            (301.0, "301"),
            (0.130_642_361_111_111_1, "0.1306423611111111"),
            (-0.0, "0"),
            (1e21, "1e+21"),
            (1e20, "100000000000000000000"),
            (0.000_001, "0.000001"),
            (1e-7, "1e-7"),
            (-1.5e-9, "-1.5e-9"),
            (123.456, "123.456"),
            (1.234_5e25, "1.2345e+25"),
        ];
        for (value, text) in cases {
            assert_eq!(canonical_text(value).as_deref(), Some(text), "{value}");
        }
    }

    #[test]
    fn readable_keeps_only_numbers_written_in_canonical_form() {
        assert_eq!(readable(301.0), Some(json!(301)));
        assert_eq!(readable(-2.0), Some(json!(-2)));
        assert_eq!(readable(0.5), Some(json!(0.5)));
        assert_eq!(readable(1e300), Some(json!(1e300)));
    }
}
