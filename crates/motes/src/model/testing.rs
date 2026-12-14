//! Helpers for the tests of the shipped models: seeds, metric lookup and the resume check every model shares.

use crate::error::{Error, Result};
use crate::js;
use crate::model::{ModelDefinition, ModelInstance, evaluate_model, instantiate, resolve_values};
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
    straight.run(ticks)?;
    let mut first = instantiate(model, chosen, seed)?;
    first.run(pause)?;
    let bytes = first.serialise()?;
    let resolved = resolve_values(model, chosen)?;
    let mut resumed = World::restore(spec_of(&resolved, seed)?, &bytes)?;
    resumed.run(ticks - pause)?;
    Ok(resumed.tick() == straight.tick() && resumed.serialise()? == straight.serialise()?)
}

/// Whether a multi-tier or single-tier model interrupted at `pause` by [`ModelInstance::serialise`] resumes identically via [`ModelInstance::load`].
///
/// # Errors
///
/// Whatever building, stepping, serialising, or loading returns.
pub fn resumes_instance_identically(
    model: &ModelDefinition,
    chosen: &Values,
    seed: u32,
    ticks: u64,
    pause: u64,
) -> Result<bool> {
    let mut straight = instantiate(model, chosen, seed)?;
    straight.run(ticks)?;
    let mut first = instantiate(model, chosen, seed)?;
    first.run(pause)?;
    let bytes = first.serialise()?;
    let mut resumed = instantiate(model, chosen, seed)?;
    resumed.load(&bytes)?;
    resumed.run(ticks - pause)?;
    Ok(resumed.tick() == straight.tick() && resumed.serialise()? == straight.serialise()?)
}

/// One named metric of an instance now.
///
/// # Errors
///
/// Whatever the model's measure returns, and [`Error::Range`] when it reports no metric of that name.
pub fn measure(instance: &mut ModelInstance, name: &str) -> Result<f64> {
    metric(&instance.metrics()?, name)
}

/// The metric named `name` at tick 0 and after each of `ticks` ticks.
///
/// # Errors
///
/// As [`instantiate`], a tick and [`measure`].
pub fn series(
    model: &ModelDefinition,
    chosen: &Values,
    seed: u32,
    ticks: u64,
    name: &str,
) -> Result<Vec<f64>> {
    let mut instance = instantiate(model, chosen, seed)?;
    let mut found = vec![measure(&mut instance, name)?];
    for _ in 0..ticks {
        instance.step()?;
        found.push(measure(&mut instance, name)?);
    }
    Ok(found)
}

/// A series from its `skip`th value on.
///
/// # Errors
///
/// [`Error::OutOfRange`] when the series is shorter than `skip`.
pub fn after(values: &[f64], skip: usize) -> Result<&[f64]> {
    from(values, skip, "a series")
}

/// Whether a series never rises from one value to the next.
#[must_use]
pub fn never_rises(values: &[f64]) -> bool {
    values.windows(2).all(|pair| matches!(pair, [earlier, later] if later <= earlier))
}

/// Whether two numbers are equal (NaN is equal to nothing).
#[must_use]
pub fn same(a: f64, b: f64) -> bool {
    js::equal(a, b)
}

/// The mean of a slice, 0 for an empty one.
#[must_use]
pub fn mean(values: &[f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    values.iter().sum::<f64>() / js::usize_to_f64(values.len())
}

/// Whether the same seed gives identical metrics over `ticks` and a different seed gives different ones.
///
/// # Errors
///
/// As [`evaluate_model`].
pub fn deterministic_and_seed_sensitive(
    model: &ModelDefinition,
    chosen: &Values,
    ticks: u64,
) -> Result<(bool, bool)> {
    let first = evaluate_model(model, chosen, 1, ticks)?;
    Ok((
        evaluate_model(model, chosen, 1, ticks)? == first,
        evaluate_model(model, chosen, 2, ticks)? != first,
    ))
}

/// The first item of a slice.
///
/// # Errors
///
/// [`Error::OutOfRange`] when the slice is empty, naming what was expected.
pub fn first<T: Copy>(items: &[T], what: &str) -> Result<T> {
    items.first().copied().ok_or_else(|| Error::OutOfRange(format!("{what}: the series is empty")))
}

/// The last item of a slice.
///
/// # Errors
///
/// [`Error::OutOfRange`] when the slice is empty, naming what was expected.
pub fn last<T: Copy>(items: &[T], what: &str) -> Result<T> {
    items.last().copied().ok_or_else(|| Error::OutOfRange(format!("{what}: the series is empty")))
}

/// The items of a slice from `skip` on.
///
/// # Errors
///
/// [`Error::OutOfRange`] when `skip` is beyond the slice, naming what was sliced.
pub fn from<'a, T>(items: &'a [T], skip: usize, what: &str) -> Result<&'a [T]> {
    items.get(skip..).ok_or_else(|| {
        Error::OutOfRange(format!("{what}: cannot skip {skip} of {} items", items.len()))
    })
}
