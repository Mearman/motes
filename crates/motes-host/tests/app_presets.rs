//! The worked examples the web app ships (`app/src/experiments/presets.json`) are searches the engine accepts, the answer a preset states is the one its search finds, and a bound a preset sets holds in every run of every candidate it keeps.

use motes::search::objective::{Direction, ObjectiveSpec};
use motes::search::run::best_evaluation;
use motes::{Error, Result};
use motes_host::request::{SearchRequest, parse};
use motes_host::stepped::run_model_search;
use motes_host::summary::summarise_log;
use serde_json::Value;
use std::path::PathBuf;

fn presets() -> Result<Vec<Value>> {
    let path: PathBuf =
        [env!("CARGO_MANIFEST_DIR"), "..", "..", "app", "src", "experiments", "presets.json"]
            .iter()
            .collect();
    let text = std::fs::read_to_string(path).map_err(|error| Error::Range(error.to_string()))?;
    serde_json::from_str(&text).map_err(|error| Error::Range(error.to_string()))
}

/// The search of a preset: its experiment without the sensitivity analysis, which is not part of a search request.
fn request(preset: &Value) -> Result<SearchRequest> {
    let mut experiment = preset
        .get("experiment")
        .cloned()
        .ok_or_else(|| Error::Range("a preset has no experiment".to_owned()))?;
    let fields = experiment
        .as_object_mut()
        .ok_or_else(|| Error::Range("an experiment is not an object".to_owned()))?;
    fields.remove("sensitivity");
    parse(&serde_json::to_string(&experiment).map_err(|error| Error::Range(error.to_string()))?)
}

#[test]
fn every_preset_is_a_search_the_engine_accepts() -> Result<()> {
    let all = presets()?;
    assert_ne!(all.len(), 0, "the app ships no presets");
    for preset in &all {
        request(preset)?.subject().resolve()?;
    }
    Ok(())
}

#[test]
fn a_presets_stated_answer_is_the_best_its_search_finds() -> Result<()> {
    let mut checked = 0;
    for preset in presets()? {
        let Some(answer) = preset.get("answer") else { continue };
        let parameter = answer
            .get("parameter")
            .and_then(Value::as_str)
            .ok_or_else(|| Error::Range("an answer names no parameter".to_owned()))?;
        let value = answer
            .get("value")
            .and_then(Value::as_f64)
            .ok_or_else(|| Error::Range("an answer has no value".to_owned()))?;
        let outcome = run_model_search(request(&preset)?)?;
        let evaluations =
            outcome.evaluations.ok_or_else(|| Error::Range("a preset is unsharded".to_owned()))?;
        let best = best_evaluation(&evaluations)?;
        assert_eq!(best.candidate.values.number(parameter)?.to_bits(), value.to_bits(), "{preset}");
        checked += 1;
    }
    assert!(checked > 0, "no preset states an answer");
    Ok(())
}

/// A question such as "which rates keep both alive" is about every run, so a candidate one of whose runs breaks a bound must not be kept, whatever the others lift their mean to.
#[test]
fn a_bound_of_a_preset_holds_in_every_run_of_the_candidates_it_keeps() -> Result<()> {
    let mut checked = 0;
    for preset in presets()? {
        let request = request(&preset)?;
        let bounded: Vec<ObjectiveSpec> =
            request.objectives.iter().filter(|spec| spec.bound.is_some()).cloned().collect();
        if bounded.is_empty() {
            continue;
        }
        let outcome = run_model_search(request.clone())?;
        let summary = summarise_log(&request, &outcome.log)?;
        let mut kept = 0;
        for candidate in summary.candidates.iter().filter(|candidate| candidate.feasible) {
            kept += 1;
            let runs = outcome.log.iter().filter(|run| run.candidate.id == candidate.candidate.id);
            for run in runs {
                for spec in &bounded {
                    let read = run.metrics.get(&spec.name).copied();
                    let holds =
                        read.zip(spec.bound).is_some_and(|(read, bound)| match spec.direction {
                            Direction::Minimise => read <= bound,
                            Direction::Maximise => read >= bound,
                        });
                    assert!(holds, "{spec:?} fails in {run:?}");
                }
            }
        }
        let front =
            summary.candidates.iter().filter(|each| each.feasible && each.rank == 0).count();
        assert!(kept < summary.candidates.len(), "the bound rules nothing out");
        assert!(front > 1, "the example shows no trade-off");
        checked += 1;
    }
    assert!(checked > 0, "no preset sets a bound");
    Ok(())
}
