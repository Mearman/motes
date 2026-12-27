//! `motes run` and `motes digest`: one run of a model.

use crate::args::{DigestArgs, RunArgs};
use crate::error::{CliError, Result};
use crate::output;
use crate::params::{chosen_values, lookup_model};
use motes::model::{ModelInstance, instantiate};
use motes::search::run::Metrics;
use motes::{SpaceKind, Stroke};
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
#[serde(rename_all = "camelCase")]
struct TierSpaceSummary {
    tier: usize,
    dimensions: usize,
    cell_count: u64,
    axis_sizes: Vec<u64>,
    space_kind: SpaceKind,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SegmentFrameSummary {
    segment: u64,
    strand: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    template_id: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    climate_zone: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    day_phase: Option<f64>,
    is_focused: bool,
    min: f64,
    max: f64,
    values: Vec<f64>,
}

/// One stroke of a drawing, with the fields and names of the `Stroke` of the wasm and Python packages.
#[derive(Serialize)]
struct StrokeSummary<'a> {
    mote: u64,
    tick: u64,
    start: &'a [f64],
    end: &'a [f64],
    colour: u32,
    width: f64,
}

impl<'a> From<&'a Stroke> for StrokeSummary<'a> {
    fn from(stroke: &'a Stroke) -> Self {
        Self {
            mote: stroke.mote,
            tick: stroke.tick,
            start: &stroke.start,
            end: &stroke.end,
            colour: stroke.colour,
            width: stroke.width,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Sample<'a> {
    tick: u64,
    metrics: &'a Metrics,
    #[serde(skip_serializing_if = "Option::is_none")]
    tier_space: Option<TierSpaceSummary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    segment_frame: Option<SegmentFrameSummary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    strokes: Option<Vec<StrokeSummary<'a>>>,
}

/// What the final line of a run carries beyond its metrics.
#[derive(Default)]
struct Extras {
    tier_space: Option<TierSpaceSummary>,
    segment_frame: Option<SegmentFrameSummary>,
    drawing: bool,
}

fn sample(instance: &mut ModelInstance, extras: Extras) -> Result<()> {
    let metrics = instance.metrics()?;
    if let Some((name, _)) = metrics.iter().find(|(_, value)| !value.is_finite()) {
        return Err(CliError::failure(format!("metric {name} is not finite")));
    }
    let strokes = if extras.drawing {
        Some(instance.world()?.strokes().iter().map(StrokeSummary::from).collect())
    } else {
        None
    };
    output::json_line(&Sample {
        tick: instance.tick(),
        metrics: &metrics,
        tier_space: extras.tier_space,
        segment_frame: extras.segment_frame,
        strokes,
    })
}

fn describe_tier(instance: &ModelInstance, tier: usize) -> Result<TierSpaceSummary> {
    let world = instance.tier(tier)?;
    let space = world.space();
    Ok(TierSpaceSummary {
        tier,
        dimensions: space.dimensions(),
        cell_count: space.cell_count(),
        axis_sizes: space.axis_sizes(),
        space_kind: space.kind(),
    })
}

fn project_segment(
    instance: &ModelInstance,
    model_id: &str,
    segment: u64,
) -> Result<SegmentFrameSummary> {
    let layer = instance
        .layers
        .first()
        .ok_or_else(|| CliError::failure(format!("{model_id} has no layers")))?;
    let frame = match instance.segment_frame(segment, &layer.field, Some(&layer.kind)) {
        Ok(Some(frame)) => frame,
        Ok(None) => {
            return Err(CliError::usage(format!("{model_id} does not support --segment")));
        }
        Err(motes::Error::OutOfRange(message)) => {
            return Err(CliError::usage(format!("--segment {segment}: {message}")));
        }
        Err(error) => return Err(error.into()),
    };
    if frame.day_phase.is_some_and(|phase| !phase.is_finite())
        || !frame.min.is_finite()
        || !frame.max.is_finite()
        || frame.values.iter().any(|value| !value.is_finite())
    {
        return Err(CliError::failure(format!(
            "{model_id} segment {segment} produced a non-finite value"
        )));
    }
    Ok(SegmentFrameSummary {
        segment: frame.segment,
        strand: frame.strand,
        template_id: frame.template_id,
        climate_zone: frame.climate_zone,
        day_phase: frame.day_phase,
        is_focused: frame.is_focused,
        min: frame.min,
        max: frame.max,
        values: frame.values,
    })
}

/// Runs a model and prints its metrics as JSON lines, one per `--metrics-every` ticks and always one at the end.
///
/// Optionally it continues a saved world, inspects a tier or segment, prints the drawing of the primary world (tier 0 of a multi-tier model), and saves the final one.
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
    output::check(&[("--snapshot", args.snapshot.as_ref())], args.force)?;
    let mut instance = instantiate(&model, &chosen, args.seed)?;
    if let Some(tier) = args.tier
        && tier >= instance.tier_count()
    {
        return Err(CliError::usage(format!(
            "{} has {} tier(s); --tier {tier} must be < {}",
            model.id,
            instance.tier_count(),
            instance.tier_count()
        )));
    }
    if let Some(path) = &args.resume {
        let bytes = std::fs::read(path)
            .map_err(|error| CliError::failure(format!("{}: {error}", path.display())))?;
        instance.load(&bytes)?;
    }
    if let Some(segment) = args.segment {
        project_segment(&instance, &model.id, segment)?;
    }
    let mut remaining = args.ticks.unwrap_or(model.baseline_ticks);
    let mut last_printed = None;
    while remaining > 0 {
        let chunk = args
            .metrics_every
            .map_or(remaining, |every| remaining.min(every - instance.tick() % every));
        instance.run(chunk)?;
        remaining -= chunk;
        if remaining > 0 && args.metrics_every.is_some_and(|every| instance.tick() % every == 0) {
            sample(&mut instance, Extras::default())?;
            last_printed = Some(instance.tick());
        }
    }
    if last_printed != Some(instance.tick()) {
        let segment_frame = match args.segment {
            Some(segment) => Some(project_segment(&instance, &model.id, segment)?),
            None => None,
        };
        let tier_space = match (args.segment, args.tier) {
            (None, Some(tier)) => Some(describe_tier(&instance, tier)?),
            _ => None,
        };
        sample(&mut instance, Extras { tier_space, segment_frame, drawing: args.drawing })?;
    }
    if let Some(path) = &args.snapshot {
        output::file(path, &instance.serialise()?, args.force)?;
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
    instance.run(ticks)?;
    output::line(&fnv1a64(&instance.serialise()?))
}
