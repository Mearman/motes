//! `motes analyse`: the sensitivity of a metric to a model's parameters, whole or in shards that merge into the whole.
//!
//! The runs of an analysis are those of its design: every point `replicates` times, numbered from zero by `index = point * replicates + replicate` (the point is the run's candidate, as in a search log). Shard `i/n` runs the runs whose index leaves remainder `i - 1` on division by `n` and writes them as a log: a header naming the analysis, then the rows of a search log, one per run, each with the share link that opens it. Merging all `n` logs reads the replicate means back in design order and prints the object the unsharded analysis prints, byte for byte.

use crate::args::{AnalyseArgs, AnalyseMergeArgs, Method};
use crate::error::{CliError, Result};
use crate::log::Row;
use crate::output;
use crate::params::{
    check_observation, chosen_values, lookup_model, metric_names, observing_flag, require_metric,
    search_space,
};
use crate::search::executor;
use crate::shard::record_index;
use crate::stream::{Progress, recorded};
use motes::model::link::RunLinks;
use motes::model::observe_model;
use motes::search::analyse::{
    AnalysisIndices, AnalysisMethod, AnalysisOptions, design_jobs, design_points,
    indices_from_means, replicate_means, run_jobs,
};
use motes::search::observe::Observation;
use motes::search::parameter::{Candidate, Values, validate_space};
use motes::search::run::{EvaluationRecord, Model};
use serde::{Deserialize, Serialize};
use std::io::{IsTerminal, stderr};
use std::path::{Path, PathBuf};
use std::sync::Arc;

const DEFAULT_MORRIS_TRAJECTORIES: usize = 10;
const DEFAULT_SOBOL_SAMPLES: usize = 64;

/// What an analysis is, apart from its model: the first line of a shard log and the head of the printed object. Shards merge only when their plans are equal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Plan {
    method: String,
    metric: String,
    seed: u32,
    replicates: u32,
    ticks: u64,
    /// When each run was sampled on the way; absent when it was not.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    observe: Option<Observation>,
    /// Morris trajectories or Sobol sample rows.
    samples: usize,
    /// The Morris levels; absent for Sobol.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    levels: Option<usize>,
    /// The analysed parameters in the model's order.
    parameters: Vec<String>,
}

/// The first line of a shard log.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Header {
    analysis: Plan,
}

impl Plan {
    fn design(&self) -> Result<AnalysisMethod> {
        match self.method.as_str() {
            "morris" => Ok(AnalysisMethod::Morris {
                levels: self
                    .levels
                    .ok_or_else(|| CliError::failure("a Morris analysis names its levels"))?,
                trajectories: self.samples,
            }),
            "sobol" => Ok(AnalysisMethod::Sobol { samples: self.samples, resamples: None }),
            other => Err(CliError::failure(format!("{other:?} is not an analysis method"))),
        }
    }

    /// The object the analysis prints: the plan's head, then the indices of each parameter in the model's order.
    fn render(&self, indices: &AnalysisIndices) -> Result<String> {
        let missing =
            |name: &str| CliError::failure(format!("the analysis returned nothing for {name}"));
        let head = Head {
            method: &self.method,
            metric: &self.metric,
            seed: self.seed,
            replicates: self.replicates,
            ticks: self.ticks,
            observe: self.observe,
            samples: self.samples,
        };
        let text = match indices {
            AnalysisIndices::Morris(result) => {
                let mut parameters = Vec::new();
                for name in &self.parameters {
                    let own = result.get(name).ok_or_else(|| missing(name))?;
                    parameters.push(MorrisEntry {
                        name,
                        mu: own.mu,
                        mu_star: own.mu_star,
                        sigma: own.sigma,
                        effects: &own.effects,
                    });
                }
                serde_json::to_string(&Morris {
                    head,
                    levels: self
                        .levels
                        .ok_or_else(|| CliError::failure("a Morris analysis names its levels"))?,
                    parameters,
                })?
            }
            AnalysisIndices::Sobol { parameters: result, .. } => {
                let mut parameters = Vec::new();
                for name in &self.parameters {
                    let own = result.get(name).ok_or_else(|| missing(name))?;
                    parameters.push(SobolEntry {
                        name,
                        first_order: Estimate {
                            value: own.first_order.value,
                            interval: own.first_order.interval,
                        },
                        total: Estimate { value: own.total.value, interval: own.total.interval },
                    });
                }
                serde_json::to_string(&Sobol { head, parameters })?
            }
        };
        Ok(format!("{text}\n"))
    }

    /// The printed object from the records of every run of the design, ordered by point and then replicate.
    fn finish(&self, records: &[EvaluationRecord]) -> Result<String> {
        let means = replicate_means(records, &self.metric, self.replicates)?;
        let indices = indices_from_means(&self.parameters, self.design()?, self.seed, &means)?;
        self.render(&indices)
    }
}

#[derive(Serialize)]
struct Head<'a> {
    method: &'a str,
    metric: &'a str,
    seed: u32,
    replicates: u32,
    ticks: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    observe: Option<Observation>,
    samples: usize,
}

#[derive(Serialize)]
struct Morris<'a> {
    #[serde(flatten)]
    head: Head<'a>,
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
    head: Head<'a>,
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

/// Runs an analysis and prints its indices as one JSON object, the parameters in the model's order; with `--shard i/n` for `n > 1`, writes the log of the shard's runs instead.
///
/// # Errors
///
/// [`CliError::Usage`] for bad arguments; [`CliError::Failure`] when the analysis fails or the output cannot be written.
pub fn analyse(args: &AnalyseArgs) -> Result<()> {
    let model = lookup_model(&args.model.model)?;
    let fixed = chosen_values(&model, &args.model.param)?;
    let space = search_space(&model, &fixed, &args.param_range)?;
    let ticks = args.ticks.unwrap_or(model.baseline_ticks);
    check_observation(args.observe, ticks)?;
    let known = metric_names(&model, &fixed, args.observe)?;
    require_metric(&known, &model.id, &args.objective, &observing_flag(ticks))?;
    check_design(args)?;
    output::check(&[("--out", args.out.as_ref())], args.force)?;
    validate_space(&space)?;
    let evaluate: Arc<Model> = {
        let model = model.clone();
        let fixed = fixed.clone();
        let observe = args.observe;
        Arc::new(move |values: &Values, seed: u32| {
            let mut chosen = fixed.clone();
            for (name, value) in values.iter() {
                chosen.insert(name, value.clone());
            }
            observe_model(&model, &chosen, seed, ticks, observe)
        })
    };
    let (samples, levels) = match args.method {
        Method::Morris => (args.samples.unwrap_or(DEFAULT_MORRIS_TRAJECTORIES), Some(args.levels)),
        Method::Sobol => (args.samples.unwrap_or(DEFAULT_SOBOL_SAMPLES), None),
    };
    let plan = Plan {
        method: match args.method {
            Method::Morris => "morris",
            Method::Sobol => "sobol",
        }
        .to_owned(),
        metric: args.objective.clone(),
        seed: args.seed,
        replicates: args.replicates,
        ticks,
        observe: args.observe,
        samples,
        levels,
        parameters: space.names().map(str::to_owned).collect(),
    };
    let points = design_points(space.len(), plan.design()?, args.seed)?;
    let own: Vec<_> = design_jobs(&space, &points, args.replicates)?
        .into_iter()
        .filter(|job| {
            args.shard.owns(record_index(job.candidate.id, job.replicate, args.replicates))
        })
        .collect();
    let analysis =
        AnalysisOptions::new(space, evaluate, args.objective.clone(), args.replicates, args.seed);
    let total =
        u64::try_from(own.len()).map_err(|_| CliError::failure("too many runs to number"))?;
    let mut progress = Progress::new(stderr().is_terminal().then(stderr), total);
    let records = recorded(
        executor(args.jobs)?,
        |executor| Ok(run_jobs(&analysis.with_executor(executor), &own)?),
        |_| progress.step(),
    );
    progress.clear()?;
    let records = records?;
    let text = if args.shard.count == 1 {
        plan.finish(&records)?
    } else {
        let mut links = RunLinks::new(&model, &fixed, ticks, args.base_url.as_deref());
        let rows = records
            .into_iter()
            .map(|record| Row::of(record, args.replicates, &mut links))
            .collect::<Result<Vec<_>>>()?;
        shard_log(&plan, &rows)?
    };
    args.out
        .as_ref()
        .map_or_else(|| output::text(&text), |path| output::file(path, text.as_bytes(), args.force))
}

/// The log of one shard: the plan, then a row for each of its runs.
fn shard_log(plan: &Plan, rows: &[Row]) -> Result<String> {
    let mut text = format!("{}\n", serde_json::to_string(&Header { analysis: plan.clone() })?);
    for row in rows {
        text.push_str(&serde_json::to_string(row)?);
        text.push('\n');
    }
    Ok(text)
}

/// The plan and rows of a shard log.
fn read_shard(path: &Path) -> Result<(Plan, Vec<Row>)> {
    let text = std::fs::read_to_string(path)
        .map_err(|error| CliError::failure(format!("{}: {error}", path.display())))?;
    let mut lines = text.lines().enumerate().filter(|(_, line)| !line.trim().is_empty());
    let parse_failure = |number: usize, error: serde_json::Error| {
        CliError::failure(format!("{}: line {}: {error}", path.display(), number + 1))
    };
    let (number, first) = lines
        .next()
        .ok_or_else(|| CliError::failure(format!("{}: no header line", path.display())))?;
    let header: Header =
        serde_json::from_str(first).map_err(|error| parse_failure(number, error))?;
    let runs = lines
        .map(|(number, line)| {
            serde_json::from_str(line).map_err(|error| parse_failure(number, error))
        })
        .collect::<Result<Vec<Row>>>()?;
    Ok((header.analysis, runs))
}

/// Merges the logs of the shards of one analysis and prints what the unsharded analysis prints.
///
/// # Errors
///
/// [`CliError::Usage`] when the output exists and may not be replaced; [`CliError::Failure`] when a log cannot be read, the logs are of different analyses, together they do not hold every run of the design exactly once, or the output cannot be written.
pub fn merge(args: &AnalyseMergeArgs) -> Result<()> {
    output::check(&[("--out", args.out.as_ref())], args.force)?;
    let mut plan: Option<(Plan, &PathBuf)> = None;
    let mut runs: Vec<Row> = Vec::new();
    for input in &args.inputs {
        let (own, found) = read_shard(input)?;
        match &plan {
            Some((first, first_input)) if *first != own => {
                return Err(CliError::failure(format!(
                    "{}: not the analysis of {}",
                    input.display(),
                    first_input.display()
                )));
            }
            Some(_) => {}
            None => plan = Some((own, input)),
        }
        runs.extend(found);
    }
    let (plan, _) = plan.ok_or_else(|| CliError::failure("no shard logs"))?;
    let points = design_points(plan.parameters.len(), plan.design()?, plan.seed)?.len();
    let total = u64::try_from(points)
        .map_err(|_| CliError::failure("too many design points to number"))?
        * u64::from(plan.replicates);
    runs.sort_by_key(|run| run.index);
    let mut expected = 0_u64;
    let mut records = Vec::with_capacity(runs.len());
    for run in runs {
        if run.index < expected {
            return Err(CliError::failure(format!(
                "duplicate record: index {} appears twice",
                run.index
            )));
        }
        if run.index > expected {
            return Err(CliError::failure(format!(
                "gap: the records from index {expected} to {} are missing",
                run.index - 1
            )));
        }
        if run.index >= total
            || run.candidate * u64::from(plan.replicates) + u64::from(run.replicate) != run.index
        {
            return Err(CliError::failure(format!(
                "record {} is candidate {} replicate {}, which is not a run of this design of {} replicates per point",
                run.index, run.candidate, run.replicate, plan.replicates
            )));
        }
        expected += 1;
        records.push(EvaluationRecord {
            candidate: Candidate { id: run.candidate, values: run.parameters },
            replicate: run.replicate,
            seed: run.seed,
            metrics: run.metrics,
        });
    }
    if expected < total {
        return Err(CliError::failure(format!(
            "gap: the records from index {expected} to {} are missing",
            total - 1
        )));
    }
    let text = plan.finish(&records)?;
    args.out
        .as_ref()
        .map_or_else(|| output::text(&text), |path| output::file(path, text.as_bytes(), args.force))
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
