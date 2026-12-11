//! The engine reproduces the committed golden files exactly: every bit of every double and every byte of every snapshot. CI runs this on Linux, macOS and Windows, so a pass means the engine is deterministic across them.

use motes::Result;
use motes_fixtures::golden;
use serde_json::Value;
use std::path::Path;

const REFRESH: &str = "if the change is deliberate, refresh the files with `cargo run -p motes --example golden` and review the diff";

fn check(name: &str, actual: &Value) {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("golden").join(name);
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    let expected: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    assert!(expected != Value::Null, "{} is missing or not JSON; {REFRESH}", path.display());
    assert_eq!(golden::first_difference(&expected, actual), None, "{name} differs; {REFRESH}");
}

#[test]
fn maths_match_the_golden_file() -> Result<()> {
    check("maths.json", &golden::maths()?);
    Ok(())
}

#[test]
fn the_random_stream_matches_the_golden_file() -> Result<()> {
    check("rng.json", &golden::rng()?);
    Ok(())
}

#[test]
fn noise_matches_the_golden_file() -> Result<()> {
    check("noise.json", &golden::noise()?);
    Ok(())
}

#[test]
fn spaces_match_the_golden_file() -> Result<()> {
    check("spaces.json", &golden::spaces()?);
    Ok(())
}

#[test]
fn transfers_match_the_golden_file() -> Result<()> {
    check("transfers.json", &golden::transfers()?);
    Ok(())
}

#[test]
fn worlds_match_the_golden_file() -> Result<()> {
    check("worlds.json", &golden::worlds()?);
    Ok(())
}

#[test]
fn search_logs_match_the_golden_file() -> Result<()> {
    check("search.json", &golden::searches()?);
    Ok(())
}

#[test]
fn the_numerical_searches_match_the_golden_file() -> Result<()> {
    check("search_numeric.json", &golden::search_numeric()?);
    Ok(())
}

#[test]
fn every_golden_file_is_checked_and_canonical() -> Result<()> {
    let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("golden");
    let mut on_disk: Vec<String> = std::fs::read_dir(&directory)
        .map(|entries| {
            entries
                .filter_map(std::io::Result::ok)
                .map(|entry| entry.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    on_disk.sort();
    let mut built: Vec<String> = Vec::new();
    for (name, value) in golden::files()? {
        let text = std::fs::read_to_string(directory.join(name)).unwrap_or_default();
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
