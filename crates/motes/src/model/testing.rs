//! Helpers for the tests of the shipped models: seeds, metric lookup and the resume check every model shares.

use crate::error::{Error, Result};
use crate::model::{ModelDefinition, instantiate, resolve_values};
use crate::search::parameter::Values;
use crate::search::run::Metrics;
use crate::world::{World, WorldSpec};

/// The result type of a test.
pub type TestResult = core::result::Result<(), Box<dyn core::error::Error>>;

/// The seeds 1 to `count`.
pub fn seeds(count: u32) -> impl Iterator<Item = u32> {
    1..=count
}

/// The value of a named metric.
///
/// # Errors
///
/// [`Error::Range`] when the model reports no metric of that name.
pub fn metric(metrics: &Metrics, name: &str) -> Result<f64> {
    metrics.get(name).copied().ok_or_else(|| Error::Range(format!("no metric {name}")))
}

/// Whether a run interrupted at `pause` by a snapshot and restored against the model's own world specification ends in exactly the bytes of the same run left alone.
///
/// # Errors
///
/// Whatever building, running, serialising or restoring returns.
pub fn resumes_identically(
    model: &ModelDefinition,
    spec_of: fn(&Values, u32) -> Result<WorldSpec>,
    chosen: &Values,
    seed: u32,
    ticks: u64,
    pause: u64,
) -> Result<bool> {
    let mut straight = instantiate(model, chosen, seed)?;
    straight.world.run(ticks)?;
    let mut first = instantiate(model, chosen, seed)?;
    first.world.run(pause)?;
    let bytes = first.world.serialise()?;
    let resolved = resolve_values(model, chosen)?;
    let mut resumed = World::restore(spec_of(&resolved, seed)?, &bytes)?;
    resumed.run(ticks - pause)?;
    Ok(resumed.tick() == straight.world.tick()
        && resumed.serialise()? == straight.world.serialise()?)
}
