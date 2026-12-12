//! The engine reproduces the committed golden files exactly: every bit of every double and every byte of every snapshot. CI runs this on Linux, macOS and Windows, so a pass means the engine is deterministic across them.

use motes_fixtures::golden;
use serde_json::Value;
use std::path::Path;

const REFRESH: &str = "if the change is deliberate, refresh the files with `cargo run -p motes --example golden` and review the diff";

type TestResult = Result<(), Box<dyn core::error::Error>>;

fn check(name: &str, actual: &Value) -> TestResult {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("golden").join(name);
    let text = std::fs::read_to_string(&path)
        .map_err(|error| format!("{} is unreadable: {error}; {REFRESH}", path.display()))?;
    let expected: Value = serde_json::from_str(&text)
        .map_err(|error| format!("{} is not JSON: {error}; {REFRESH}", path.display()))?;
    assert_eq!(golden::first_difference(&expected, actual), None, "{name} differs; {REFRESH}");
    Ok(())
}

#[test]
fn maths_match_the_golden_file() -> TestResult {
    check("maths.json", &golden::maths()?)?;
    Ok(())
}

#[test]
fn the_random_stream_matches_the_golden_file() -> TestResult {
    check("rng.json", &golden::rng()?)?;
    Ok(())
}

#[test]
fn noise_matches_the_golden_file() -> TestResult {
    check("noise.json", &golden::noise()?)?;
    Ok(())
}

#[test]
fn spaces_match_the_golden_file() -> TestResult {
    check("spaces.json", &golden::spaces()?)?;
    Ok(())
}

#[test]
fn transfers_match_the_golden_file() -> TestResult {
    check("transfers.json", &golden::transfers()?)?;
    Ok(())
}

#[test]
fn worlds_match_the_golden_file() -> TestResult {
    check("worlds.json", &golden::worlds()?)?;
    Ok(())
}

#[test]
fn search_logs_match_the_golden_file() -> TestResult {
    check("search.json", &golden::searches()?)?;
    Ok(())
}

#[test]
fn the_numerical_searches_match_the_golden_file() -> TestResult {
    check("search_numeric.json", &golden::search_numeric()?)?;
    Ok(())
}

#[test]
fn every_golden_file_is_checked_and_canonical() -> TestResult {
    let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("golden");
    let mut on_disk: Vec<String> = Vec::new();
    for entry in std::fs::read_dir(&directory)? {
        on_disk.push(entry?.file_name().to_string_lossy().into_owned());
    }
    on_disk.sort();
    let mut built: Vec<String> = Vec::new();
    for (name, value) in golden::files()? {
        let text = std::fs::read_to_string(directory.join(name))?;
        assert_eq!(
            text.replace("\r\n", "\n"),
            golden::render(&value),
            "{name} is not in canonical form; {REFRESH}"
        );
        built.push(name.to_owned());
    }
    built.sort();
    assert_eq!(on_disk, built, "the golden directory holds files no test checks, or misses one");
    Ok(())
}
