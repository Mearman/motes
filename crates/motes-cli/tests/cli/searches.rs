//! The searches the shipped models' defaults were chosen from (`checks/searches/searches.json`) stay runnable: every one parses, names a model, parameters, ranges and metrics that exist, asks for counts that go together, and observes a run that is long enough.

use crate::common::TestResult;
use clap::Parser;
use motes_cli::args::{Cli, Command};
use motes_cli::params::{
    bounded, check_observation, chosen_values, lookup_model, metric_names, require_metric,
    search_space,
};
use motes_cli::search::check_counts;
use serde::Deserialize;
use std::collections::BTreeSet;

const SEARCHES: &str = include_str!("../../../../checks/searches/searches.json");

/// A search and what it was run to find out.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Recorded {
    model: String,
    question: String,
    command: String,
}

#[test]
fn every_recorded_search_can_be_run_again() -> TestResult {
    let searches: Vec<Recorded> = serde_json::from_str(SEARCHES)?;
    assert!(!searches.is_empty(), "no search is recorded");
    let commands: BTreeSet<&str> = searches.iter().map(|search| search.command.as_str()).collect();
    assert_eq!(commands.len(), searches.len(), "a search is recorded twice");
    for Recorded { model: id, question, command } in &searches {
        assert!(question.ends_with('?'), "{command}: {question}");
        let cli = Cli::try_parse_from(command.split_whitespace())?;
        let Command::Search(args) = cli.command else {
            return Err(format!("{command} is not a search").into());
        };
        assert_eq!(&args.model.model, id, "{command}");
        let model = lookup_model(id)?;
        let fixed = chosen_values(&model, &args.model.param)?;
        search_space(&model, &fixed, &args.param_range)?;
        check_counts(&args)?;
        check_observation(args.observe, args.ticks.unwrap_or(model.baseline_ticks))?;
        let known = metric_names(&model, &fixed, args.observe)?;
        for objective in bounded(&args.objective, &args.bound)? {
            require_metric(&known, id, &objective.name, "observe it")?;
        }
    }
    Ok(())
}
