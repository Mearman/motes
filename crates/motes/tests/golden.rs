//! The engine reproduces the committed `v3_manifest.json` exactly: every bit of every double and every byte of every snapshot.

use motes_fixtures::golden;
use serde_json::Value;
use std::path::Path;

const REFRESH: &str = "if the change is deliberate, refresh `v3_manifest.json` with `cargo run -p motes --example golden` and review the diff";

type TestResult = Result<(), Box<dyn core::error::Error>>;

#[test]
fn v3_manifest_matches_the_engine_and_schema_lock() -> TestResult {
    let path =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("golden").join("v3_manifest.json");
    let text = std::fs::read_to_string(&path)
        .map_err(|error| format!("{} is unreadable: {error}; {REFRESH}", path.display()))?;
    let expected: Value = serde_json::from_str(&text)
        .map_err(|error| format!("{} is not JSON: {error}; {REFRESH}", path.display()))?;
    assert_eq!(
        expected.get("formatVersion").and_then(Value::as_u64),
        Some(u64::from(golden::MANIFEST_FORMAT_VERSION)),
        "v3_manifest.json formatVersion mismatch"
    );
    assert_eq!(
        expected.get("schemaHash").and_then(Value::as_str),
        Some(golden::manifest_schema_hash().as_str()),
        "v3_manifest.json schemaHash mismatch; {REFRESH}"
    );
    let actual = golden::v3_manifest()?;
    assert_eq!(
        golden::first_difference(&expected, &actual),
        None,
        "v3_manifest.json differs; {REFRESH}"
    );
    assert_eq!(
        text.replace("\r\n", "\n"),
        golden::render(&actual),
        "v3_manifest.json is not in canonical form; {REFRESH}"
    );
    Ok(())
}

#[test]
fn only_v3_manifest_exists_in_golden_directory() -> TestResult {
    let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("golden");
    let mut on_disk: Vec<String> = Vec::new();
    for entry in std::fs::read_dir(&directory)? {
        on_disk.push(entry?.file_name().to_string_lossy().into_owned());
    }
    on_disk.sort();
    assert_eq!(
        on_disk,
        vec!["v3_manifest.json".to_owned()],
        "obsolete v2 golden files must not linger beside v3_manifest.json"
    );
    Ok(())
}
