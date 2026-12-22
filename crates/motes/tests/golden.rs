//! The engine reproduces the committed `v3_manifest.json` exactly: every bit of every double and every byte of every snapshot.

use motes::World;
use motes::topology::SpaceKind;
use motes_fixtures::golden;
use serde_json::Value;
use std::collections::BTreeSet;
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

/// The tag of a kind of space in the manifest. A kind added to [`SpaceKind`] fails to compile here until it is named, and then fails the test below until it has a drawing world.
const fn tag(kind: &SpaceKind) -> &'static str {
    match kind {
        SpaceKind::Cubic { .. } => "cubic",
        SpaceKind::Hex { .. } => "hex",
        SpaceKind::Geodesic { .. } => "geodesic",
        SpaceKind::Network { .. } => "network",
        SpaceKind::Topopolis(_) => "topopolis",
        SpaceKind::OrbitalSystem(_) => "orbitalSystem",
        SpaceKind::Continuous { .. } => "continuous",
    }
}

/// Whether a world draws a stroke in the ticks the manifest's probes cover, which run to its last snapshot.
fn draws(mut world: World) -> motes::Result<bool> {
    let mut drew = false;
    for _ in 0..golden::PROBED_TICKS {
        world.step()?;
        drew |= !world.strokes().is_empty();
    }
    Ok(drew)
}

#[test]
fn every_kind_of_space_in_the_manifest_has_a_world_that_draws_on_it() -> TestResult {
    let spaces = golden::spaces()?;
    let recorded: BTreeSet<String> = spaces
        .as_object()
        .ok_or("the spaces are not a JSON object")?
        .values()
        .filter_map(|space| space.pointer("/kind/kind")?.as_str().map(str::to_owned))
        .collect();
    let mut drawn = BTreeSet::new();
    for (name, populated) in golden::drawing_worlds() {
        let world = populated()?;
        drawn.insert(tag(&world.space().kind()).to_owned());
        assert!(draws(world)?, "{name} draws nothing");
    }
    assert_eq!(drawn, recorded, "the kinds of space with a drawing world");
    Ok(())
}
