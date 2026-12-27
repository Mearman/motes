//! What a model is meant to do, written down as checks of its values: the behaviour in words and the cases that show it, as a file holds them.
//!
//! A case names the parameter values it changes from the model's defaults, so a check of the defaults follows them when they move, and a case with a mechanism switched off is the control the behaviour is told apart from.

use crate::error::Result;
use crate::model::{ModelDefinition, observe_model, resolve_values};
use crate::search::check::{CheckOptions, Criterion};
use crate::search::observe::Observation;
use crate::search::parameter::Values;
use crate::search::run::Executor;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

/// The checks of one model.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelChecks {
    /// The model's id.
    pub model: String,
    /// What the model exists to show, and what would count as it failing to.
    pub behaviour: String,
    /// The cases, each with a name of its own.
    pub cases: Vec<CheckCase>,
}

/// One case: values, a run length and what the metrics must read.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CheckCase {
    /// What the case shows.
    pub name: String,
    /// The parameters that differ from the model's defaults.
    #[serde(default, skip_serializing_if = "Values::is_empty")]
    pub values: Values,
    /// The ticks each run lasts; the model's baseline when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ticks: Option<u64>,
    /// When a run is sampled on the way, which gives each metric its statistics.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub observe: Option<Observation>,
    /// What the metrics must read.
    pub criteria: Vec<Criterion>,
    /// The seed the replicates' seeds are drawn from.
    pub seed: u32,
    /// The seeds each point runs with.
    pub replicates: u32,
    /// The size of a step along each parameter as a share of its value, when the case also holds around the values.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub perturb: Option<f64>,
}

impl CheckCase {
    /// The case as the check that runs it, with `chosen` over the case's own values.
    ///
    /// # Errors
    ///
    /// [`crate::Error::Range`] when a value is not one the model takes or the run is too short for the observation.
    pub fn options(
        &self,
        model: &ModelDefinition,
        chosen: &Values,
        executor: Arc<dyn Executor>,
    ) -> Result<CheckOptions> {
        let mut own = self.values.clone();
        for (name, value) in chosen.iter() {
            own.insert(name, value.clone());
        }
        let ticks = self.ticks.unwrap_or(model.baseline_ticks);
        let observe = self.observe.map(|observe| observe.validate(ticks)).transpose()?;
        let evaluated = model.clone();
        Ok(CheckOptions {
            space: model.parameters.clone(),
            values: resolve_values(model, &own)?,
            criteria: self.criteria.clone(),
            evaluate: Arc::new(move |values, seed| {
                observe_model(&evaluated, values, seed, ticks, observe)
            }),
            seed: self.seed,
            replicates: self.replicates,
            perturb: self.perturb,
            executor,
        })
    }
}
