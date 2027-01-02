//! Helpers shared by the integration tests: running the built binary and making scratch directories.

use std::error::Error;
use std::path::{Path, PathBuf};
use std::process::Command;

/// The error type of every test.
pub type Failure = Box<dyn Error>;

/// The result of every test and helper.
pub type TestResult<T = ()> = Result<T, Failure>;

/// What a run of the binary left behind.
pub struct Run {
    pub status: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

/// Runs `motes` with arguments in a directory.
pub fn motes_in(directory: &Path, arguments: &[&str]) -> TestResult<Run> {
    let output = Command::new(env!("CARGO_BIN_EXE_motes"))
        .args(arguments)
        .current_dir(directory)
        .output()?;
    Ok(Run {
        status: output.status.code(),
        stdout: String::from_utf8(output.stdout)?,
        stderr: String::from_utf8(output.stderr)?,
    })
}

/// Runs `motes` and returns what it printed, which must be everything it did: success and an empty standard error.
pub fn motes(arguments: &[&str]) -> TestResult<String> {
    let run = motes_in(Path::new(env!("CARGO_TARGET_TMPDIR")), arguments)?;
    assert_eq!(run.status, Some(0), "{arguments:?} failed: {}", run.stderr);
    assert_eq!(run.stderr, "", "{arguments:?} wrote to standard error");
    Ok(run.stdout)
}

/// Runs `motes` expecting a failure with this status and returns its message.
pub fn motes_fails(arguments: &[&str], status: i32) -> TestResult<String> {
    let run = motes_in(Path::new(env!("CARGO_TARGET_TMPDIR")), arguments)?;
    assert_eq!(run.status, Some(status), "{arguments:?}: {}", run.stderr);
    assert_eq!(run.stdout, "", "{arguments:?} printed to standard output despite failing");
    Ok(run.stderr)
}

/// Runs `motes` in a directory expecting success and returns what it printed.
pub fn motes_ok_in(directory: &Path, arguments: &[&str]) -> TestResult<String> {
    let run = motes_in(directory, arguments)?;
    assert_eq!(run.status, Some(0), "{arguments:?} failed: {}", run.stderr);
    Ok(run.stdout)
}

/// What a search says on standard error before it starts, of the log its `--out` names: where the rows go, and how to carry on if the search is stopped.
pub fn rows_go_to(out: &str) -> String {
    format!(
        "motes: rows go to {out}.partial, which becomes {out} when the search is done; if it is stopped, add --resume {out}.partial to carry on from its rows\n"
    )
}

/// What a search says on standard error before it starts, of the CSV its `--csv` names: where the rows go, and that a stopped search cannot be resumed from them.
pub fn csv_rows_go_to(csv: &str) -> String {
    format!(
        "motes: rows go to {csv}.partial, which becomes {csv} when the search is done; if it is stopped, only a log written with --out can be resumed\n"
    )
}

/// A fresh empty directory for one test.
pub fn scratch(name: &str) -> TestResult<PathBuf> {
    let directory = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(name);
    // The directory is absent on the first run, which is the only reason removing it can fail.
    let _ = std::fs::remove_dir_all(&directory);
    std::fs::create_dir_all(&directory)?;
    Ok(directory)
}

/// The value at a JSON pointer such as `/metrics/density`, or null when there is none.
pub fn at(value: &serde_json::Value, pointer: &str) -> serde_json::Value {
    let found = value.pointer(pointer).cloned();
    found.unwrap_or(serde_json::Value::Null)
}
