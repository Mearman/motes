//! Share links as plain data: the link of a model run and the links of the records of a search or analysis, each the bytes `motes link` prints and `motes search` writes, from the core library's encoder in [`motes::model::link`].

use motes::model::link::{RunLinks, model_link};
use motes::model::{ModelDefinition, model_by_id, resolve_values};
use motes::search::parameter::Values;
use motes::search::run::EvaluationRecord;
use motes::{Error, Result};
use serde::Deserialize;

/// What a run's share link needs from the options of a search or an analysis: the model, the values held fixed and the ticks each run lasts.
///
/// It is read from the whole options, search or analysis alike, so every other key is ignored here; running the search or analysis is what checks them.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkSubject {
    /// The id of a registered model; absent for a search over a space, whose runs open no model.
    pub model: Option<String>,
    /// Model parameters held at a value rather than searched.
    pub values: Option<Values>,
    /// The ticks each run lasts, the tick its link opens at; the model's baseline ticks when absent.
    pub ticks: Option<u64>,
}

/// A run of a registered model as plain data: the model, values over its defaults, the seed and the tick a link opens at.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelRun {
    /// The id of a registered model.
    pub model: String,
    /// Values over the model's defaults.
    pub values: Values,
    /// The seed of the run.
    pub seed: u32,
    /// The tick the link opens at.
    pub tick: u64,
}

impl ModelRun {
    /// The run's share link, as [`share_link`] gives it.
    ///
    /// # Errors
    ///
    /// As [`share_link`].
    pub fn link(&self, base_url: Option<&str>) -> Result<String> {
        share_link(&self.model, &self.values, self.seed, self.tick, base_url)
    }
}

/// The share link of a run of a registered model with `chosen` over its defaults, from `seed`, opened at `tick`, prefixed with `base_url` when one is given: what `motes link` prints.
///
/// # Errors
///
/// [`Error::Range`] for an unknown model or a value it refuses, and whatever building the model returns.
pub fn share_link(
    model: &str,
    chosen: &Values,
    seed: u32,
    tick: u64,
    base_url: Option<&str>,
) -> Result<String> {
    let model = model_by_id(model)?;
    let values = resolve_values(&model, chosen)?;
    model_link(&model, &values, seed, tick, base_url)
}

/// The model, fixed values and tick of the runs of a subject.
///
/// # Errors
///
/// [`Error::Range`] when the subject names no model, or an unknown one.
fn runs_of(subject: &LinkSubject) -> Result<(ModelDefinition, Values, u64)> {
    let id = subject.model.as_deref().ok_or_else(|| {
        Error::Range(
            "the runs of a search over a space open no model, so they have no share link"
                .to_owned(),
        )
    })?;
    let model = model_by_id(id)?;
    let fixed = subject.values.as_ref().map_or_else(Values::new, Clone::clone);
    let ticks = subject.ticks.unwrap_or(model.baseline_ticks);
    Ok((model, fixed, ticks))
}

/// The share link of one record of a search or analysis: the link of its run, at the tick the runs last, which `motes search` writes in the record's row.
///
/// # Errors
///
/// As [`record_links`].
pub fn record_link(
    subject: &LinkSubject,
    record: &EvaluationRecord,
    base_url: Option<&str>,
) -> Result<String> {
    let (model, fixed, ticks) = runs_of(subject)?;
    RunLinks::new(&model, &fixed, ticks, base_url).link(&record.candidate.values, record.seed)
}

/// The share link of every record of a search or analysis, in order, as [`record_link`] gives each; a space a run builds is measured once for every record with its values.
///
/// # Errors
///
/// [`Error::Range`] when the options name no model (a search over a space, whose runs the caller performs) or an unknown one, or a record holds a value the model refuses, and whatever building the model returns.
pub fn record_links(
    subject: &LinkSubject,
    records: &[EvaluationRecord],
    base_url: Option<&str>,
) -> Result<Vec<String>> {
    let (model, fixed, ticks) = runs_of(subject)?;
    let mut links = RunLinks::new(&model, &fixed, ticks, base_url);
    records.iter().map(|record| links.link(&record.candidate.values, record.seed)).collect()
}
