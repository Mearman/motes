//! Writing what a command gives: every command prints and saves through here, so a closed pipe is reported as an error instead of a panic, and no file is replaced without saying so.

use crate::error::{CliError, Result};
use serde::Serialize;
use std::io::Write;
use std::path::Path;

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

/// Writes a file a command was asked for. When that replaces a file, it says so on standard error once the new contents are written.
///
/// # Errors
///
/// [`CliError::Failure`] naming the file when it cannot be written, or when standard error cannot.
pub fn file(path: &Path, contents: &[u8]) -> Result<()> {
    let failed = |error: std::io::Error| CliError::failure(format!("{}: {error}", path.display()));
    // Only a regular file holds contents to lose: a device such as /dev/null does not.
    let replaces = path.is_file();
    std::fs::write(path, contents).map_err(failed)?;
    if replaces {
        writeln!(std::io::stderr().lock(), "motes: replaced {}", path.display())?;
    }
    Ok(())
}
