//! The checks of the shipped models (`checks`), which say what each default is good for: every model has them, they judge its defaults over long runs and several seeds, and together they are a bounded amount of work.
//!
//! The runs themselves are `motes check checks/*.json`, a job of the CI workflow: the engine gives the same bits on every platform, so one system runs them.

use motes::model::checks::{CheckCase, ModelChecks};
use motes::model::{ModelDefinition, instantiate, model_by_id, models, resolve_values};
use motes::search::check::steps_around;
use motes::search::parameter::Values;
use motes::search::run::SequentialExecutor;
use motes::{Error, Result, StorageMode, js};
use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::Arc;

/// The fewest seeds the defaults of a model that draws at random are judged at.
const SEEDS: u32 = 4;
/// How many times a model's baseline the longest run at its defaults lasts at least: well beyond the view it opens on.
const LONG_RUN: u64 = 10;
/// The most cell visits the checks of one model make, a visit being one cell or mote of a run for one tick, so that no model takes the CI job over.
const VISITS_PER_MODEL: f64 = 3e9;

fn checks() -> Result<Vec<ModelChecks>> {
    let directory: PathBuf = [env!("CARGO_MANIFEST_DIR"), "..", "..", "checks"].iter().collect();
    let failed = |error: std::io::Error| Error::Range(error.to_string());
    let mut found = Vec::new();
    for entry in std::fs::read_dir(directory).map_err(failed)? {
        let path = entry.map_err(failed)?.path();
        if path.extension().is_some_and(|extension| extension == "json") {
            let text = std::fs::read_to_string(&path).map_err(failed)?;
            let checks: ModelChecks = serde_json::from_str(&text)
                .map_err(|error| Error::Range(format!("{}: {error}", path.display())))?;
            assert_eq!(path.file_stem(), Some(checks.model.as_ref()), "{}", path.display());
            found.push(checks);
        }
    }
    Ok(found)
}

fn ticks(case: &CheckCase, model: &ModelDefinition) -> u64 {
    case.ticks.unwrap_or(model.baseline_ticks)
}

/// The cell visits of a case: the cells and motes of its world at the start, at every tick of every seed of every point.
fn visits(case: &CheckCase, model: &ModelDefinition) -> Result<f64> {
    let values = resolve_values(model, &case.values)?;
    let instance = instantiate(model, &values, 1)?;
    let mut motes = 0.0;
    for tier in 0..instance.tier_count() {
        let world = instance.tier(tier)?;
        for kind in world.kinds() {
            // The ring of a multi-tier model visits only the segments that are awake, never its whole length.
            if kind.storage == StorageMode::Dense || instance.tier_count() == 1 {
                motes += js::u64_to_f64(world.count(&kind.name)?);
            }
        }
    }
    let steps = match case.perturb {
        Some(perturb) => steps_around(&model.parameters, &values, perturb)?.len(),
        None => 0,
    };
    let points = js::usize_to_f64(steps + 1);
    Ok(motes * js::u64_to_f64(ticks(case, model)) * f64::from(case.replicates) * points)
}

#[test]
fn every_model_has_a_check_file_and_every_check_file_a_model() -> Result<()> {
    let checked: BTreeSet<String> = checks()?.into_iter().map(|checks| checks.model).collect();
    let registered: BTreeSet<String> = models()?.into_iter().map(|model| model.id).collect();
    assert_eq!(checked, registered);
    Ok(())
}

#[test]
fn the_defaults_of_every_model_are_judged_at_several_seeds_long_past_its_baseline() -> Result<()> {
    for checks in checks()? {
        let model = model_by_id(&checks.model)?;
        assert!(!checks.behaviour.is_empty(), "{} says what it is for", model.id);
        let names: BTreeSet<&String> = checks.cases.iter().map(|case| &case.name).collect();
        assert_eq!(names.len(), checks.cases.len(), "{} names a case twice", model.id);
        let defaults: Vec<&CheckCase> =
            checks.cases.iter().filter(|case| case.values.is_empty()).collect();
        assert!(!defaults.is_empty(), "{} has no case at its defaults", model.id);
        let longest = defaults.iter().map(|case| ticks(case, &model)).max();
        assert!(longest >= Some(model.baseline_ticks * LONG_RUN), "{}: {longest:?}", model.id);
        for case in &checks.cases {
            // Refuses a value, a run length or an observation the model cannot take.
            case.options(&model, &Values::new(), Arc::new(SequentialExecutor))?;
            case.criteria.iter().try_for_each(motes::search::check::Criterion::validate)?;
        }
        let seeds = defaults.iter().map(|case| case.replicates).max();
        assert!(seeds >= Some(SEEDS), "{}: {seeds:?} seeds", model.id);
    }
    Ok(())
}

#[test]
fn the_checks_of_each_model_are_a_bounded_amount_of_work() -> Result<()> {
    let mut over = Vec::new();
    for checks in checks()? {
        let model = model_by_id(&checks.model)?;
        let total = checks
            .cases
            .iter()
            .map(|case| visits(case, &model))
            .collect::<Result<Vec<f64>>>()?
            .iter()
            .sum::<f64>();
        if total > VISITS_PER_MODEL {
            over.push(format!("{}: {total:e}", model.id));
        }
    }
    assert!(over.is_empty(), "too much work: {over:?}");
    Ok(())
}
