//! `motes check`: whether models do what their check files say, at their defaults or at other values.

use crate::args::CheckArgs;
use crate::error::{CliError, Result};
use crate::output;
use crate::params::{chosen_values, lookup_model, metric_names, require_metric};
use crate::search::executor;
use motes::model::checks::{CheckCase, ModelChecks};
use motes::search::check::{CheckOptions, CriterionOutcome, run_check};
use motes::search::observe::Observation;
use motes::search::parameter::Values;
use motes::search::run::Executor;
use serde::Serialize;
use std::io::Write;
use std::path::Path;
use std::sync::Arc;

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

/// A case of a file, read and checked, that is ready to run.
struct Ready {
    /// The file and the case, as an error names them.
    place: String,
    model: String,
    case: String,
    options: CheckOptions,
}

/// The cases of a file the arguments ask for.
///
/// # Errors
///
/// As [`check`], short of running a case.
fn prepare(
    path: &Path,
    checks: &ModelChecks,
    args: &CheckArgs,
    executor: &Arc<dyn Executor>,
) -> Result<Vec<Ready>> {
    let file = path.display().to_string();
    let model = lookup_model(&checks.model).map_err(|error| error.within(&file))?;
    let chosen = chosen_values(&model, &args.param).map_err(|error| error.within(&file))?;
    let asked = |name: &String| args.case.is_empty() || args.case.contains(name);
    let ready = |case: &CheckCase| -> Result<(String, CheckOptions)> {
        let mut case = case.clone();
        case.seed = args.seed.unwrap_or(case.seed);
        case.replicates = args.replicates.unwrap_or(case.replicates);
        // A step of 0 is the flag's way to have none.
        case.perturb = args.perturb.map_or(case.perturb, |share| (share > 0.0).then_some(share));
        let options = case.options(&model, &chosen, Arc::clone(executor))?;
        options.validate()?;
        let known = metric_names(&model, &options.values, case.observe)?;
        let window = Observation::suggested(case.ticks.unwrap_or(model.baseline_ticks));
        let observing = format!(
            r#"give the case an observe, as in "observe": {{"from": {}, "every": {}}}"#,
            window.from, window.every
        );
        for criterion in &case.criteria {
            require_metric(&known, &model.id, &criterion.metric, &observing)?;
        }
        Ok((case.name, options))
    };
    checks
        .cases
        .iter()
        .filter(|case| asked(&case.name))
        .map(|case| {
            let place = format!("{file}: {}", case.name);
            let (name, options) = ready(case).map_err(|error| error.within(&place))?;
            Ok(Ready { place, model: model.id.clone(), case: name, options })
        })
        .collect()
}

/// Refuses a `--case` that names no case of any file, with the cases there are.
fn check_names(files: &[(&Path, ModelChecks)], asked: &[String]) -> Result<()> {
    let known = |name: &String| {
        files.iter().any(|(_, checks)| checks.cases.iter().any(|case| case.name == *name))
    };
    let Some(missing) = asked.iter().find(|name| !known(name)) else { return Ok(()) };
    let held: Vec<String> = files
        .iter()
        .map(|(path, checks)| {
            let names: Vec<String> =
                checks.cases.iter().map(|case| format!("{:?}", case.name)).collect();
            format!("{} has {}", path.display(), names.join(", "))
        })
        .collect();
    Err(CliError::usage(format!("--case {missing}: no case has that name; {}", held.join("; "))))
}

/// Runs every case of the check files.
///
/// It prints a line of JSON for each point as its case finishes and then, on standard error, how many points passed. Every file is read and every case checked before the first runs.
///
/// # Errors
///
/// [`CliError::Usage`] for bad arguments; [`CliError::Failure`] when a file cannot be read, a run fails, or a point fails its criteria. An error in a file names it, and the case when it is in one.
pub fn check(args: &CheckArgs) -> Result<()> {
    let executor = executor(args.jobs)?;
    let files = args
        .files
        .iter()
        .map(|path| Ok((path.as_path(), read(path)?)))
        .collect::<Result<Vec<_>>>()?;
    check_names(&files, &args.case)?;
    let mut ready = Vec::new();
    for (path, checks) in &files {
        ready.extend(prepare(path, checks, args, &executor)?);
    }
    let (mut run, mut failed) = (0_usize, 0_usize);
    for Ready { place, model, case, options } in &ready {
        let points = run_check(options).map_err(|error| CliError::from(error).within(place))?;
        for point in points {
            run += 1;
            failed += usize::from(!point.passed);
            output::json_line(&Line {
                model,
                case,
                moved: point.moved,
                passed: point.passed,
                criteria: point.criteria,
            })?;
        }
    }
    if run == 0 {
        return Err(CliError::usage("the files hold no case"));
    }
    if failed > 0 {
        return Err(CliError::failure(format!("{failed} of {run} points failed their criteria")));
    }
    writeln!(std::io::stderr().lock(), "motes: {run} of {run} points passed their criteria")?;
    Ok(())
}
