//! The web app's experiment panel writes its search logs byte for byte as `motes search` does, and its tests compare against files this binary wrote (`app/test/fixtures/cli`). These tests keep those files current: the binary, run with the flags each was made with, must still write exactly them.

use crate::common::{TestResult, motes_ok_in, scratch};
use std::path::PathBuf;

/// Where the app keeps the command line's logs.
fn fixture(name: &str) -> PathBuf {
    [env!("CARGO_MANIFEST_DIR"), "..", "..", "app", "test", "fixtures", "cli", name]
        .iter()
        .collect()
}

/// The base address every link of the fixtures is written with.
const BASE: &str = "https://mearman.github.io/motes/";

/// Runs a search writing a log and, when `csv` is set, a CSV beside it, and checks both against the app's fixtures of that name.
fn check(name: &str, flags: &[&str], csv: bool) -> TestResult {
    let directory = scratch(&format!("app-log-{name}"))?;
    let out = format!("{name}.jsonl");
    let table = format!("{name}.csv");
    let mut arguments: Vec<&str> = vec!["search"];
    arguments.extend_from_slice(flags);
    arguments.extend_from_slice(&["--out", &out]);
    if csv {
        arguments.extend_from_slice(&["--base-url", BASE, "--csv", &table]);
    }
    motes_ok_in(&directory, &arguments)?;
    assert_eq!(std::fs::read(directory.join(&out))?, std::fs::read(fixture(&out))?, "{out}");
    if csv {
        assert_eq!(
            std::fs::read(directory.join(&table))?,
            std::fs::read(fixture(&table))?,
            "{table}"
        );
    }
    Ok(())
}

#[test]
fn writes_the_logs_the_app_compares_against() -> TestResult {
    check(
        "life",
        &["life", "--param", "size=8", "--param-range", "density=0.1:0.6", "--searcher", "random"]
            .into_iter()
            .chain([
                "--objective",
                "density:max",
                "--budget",
                "6",
                "--replicates",
                "2",
                "--seed",
                "3",
                "--ticks",
                "5",
                "--batch-size",
                "2",
            ])
            .collect::<Vec<_>>(),
        true,
    )?;
    check(
        "sandpile",
        &[
            "sandpile",
            "--param-range",
            "size=4:8",
            "--param-range",
            "drive=random,centre",
            "--searcher",
            "grid",
            "--objective",
            "topplings:max",
            "--budget",
            "4",
            "--seed",
            "2",
            "--ticks",
            "20",
        ],
        true,
    )?;
    check(
        "reservoir",
        &[
            "reservoir-valley",
            "--param",
            "size=16",
            "--param-range",
            "damHeight=0:8",
            "--searcher",
            "grid",
            "--objective",
            "floodedArea:min",
            "--budget",
            "9",
            "--seed",
            "7",
        ],
        false,
    )
}
