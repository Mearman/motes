//! `motes check`: whether models do what their check files say, at their defaults or at other values.

use crate::args::CheckArgs;
use crate::error::{CliError, Result};
use crate::output;
use crate::params::{chosen_values, lookup_model, metric_names, require_metric};
use crate::search::executor;
use motes::model::checks::ModelChecks;
use motes::search::check::{CriterionOutcome, run_check};
use motes::search::parameter::Values;
use serde::Serialize;
use std::path::Path;

/// One line of the report: a case at one point.
#[derive(Serialize)]
struct Line<'a> {
    model: &'a str,
    case: &'a str,
    /// The parameter moved and where to; empty at the case's own values.
    moved: Values,
    passed: bool,
    criteria: Vec<CriterionOutcome>,
}

fn read(path: &Path) -> Result<ModelChecks> {
    let text = std::fs::read_to_string(path)
        .map_err(|error| CliError::failure(format!("{}: {error}", path.display())))?;
    serde_json::from_str(&text)
        .map_err(|error| CliError::failure(format!("{}: {error}", path.display())))
}

/// Runs every case of the check files, printing a line of JSON for each point as its case finishes.
///
/// # Errors
///
/// [`CliError::Usage`] for bad arguments; [`CliError::Failure`] when a file cannot be read, a run fails, or a point fails its criteria.
pub fn check(args: &CheckArgs) -> Result<()> {
    let executor = executor(args.jobs)?;
    let (mut run, mut failed) = (0_usize, 0_usize);
    for path in &args.files {
        let checks = read(path)?;
        let model = lookup_model(&checks.model)?;
        let chosen = chosen_values(&model, &args.param)?;
        for case in checks
            .cases
            .iter()
            .filter(|case| args.case.is_empty() || args.case.contains(&case.name))
        {
            let mut case = case.clone();
            case.seed = args.seed.unwrap_or(case.seed);
            case.replicates = args.replicates.unwrap_or(case.replicates);
            case.perturb = args.perturb.or(case.perturb);
            let naming = |error: motes::Error| {
                CliError::failure(format!("{}: {}: {error}", path.display(), case.name))
            };
            let options = case.options(&model, &chosen, executor.clone()).map_err(naming)?;
            let known = metric_names(&model, &options.values, case.observe)?;
            for criterion in &case.criteria {
                require_metric(&known, &model.id, &criterion.metric)?;
            }
            for point in run_check(&options).map_err(naming)? {
                run += 1;
                failed += usize::from(!point.passed);
                output::json_line(&Line {
                    model: &model.id,
                    case: &case.name,
                    moved: point.moved,
                    passed: point.passed,
                    criteria: point.criteria,
                })?;
            }
        }
    }
    if run == 0 {
        return Err(CliError::usage("no case has that name"));
    }
    if failed > 0 {
        return Err(CliError::failure(format!("{failed} of {run} points failed their criteria")));
    }
    Ok(())
}
