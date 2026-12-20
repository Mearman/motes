//! The share link of a model run, which the command line, the WebAssembly package and the Python package all take from [`motes::model::link`]: it reproduces every fragment the web app's own encoder wrote (`crates/motes-cli/tests/fixtures/link-reference.json`) and every link of a log `motes search` wrote (`app/test/fixtures/cli`).

use motes::model::link::{LinkState, RunLinks, View, fragment, model_link};
use motes::model::{model_by_id, resolve_values};
use motes::search::parameter::{ParameterValue, Values};
use serde_json::Value;
use std::path::PathBuf;

type TestResult<T = ()> = Result<T, Box<dyn std::error::Error>>;

/// A file of the repository, from its root.
fn repository_file(parts: &[&str]) -> PathBuf {
    let mut path: PathBuf = [env!("CARGO_MANIFEST_DIR"), "..", ".."].iter().collect();
    path.extend(parts);
    path
}

fn reference() -> TestResult<Vec<Value>> {
    let text = std::fs::read_to_string(repository_file(&[
        "crates",
        "motes-cli",
        "tests",
        "fixtures",
        "link-reference.json",
    ]))?;
    Ok(serde_json::from_str(&text)?)
}

fn text<'a>(case: &'a Value, pointer: &str) -> TestResult<&'a str> {
    case.pointer(pointer)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("{pointer} is not text").into())
}

fn count(case: &Value, pointer: &str) -> TestResult<u64> {
    case.pointer(pointer)
        .and_then(Value::as_u64)
        .ok_or_else(|| format!("{pointer} is not a count").into())
}

fn values_of(case: &Value, pointer: &str) -> TestResult<Values> {
    let mut values = Values::new();
    let object = case.pointer(pointer).and_then(Value::as_object).ok_or("no values")?;
    for (name, value) in object {
        match value {
            Value::String(word) => values.insert(name, ParameterValue::from(word.as_str())),
            other => values.insert(name, ParameterValue::from(other.as_f64().ok_or("a number")?)),
        }
    }
    Ok(values)
}

fn counts(case: &Value, pointer: &str) -> TestResult<Vec<u64>> {
    let list = case.pointer(pointer).and_then(Value::as_array).ok_or("no list")?;
    list.iter().map(|entry| entry.as_u64().ok_or_else(|| "a count".into())).collect()
}

#[test]
fn the_encoder_reproduces_every_fragment_of_the_web_app() -> TestResult {
    let cases = reference()?;
    assert!(cases.len() > 12);
    for case in &cases {
        let values = values_of(case, "/values")?;
        let axes = counts(case, "/view/axes")?;
        let view = View {
            layer: usize::try_from(count(case, "/view/layer")?)?,
            axes: [
                usize::try_from(*axes.first().ok_or("an axis")?)?,
                usize::try_from(*axes.get(1).ok_or("an axis")?)?,
            ],
            fixed: counts(case, "/view/fixed")?,
            segment: None,
            cutaway: None,
        };
        let state = LinkState {
            model: text(case, "/model")?,
            values: &values,
            seed: u32::try_from(count(case, "/seed")?)?,
            tick: count(case, "/tick")?,
            view: &view,
        };
        assert_eq!(fragment(&state)?, text(case, "/fragment")?, "{}", text(case, "/name")?);
    }
    Ok(())
}

#[test]
fn the_link_of_every_model_run_is_the_web_apps() -> TestResult {
    let mut checked = 0;
    for case in reference()? {
        if case.pointer("/fromModel") != Some(&Value::Bool(true)) {
            continue;
        }
        let model = model_by_id(text(&case, "/model")?)?;
        let values = resolve_values(&model, &values_of(&case, "/values")?)?;
        let seed = u32::try_from(count(&case, "/seed")?)?;
        let tick = count(&case, "/tick")?;
        let expected = format!("#/run/{}", text(&case, "/fragment")?);
        assert_eq!(
            model_link(&model, &values, seed, tick, None)?,
            expected,
            "{}",
            text(&case, "/name")?
        );
        let base = "https://example.org/motes/";
        assert_eq!(
            model_link(&model, &values, seed, tick, Some(base))?,
            format!("{base}{expected}")
        );
        checked += 1;
    }
    assert!(checked > 35, "{checked} model runs");
    Ok(())
}

/// The searches behind the logs `motes search` wrote for the app (`app/test/fixtures/cli`), as the options a binding takes, with the base address of their links.
fn command_searches() -> TestResult<Vec<Value>> {
    let text = std::fs::read_to_string(repository_file(&[
        "app",
        "test",
        "fixtures",
        "cli",
        "searches.json",
    ]))?;
    Ok(serde_json::from_str(&text)?)
}

#[test]
fn the_links_of_a_logs_runs_are_those_motes_search_wrote() -> TestResult {
    let searches = command_searches()?;
    assert_eq!(searches.len(), 3);
    for search in &searches {
        let file = text(search, "/log")?;
        let model = model_by_id(text(search, "/options/model")?)?;
        let fixed = match search.pointer("/options/values") {
            Some(_) => values_of(search, "/options/values")?,
            None => Values::new(),
        };
        let ticks = match search.pointer("/options/ticks") {
            Some(_) => count(search, "/options/ticks")?,
            None => model.baseline_ticks,
        };
        let base_url = search.pointer("/baseUrl").and_then(Value::as_str);
        let mut links = RunLinks::new(&model, &fixed, ticks, base_url);
        let log =
            std::fs::read_to_string(repository_file(&["app", "test", "fixtures", "cli", file]))?;
        let mut rows = 0;
        for line in log.lines() {
            let row: Value = serde_json::from_str(line)?;
            let parameters = values_of(&row, "/parameters")?;
            let seed = u32::try_from(count(&row, "/seed")?)?;
            assert_eq!(links.link(&parameters, seed)?, text(&row, "/link")?, "{file} {line}");
            rows += 1;
        }
        assert!(rows > 0, "{file} is empty");
    }
    Ok(())
}

#[test]
fn a_run_link_refuses_values_its_model_refuses() -> TestResult {
    let model = model_by_id("life")?;
    let fixed = Values::new();
    let mut links = RunLinks::new(&model, &fixed, 5, None);
    assert!(links.link(&Values::new().with("size", 1_000_000.0), 1).is_err());
    assert!(links.link(&Values::new().with("no-such-parameter", 1.0), 1).is_err());
    Ok(())
}
