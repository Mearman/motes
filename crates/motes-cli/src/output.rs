//! Writing what a command gives: every command prints and saves through here, so a closed pipe is reported as an error instead of a panic, and no file is replaced unless `--force` says to.

use crate::error::{CliError, Result};
use serde::Serialize;
use std::ffi::OsString;
use std::fs::File;
use std::io::{ErrorKind, Write};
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

/// Checks the files a command is asked to write, each given with its flag.
///
/// A command that cannot keep what it makes is so refused before it does the work. It opens each file to be sure, and leaves every one as it was.
///
/// # Errors
///
/// [`CliError::Usage`] naming the flag of a file that is there already unless `force` is set, of one that cannot be written, or the two flags that name one file.
pub fn check(files: &[(&str, Option<&PathBuf>)], force: bool) -> Result<()> {
    let mut seen: Vec<(&str, PathBuf)> = Vec::new();
    for (flag, path) in files {
        let Some(path) = path else { continue };
        let refused =
            |reason: String| CliError::usage(format!("{flag} {}: {reason}", path.display()));
        if path.is_dir() {
            return Err(refused("it is a directory, not a file".to_owned()));
        }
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
        // A bare file name has an empty parent, which is the working directory.
        if let Some(parent) = path.parent().filter(|parent| !parent.as_os_str().is_empty()) {
            if !parent.exists() {
                return Err(refused(format!("the directory {} does not exist", parent.display())));
            }
            if !parent.is_dir() {
                return Err(refused(format!("{} is not a directory", parent.display())));
            }
        }
        probe(path).map_err(|error| refused(error.to_string()))?;
    }
    Ok(())
}

/// Opens a file for writing to learn whether it can be, without changing what it holds; one that is not there is made and removed.
fn probe(path: &Path) -> std::io::Result<()> {
    if path.is_file() {
        return File::options().write(true).open(path).map(|_| ());
    }
    drop(open_new(path)?);
    std::fs::remove_file(path.canonicalize()?)
}

/// Makes a file that is not there. A link that leads nowhere is followed, so the file it names is made; any other name must be free.
fn open_new(path: &Path) -> std::io::Result<File> {
    let mut options = File::options();
    options.write(true);
    if path.is_symlink() {
        options.create(true).truncate(false);
    } else {
        options.create_new(true);
    }
    options.open(path)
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
    let failed = |error: std::io::Error| naming(path, &error);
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

/// Where the text of a [`Growing`] file goes.
enum Place {
    /// A device, which holds nothing to keep or remove.
    Device,
    /// A file beside the one it becomes once it is whole.
    Beside { target: PathBuf, replaces: bool },
}

/// A file written a piece at a time while a command works, so whatever stops the command leaves what was written.
///
/// It grows beside the file it is to be, under that name and `.partial`, and takes the name only when it is finished, so a file of the name asked for is always whole and one it replaces stays until then.
pub struct Growing {
    file: File,
    /// The file the text goes to.
    at: PathBuf,
    place: Place,
    written: bool,
}

impl Growing {
    /// Opens the file.
    ///
    /// # Errors
    ///
    /// [`CliError::Failure`] naming the file when it is there without `force`, or cannot be opened.
    pub fn create(path: &Path, force: bool) -> Result<Self> {
        let failed = |error: std::io::Error| naming(path, &error);
        let replaces = path.is_file();
        if replaces && !force {
            return Err(CliError::failure(exists(path)));
        }
        if !replaces && path.exists() {
            let file = File::options().write(true).open(path).map_err(failed)?;
            return Ok(Self { file, at: path.into(), place: Place::Device, written: false });
        }
        // Renaming over a link would replace the link and not the file it leads to, one that is not there yet included.
        let target = if !path.is_symlink() {
            path.into()
        } else if replaces {
            path.canonicalize().map_err(failed)?
        } else {
            let led = std::fs::read_link(path).map_err(failed)?;
            path.parent().map_or_else(|| led.clone(), |parent| parent.join(&led))
        };
        let (file, at) = beside(&target).map_err(failed)?;
        Ok(Self { file, at, place: Place::Beside { target, replaces }, written: false })
    }

    /// Adds text to the end of the file.
    ///
    /// # Errors
    ///
    /// [`CliError::Failure`] naming the file when it cannot be written.
    pub fn write(&mut self, text: &str) -> Result<()> {
        self.file.write_all(text.as_bytes()).map_err(|error| naming(&self.at, &error))?;
        self.written = true;
        Ok(())
    }

    /// Puts the finished file in its place, saying so on standard error when it replaces one, and removes what stopped commands left beside it of which it holds every byte.
    ///
    /// # Errors
    ///
    /// [`CliError::Failure`] naming the file when it cannot take its place, when one was made there since the command began and it may not be replaced, or when standard error cannot be written.
    pub fn finish(self) -> Result<()> {
        let Self { file, at, place, .. } = self;
        let Place::Beside { target, replaces } = place else { return Ok(()) };
        // Some systems move no file that is open.
        drop(file);
        if replaces {
            std::fs::metadata(&target)
                .and_then(|replaced| std::fs::set_permissions(&at, replaced.permissions()))
                .map_err(|error| naming(&at, &error))?;
        } else if target.is_file() {
            return Err(CliError::failure(format!(
                "{}; {} holds what this command wrote",
                exists(&target),
                at.display()
            )));
        }
        std::fs::rename(&at, &target).map_err(|error| naming(&at, &error))?;
        if replaces {
            writeln!(std::io::stderr().lock(), "motes: replaced {}", target.display())?;
        }
        remove_superseded(&target)
    }

    /// Leaves the file as far as it got and returns where it is, or removes one that holds nothing.
    ///
    /// # Errors
    ///
    /// [`CliError::Failure`] naming the file when it cannot be removed.
    pub fn stop(self) -> Result<Option<PathBuf>> {
        let Self { file, at, place, written } = self;
        drop(file);
        if matches!(place, Place::Device) {
            return Ok(None);
        }
        if written {
            return Ok(Some(at));
        }
        std::fs::remove_file(&at).map_err(|error| naming(&at, &error))?;
        Ok(None)
    }
}

fn naming(path: &Path, error: &std::io::Error) -> CliError {
    CliError::failure(format!("{}: {error}", path.display()))
}

/// The names a file grows under beside `target`: `log.jsonl.partial`, then `log.jsonl.partial-2` and so on.
fn partial(target: &Path, number: u32) -> PathBuf {
    let mut name = target.file_name().map_or_else(OsString::new, OsString::from);
    name.push(".partial");
    if number > 1 {
        name.push(format!("-{number}"));
    }
    target.with_file_name(name)
}

/// Makes the file that grows beside another, under the first of its names that no earlier command's file still has.
fn beside(target: &Path) -> std::io::Result<(File, PathBuf)> {
    let mut number = 1_u32;
    loop {
        let path = partial(target, number);
        match File::create_new(&path) {
            Err(error) if error.kind() == ErrorKind::AlreadyExists => number += 1,
            opened => return opened.map(|file| (file, path)),
        }
    }
}

/// Removes the files stopped commands left beside `target` whose every byte `target` now begins with, as the log of a stopped run of the same command does, and says so. One that holds anything else is kept.
///
/// # Errors
///
/// [`CliError::Failure`] naming a file that cannot be read or removed, or when standard error cannot be written.
fn remove_superseded(target: &Path) -> Result<()> {
    let whole = std::fs::read(target).map_err(|error| naming(target, &error))?;
    let Some(name) = target.file_name().and_then(std::ffi::OsStr::to_str) else { return Ok(()) };
    let Some(parent) = target.parent() else { return Ok(()) };
    let prefix = format!("{name}.partial");
    // A bare file name has an empty parent, which is the working directory.
    let entries = std::fs::read_dir(Path::new(".").join(parent))
        .map_err(|error| naming(target, &error))?;
    for entry in entries {
        let entry = entry.map_err(|error| naming(target, &error))?;
        let left = entry.file_name();
        let Some(rest) = left.to_str().and_then(|left| left.strip_prefix(&prefix)) else {
            continue;
        };
        let numbered = rest.strip_prefix('-').is_some_and(|number| number.parse::<u32>().is_ok());
        if !(rest.is_empty() || numbered) {
            continue;
        }
        let path = target.with_file_name(entry.file_name());
        let held = std::fs::read(&path).map_err(|error| naming(&path, &error))?;
        // An empty one can be a command that has only begun.
        if held.is_empty() || !whole.starts_with(&held) {
            continue;
        }
        std::fs::remove_file(&path).map_err(|error| naming(&path, &error))?;
        writeln!(
            std::io::stderr().lock(),
            "motes: removed {}, whose rows {} holds",
            path.display(),
            target.display()
        )?;
    }
    Ok(())
}
