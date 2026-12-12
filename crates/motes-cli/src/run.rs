//! `motes run` and `motes digest`: one run of a model.

use crate::args::{DigestArgs, RunArgs};
use crate::error::{CliError, Result};
use crate::output;
use crate::params::{chosen_values, lookup_model};
use motes::model::{ModelInstance, instantiate};
use motes::search::run::Metrics;
use serde::Serialize;

const FNV_OFFSET: u64 = 0xcbf2_9ce4_8422_2325;
const FNV_PRIME: u64 = 0x0000_0100_0000_01b3;

/// The 64-bit FNV-1a hash of some bytes as 16 lower-case hexadecimal digits.
#[must_use]
pub fn fnv1a64(bytes: &[u8]) -> String {
    let mut hash = FNV_OFFSET;
    for byte in bytes {
        hash = (hash ^ u64::from(*byte)).wrapping_mul(FNV_PRIME);
    }
    format!("{hash:016x}")
}

#[derive(Serialize)]
struct Sample<'a> {
    tick: u64,
    metrics: &'a Metrics,
}

fn sample(instance: &mut ModelInstance) -> Result<()> {
    let metrics = instance.metrics()?;
    if let Some((name, _)) = metrics.iter().find(|(_, value)| !value.is_finite()) {
        return Err(CliError::failure(format!("metric {name} is not finite")));
    }
    output::json_line(&Sample { tick: instance.world.tick(), metrics: &metrics })
}

/// Runs a model and prints its metrics as JSON lines, one per `--metrics-every` ticks and always one at the end; optionally continues a saved world and saves the final one.
///
/// # Errors
///
/// [`CliError::Usage`] for bad arguments; [`CliError::Failure`] when a file cannot be read or written, a snapshot does not belong to the model, or the run fails.
pub fn run(args: &RunArgs) -> Result<()> {
    let model = lookup_model(&args.model.model)?;
    let chosen = chosen_values(&model, &args.model.param)?;
    if args.metrics_every == Some(0) {
        return Err(CliError::usage("--metrics-every must be at least 1"));
    }
    let mut instance = instantiate(&model, &chosen, args.seed)?;
    if let Some(path) = &args.resume {
        let bytes = std::fs::read(path)
            .map_err(|error| CliError::failure(format!("{}: {error}", path.display())))?;
        instance.world.load(&bytes)?;
    }
    let mut remaining = args.ticks.unwrap_or(model.baseline_ticks);
    let mut last_printed = None;
    while remaining > 0 {
        let chunk = args
            .metrics_every
            .map_or(remaining, |every| remaining.min(every - instance.world.tick() % every));
        instance.world.run(chunk)?;
        remaining -= chunk;
        if args.metrics_every.is_some_and(|every| instance.world.tick() % every == 0) {
            sample(&mut instance)?;
            last_printed = Some(instance.world.tick());
        }
    }
    if last_printed != Some(instance.world.tick()) {
        sample(&mut instance)?;
    }
    if let Some(path) = &args.snapshot {
        std::fs::write(path, instance.world.serialise()?)
            .map_err(|error| CliError::failure(format!("{}: {error}", path.display())))?;
    }
    Ok(())
}

/// Runs a model and prints the FNV-1a digest of its snapshot bytes.
///
/// # Errors
///
/// [`CliError::Usage`] for bad arguments; [`CliError::Failure`] when the run fails.
pub fn digest(args: &DigestArgs) -> Result<()> {
    let model = lookup_model(&args.model.model)?;
    let chosen = chosen_values(&model, &args.model.param)?;
    let mut instance = instantiate(&model, &chosen, args.seed)?;
    let ticks = args.ticks.unwrap_or(model.baseline_ticks);
    instance.world.run(ticks)?;
    output::line(&fnv1a64(&instance.world.serialise()?))
}
