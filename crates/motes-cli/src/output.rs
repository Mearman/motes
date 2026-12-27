//! Writing what a command gives: every command prints and saves through here, so a closed pipe is reported as an error instead of a panic, and no file is replaced unless `--force` says to.

use crate::error::{CliError, Result};
use serde::Serialize;
use std::io::Write;
use std::path::{Path, PathBuf};

/// Prints one line to standard output.
///
/// # Errors
///
/// [`crate::error::CliError::Failure`] when standard output cannot be written.
pub fn line(text: &str) -> Result<()> {
    let mut out = std::io::stdout().lock();
    writeln!(out, "{text}")?;
    out.flush()?;
    Ok(())
}

/// Prints a value as one line of compact JSON.
///
/// # Errors
///
/// As [`self::line`], and [`crate::error::CliError::Failure`] when the value cannot be written as JSON.
pub fn json_line<T: Serialize>(value: &T) -> Result<()> {
    line(&serde_json::to_string(value)?)
}

/// Prints text that already ends with a newline, or is empty.
///
/// # Errors
///
/// As [`self::line`].
pub fn text(text: &str) -> Result<()> {
    let mut out = std::io::stdout().lock();
    out.write_all(text.as_bytes())?;
    out.flush()?;
    Ok(())
}

/// Checks the files a command is asked to write, each given with its flag, so a command that cannot keep what it makes is refused before it does the work.
///
/// # Errors
///
/// [`CliError::Usage`] naming the flag of a file that is there already unless `force` is set, or the two flags that name one file.
pub fn check(files: &[(&str, Option<&PathBuf>)], force: bool) -> Result<()> {
    let mut seen: Vec<(&str, PathBuf)> = Vec::new();
    for (flag, path) in files {
        let Some(path) = path else { continue };
        if path.is_file() && !force {
            return Err(CliError::usage(format!("{flag} {}", exists(path))));
        }
        // A device such as /dev/null takes any number of outputs.
        if path.exists() && !path.is_file() {
            continue;
        }
        let absolute = std::path::absolute(path)?;
        if let Some((other, _)) = seen.iter().find(|(_, earlier)| *earlier == absolute) {
            return Err(CliError::usage(format!(
                "{other} and {flag} both write {}",
                path.display()
            )));
        }
        seen.push((flag, absolute));
    }
    Ok(())
}

fn exists(path: &Path) -> String {
    format!("{}: the file exists, and only --force replaces it", path.display())
}

/// Writes a file a command was asked for. When that replaces a file, which only `force` allows, it says so on standard error once the new contents are written.
///
/// # Errors
///
/// [`CliError::Failure`] naming the file when it is there without `force`, or cannot be written, or when standard error cannot.
pub fn file(path: &Path, contents: &[u8], force: bool) -> Result<()> {
    let failed = |error: std::io::Error| CliError::failure(format!("{}: {error}", path.display()));
    // Only a regular file holds contents to lose: a device such as /dev/null does not.
    let replaces = path.is_file();
    // The file can have been made since the command began.
    if replaces && !force {
        return Err(CliError::failure(exists(path)));
    }
    std::fs::write(path, contents).map_err(failed)?;
    if replaces {
        writeln!(std::io::stderr().lock(), "motes: replaced {}", path.display())?;
    }
    Ok(())
}
