//! `motes analyse`: the sensitivity of a metric to a model's parameters.

use crate::args::{AnalyseArgs, Method};
use crate::error::{CliError, Result};
use crate::output;
use crate::params::{chosen_values, lookup_model, metric_names, require_metric, search_space};
use crate::search::executor;
use motes::model::evaluate_model;
use motes::search::analyse::{
    AnalysisOptions, MorrisAnalysisOptions, SobolAnalysisOptions, analyse_morris, analyse_sobol,
};
use motes::search::parameter::Values;
use motes::search::run::Model;
use serde::Serialize;
use std::sync::Arc;

const DEFAULT_MORRIS_TRAJECTORIES: usize = 10;
const DEFAULT_SOBOL_SAMPLES: usize = 64;

#[derive(Serialize)]
struct Header<'a> {
    method: &'a str,
    metric: &'a str,
    seed: u32,
    replicates: u32,
    ticks: u64,
    samples: usize,
}

#[derive(Serialize)]
struct Morris<'a> {
    #[serde(flatten)]
    header: Header<'a>,
    levels: usize,
    parameters: Vec<MorrisEntry<'a>>,
}

#[derive(Serialize)]
struct MorrisEntry<'a> {
    name: &'a str,
    mu: f64,
    mu_star: f64,
    sigma: f64,
    effects: &'a [f64],
}

#[derive(Serialize)]
struct Sobol<'a> {
    #[serde(flatten)]
    header: Header<'a>,
    parameters: Vec<SobolEntry<'a>>,
}

#[derive(Serialize)]
struct Estimate {
    value: f64,
    interval: [f64; 2],
}

#[derive(Serialize)]
struct SobolEntry<'a> {
    name: &'a str,
    first_order: Estimate,
    total: Estimate,
}

fn missing(name: &str) -> CliError {
    CliError::failure(format!("the analysis returned nothing for {name}"))
}

/// Runs an analysis and prints its indices as one JSON object, the parameters in the model's order.
///
/// # Errors
///
/// [`CliError::Usage`] for bad arguments; [`CliError::Failure`] when the analysis fails.
pub fn analyse(args: &AnalyseArgs) -> Result<()> {
    let model = lookup_model(&args.model.model)?;
    let fixed = chosen_values(&model, &args.model.param)?;
    let space = search_space(&model, &fixed, &args.param_range)?;
    require_metric(&metric_names(&model, &fixed)?, &model.id, &args.objective)?;
    check_design(args)?;
    let ticks = args.ticks.unwrap_or(model.baseline_ticks);
    let evaluate: Arc<Model> = Arc::new(move |values: &Values, seed: u32| {
        let mut chosen = fixed.clone();
        for (name, value) in values.iter() {
            chosen.insert(name, value.clone());
        }
        evaluate_model(&model, &chosen, seed, ticks)
    });
    let analysis = AnalysisOptions::new(
        space.clone(),
        evaluate,
        args.objective.clone(),
        args.replicates,
        args.seed,
    )
    .with_executor(executor(args.jobs)?);
    match args.method {
        Method::Morris => {
            let trajectories = args.samples.unwrap_or(DEFAULT_MORRIS_TRAJECTORIES);
            let result = analyse_morris(&MorrisAnalysisOptions {
                analysis,
                levels: args.levels,
                trajectories,
            })?;
            let mut parameters = Vec::new();
            for name in space.names() {
                let indices = result.get(name).ok_or_else(|| missing(name))?;
                parameters.push(MorrisEntry {
                    name,
                    mu: indices.mu,
                    mu_star: indices.mu_star,
                    sigma: indices.sigma,
                    effects: &indices.effects,
                });
            }
            output::json_line(&Morris {
                header: header("morris", args, ticks, trajectories),
                levels: args.levels,
                parameters,
            })
        }
        Method::Sobol => {
            let samples = args.samples.unwrap_or(DEFAULT_SOBOL_SAMPLES);
            let result =
                analyse_sobol(&SobolAnalysisOptions { analysis, samples, resamples: None })?;
            let mut parameters = Vec::new();
            for name in space.names() {
                let indices = result.get(name).ok_or_else(|| missing(name))?;
                parameters.push(SobolEntry {
                    name,
                    first_order: Estimate {
                        value: indices.first_order.value,
                        interval: indices.first_order.interval,
                    },
                    total: Estimate {
                        value: indices.total.value,
                        interval: indices.total.interval,
                    },
                });
            }
            output::json_line(&Sobol { header: header("sobol", args, ticks, samples), parameters })
        }
    }
}

/// Refuses the design sizes the analyses cannot use, as usage errors.
fn check_design(args: &AnalyseArgs) -> Result<()> {
    if args.replicates < 1 {
        return Err(CliError::usage("--replicates must be at least 1"));
    }
    if args.samples.is_some_and(|samples| samples < 2) {
        return Err(CliError::usage("--samples must be at least 2"));
    }
    if args.method == Method::Morris && (args.levels < 2 || !args.levels.is_multiple_of(2)) {
        return Err(CliError::usage("--levels must be an even number of at least 2"));
    }
    Ok(())
}

fn header<'a>(method: &'a str, args: &'a AnalyseArgs, ticks: u64, samples: usize) -> Header<'a> {
    Header {
        method,
        metric: &args.objective,
        seed: args.seed,
        replicates: args.replicates,
        ticks,
        samples,
    }
}
