//! The web app's check of a world rebuilt on another space (`e2e/parameter-shape.e2e.spec.ts`) compares the viewer's snapshot digests with ones this binary printed (`app/test/fixtures/cli/parameter-shape.json`, written by `scripts/parameter-shape-digests.ts`). This test keeps that file current: the binary, run with each run's model, parameter, seed and ticks, must still print exactly its digest.

use crate::common::{TestResult, motes};
use std::path::PathBuf;

/// Where the app keeps the command line's digests of the rebuilt worlds.
fn fixture() -> PathBuf {
    [
        env!("CARGO_MANIFEST_DIR"),
        "..",
        "..",
        "app",
        "test",
        "fixtures",
        "cli",
        "parameter-shape.json",
    ]
    .iter()
    .collect()
}

/// A JSON scalar as the `--param` flag takes it: a number as written, a choice without its quotes.
fn flag_value(value: &serde_json::Value) -> TestResult<String> {
    match value {
        serde_json::Value::Number(number) => Ok(number.to_string()),
        serde_json::Value::String(choice) => Ok(choice.clone()),
        other => Err(format!("a parameter's value is a number or a choice, not {other}").into()),
    }
}

#[test]
fn prints_the_digests_the_app_compares_rebuilt_worlds_with() -> TestResult {
    let runs: Vec<serde_json::Value> = serde_json::from_str(&std::fs::read_to_string(fixture())?)?;
    assert!(!runs.is_empty(), "the fixture holds no runs");
    for run in &runs {
        let field = |name: &str| {
            run.get(name).ok_or_else(|| format!("a run without its {name}: {run}"))
        };
        let model = field("model")?.as_str().ok_or("a run's model is not a string")?;
        let seed = field("seed")?.to_string();
        let ticks = field("ticks")?.to_string();
        let digest = field("digest")?.as_str().ok_or("a run's digest is not a string")?;
        let values = field("values")?.as_object().ok_or("a run's values are not an object")?;
        let parameters = values
            .iter()
            .map(|(name, value)| Ok(format!("{name}={}", flag_value(value)?)))
            .collect::<TestResult<Vec<String>>>()?;
        let mut arguments = vec!["digest", model];
        for parameter in &parameters {
            arguments.extend(["--param", parameter.as_str()]);
        }
        arguments.extend(["--seed", &seed, "--ticks", &ticks]);
        assert_eq!(motes(&arguments)?.trim_end(), digest, "{arguments:?}");
    }
    Ok(())
}
