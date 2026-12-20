//! The share links the bindings give a model run and the records of a search or analysis: the core library's encoder, reached through plain data, so each link is the one `motes link` prints and `motes search` writes.

use motes::search::parameter::{ParameterValue, Values};
use motes_host::analysis::{AnalysisRequest, run_model_analysis_shard};
use motes_host::link::{LinkSubject, record_links, share_link};
use motes_host::request::{SearchRequest, parse};
use motes_host::stepped::run_model_search;
use serde_json::Value;
use std::path::PathBuf;

type TestResult<T = ()> = Result<T, Box<dyn std::error::Error>>;

fn repository_file(parts: &[&str]) -> PathBuf {
    let mut path: PathBuf = [env!("CARGO_MANIFEST_DIR"), "..", ".."].iter().collect();
    path.extend(parts);
    path
}

fn json_file(parts: &[&str]) -> TestResult<Value> {
    Ok(serde_json::from_str(&std::fs::read_to_string(repository_file(parts))?)?)
}

fn text<'a>(value: &'a Value, pointer: &str) -> TestResult<&'a str> {
    value
        .pointer(pointer)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("{pointer} is not text").into())
}

fn count(value: &Value, pointer: &str) -> TestResult<u64> {
    value
        .pointer(pointer)
        .and_then(Value::as_u64)
        .ok_or_else(|| format!("{pointer} is not a count").into())
}

fn values_of(value: &Value, pointer: &str) -> TestResult<Values> {
    let mut values = Values::new();
    let object = value.pointer(pointer).and_then(Value::as_object).ok_or("no values")?;
    for (name, entry) in object {
        match entry {
            Value::String(word) => values.insert(name, ParameterValue::from(word.as_str())),
            other => values.insert(name, ParameterValue::from(other.as_f64().ok_or("a number")?)),
        }
    }
    Ok(values)
}

#[test]
fn a_model_runs_link_is_the_one_motes_link_prints() -> TestResult {
    let reference =
        json_file(&["crates", "motes-cli", "tests", "fixtures", "link-reference.json"])?;
    let mut checked = 0;
    for case in reference.as_array().ok_or("a list")? {
        if case.pointer("/fromModel") != Some(&Value::Bool(true)) {
            continue;
        }
        let link = share_link(
            text(case, "/model")?,
            &values_of(case, "/values")?,
            u32::try_from(count(case, "/seed")?)?,
            count(case, "/tick")?,
            None,
        )?;
        assert_eq!(link, format!("#/run/{}", text(case, "/fragment")?), "{}", text(case, "/name")?);
        checked += 1;
    }
    assert!(checked > 35, "{checked} model runs");
    Ok(())
}

#[test]
fn chosen_values_are_taken_over_the_defaults() -> TestResult {
    let whole =
        share_link("life", &Values::new().with("density", 0.3).with("size", 16.0), 7, 50, None)?;
    assert_eq!(share_link("life", &Values::new().with("size", 16.0), 7, 50, None)?, whole);
    assert!(share_link("life", &Values::new().with("size", 1_000_000.0), 7, 50, None).is_err());
    assert!(share_link("no-such-model", &Values::new(), 7, 50, None).is_err());
    Ok(())
}

#[test]
fn every_record_of_a_search_links_as_motes_search_wrote_it() -> TestResult {
    let searches = json_file(&["app", "test", "fixtures", "cli", "searches.json"])?;
    for search in searches.as_array().ok_or("a list")? {
        let options = serde_json::to_string(search.pointer("/options").ok_or("no options")?)?;
        let outcome = run_model_search(parse::<SearchRequest>(&options)?)?;
        let subject: LinkSubject = parse(&options)?;
        let base_url = search.pointer("/baseUrl").and_then(Value::as_str);
        let links = record_links(&subject, &outcome.log, base_url)?;
        let file = text(search, "/log")?;
        let log =
            std::fs::read_to_string(repository_file(&["app", "test", "fixtures", "cli", file]))?;
        let written: Vec<String> = log
            .lines()
            .map(|line| -> TestResult<String> {
                let row: Value = serde_json::from_str(line)?;
                Ok(text(&row, "/link")?.to_owned())
            })
            .collect::<TestResult<_>>()?;
        assert!(!written.is_empty(), "{file} is empty");
        assert_eq!(links, written, "{file}");
    }
    Ok(())
}

#[test]
fn every_run_of_an_analysis_shard_links_to_its_own_values_and_seed() -> TestResult {
    let options = r#"{"model":"life","values":{"size":8},"ranges":{"density":{"min":0.1,"max":0.6}},"ticks":5,"metric":"density","method":{"name":"morris","levels":4,"trajectories":2},"seed":4,"shard":{"index":2,"count":3}}"#;
    let records = run_model_analysis_shard(&parse::<AnalysisRequest>(options)?)?;
    assert!(!records.is_empty(), "the shard holds no run");
    let links = record_links(&parse(options)?, &records, None)?;
    assert_eq!(links.len(), records.len());
    for (record, link) in records.iter().zip(&links) {
        let mut values = Values::new().with("size", 8.0);
        for (name, value) in record.candidate.values.iter() {
            values.insert(name, value.clone());
        }
        assert_eq!(*link, share_link("life", &values, record.seed, 5, None)?);
    }
    Ok(())
}

#[test]
fn a_search_over_a_space_has_no_links() -> TestResult {
    let subject: LinkSubject =
        parse(r#"{"space":{"x":{"kind":"real","min":0,"max":1}},"budget":1}"#)?;
    assert!(record_links(&subject, &[], None).is_err());
    Ok(())
}
