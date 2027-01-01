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

/// What a stopped command left under the first of the names a file grows under, while the file growing now has yet to hold all of it.
struct Behind {
    path: PathBuf,
    held: Vec<u8>,
    /// How many of its bytes the growing file has matched.
    matched: usize,
}

/// A growing file that took the name an earlier one left, having come to hold all of it.
pub struct Renamed {
    from: PathBuf,
    to: PathBuf,
}

impl std::fmt::Display for Renamed {
    fn fmt(&self, out: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            out,
            "motes: {} holds every row of {} and takes its name",
            self.from.display(),
            self.to.display()
        )
    }
}

/// A file written a piece at a time while a command works, so whatever stops the command leaves what was written.
///
/// It grows beside the file it is to be, under that name and `.partial`, and takes the name only when it is finished, so a file of the name asked for is always whole and one it replaces stays until then. It is held for as long as it grows, so no other command removes or replaces it. A later number (`.partial-2`) is taken when the first is there already, and the file takes the first name once it holds all of what is under it, so the file of that name is the one that got furthest.
pub struct Growing {
    file: File,
    /// The file the text goes to.
    at: PathBuf,
    place: Place,
    written: bool,
    behind: Option<Behind>,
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
            return Ok(Self {
                file,
                at: path.into(),
                place: Place::Device,
                written: false,
                behind: None,
            });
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
        let first = partial(&target, 1);
        let behind = (at != first).then(|| left_under(first)).flatten();
        Ok(Self { file, at, place: Place::Beside { target, replaces }, written: false, behind })
    }

    /// Where the text goes until the file is finished, and the name it takes then; undefined for a device.
    #[must_use]
    pub fn growing(&self) -> Option<(&Path, &Path)> {
        match &self.place {
            Place::Device => None,
            Place::Beside { target, .. } => Some((&self.at, target)),
        }
    }

    /// Adds text to the end of the file, and says so when the file thereby takes the first of its names.
    ///
    /// # Errors
    ///
    /// [`CliError::Failure`] naming the file when it cannot be written or renamed.
    pub fn write(&mut self, text: &str) -> Result<Option<Renamed>> {
        self.file.write_all(text.as_bytes()).map_err(|error| naming(&self.at, &error))?;
        self.written = true;
        let Some(behind) = &mut self.behind else { return Ok(None) };
        let Some(rest) = behind.held.get(behind.matched..) else { return Ok(None) };
        let shared = rest.len().min(text.len());
        if rest.get(..shared) != text.as_bytes().get(..shared) {
            self.behind = None;
            return Ok(None);
        }
        behind.matched += shared;
        if behind.matched < behind.held.len() {
            return Ok(None);
        }
        let Some(Behind { path, held, .. }) = self.behind.take() else { return Ok(None) };
        // One that another command took since, or cannot be told apart from one in use, is left as it is.
        let Ok(Some(claimed)) = claim(&path) else { return Ok(None) };
        if std::fs::read(&path).ok().as_ref() != Some(&held) {
            return Ok(None);
        }
        replace(&self.at, &path, claimed).map_err(|error| naming(&self.at, &error))?;
        Ok(Some(Renamed { from: std::mem::replace(&mut self.at, path.clone()), to: path }))
    }

    /// Puts the finished file in its place, saying so on standard error when it replaces one, and removes what stopped commands left beside it of which it holds every byte.
    ///
    /// # Errors
    ///
    /// [`CliError::Failure`] naming the file when it cannot take its place, when one was made there since the command began and it may not be replaced, or when standard error cannot be written. What cannot be cleared away beside a file that took its place is said on standard error and is no error.
    pub fn finish(self) -> Result<()> {
        // The file stays open, and so held, until it has its new name.
        let Self { file, at, place, .. } = self;
        let Place::Beside { target, replaces } = place else { return Ok(()) };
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
        drop(file);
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
        let Self { file, at, place, written, .. } = self;
        if matches!(place, Place::Device) {
            return Ok(None);
        }
        if written {
            return Ok(Some(at));
        }
        std::fs::remove_file(&at).map_err(|error| naming(&at, &error))?;
        drop(file);
        Ok(None)
    }
}

fn naming(path: &Path, error: &std::io::Error) -> CliError {
    CliError::failure(format!("{}: {error}", path.display()))
}

/// What is under a name a file grows under, when a command that has since stopped left it there. One that holds nothing can be a command that has only begun, so it counts for nothing, as does one that cannot be read.
fn left_under(path: PathBuf) -> Option<Behind> {
    let _claimed = claim(&path).ok().flatten()?;
    let held = std::fs::read(&path).ok().filter(|held| !held.is_empty())?;
    Some(Behind { path, held, matched: 0 })
}

/// The names a file grows under beside `target`: `log.jsonl.partial`, then `log.jsonl.partial-2` and so on. Where the file system takes no name that long, the end of the target's name makes way for the suffix.
#[must_use]
pub fn partial(target: &Path, number: u32) -> PathBuf {
    let suffix = if number > 1 { format!(".partial-{number}") } else { ".partial".to_owned() };
    let mut name = target.file_name().map_or_else(OsString::new, OsString::from);
    name.push(&suffix);
    let whole = target.with_file_name(name);
    let too_long = std::fs::symlink_metadata(&whole)
        .is_err_and(|error| error.kind() == ErrorKind::InvalidFilename);
    let Some(name) = target.file_name().and_then(std::ffi::OsStr::to_str).filter(|_| too_long)
    else {
        return whole;
    };
    // The suffix is ASCII, so dropping as many characters as it has leaves a name no longer than the target's, however the file system counts.
    let kept = name.chars().count().saturating_sub(suffix.len());
    let short: String = name.chars().take(kept).chain(suffix.chars()).collect();
    target.with_file_name(short)
}

/// Makes the file that grows beside another, under the first of its names that no earlier command's file still has, and holds it.
fn beside(target: &Path) -> std::io::Result<(File, PathBuf)> {
    let mut number = 1_u32;
    loop {
        let path = partial(target, number);
        number += 1;
        // A shortened name can be the target's own.
        if path == target {
            continue;
        }
        let mut options = File::options();
        options.write(true).create_new(true);
        // Windows holds the file by how it is opened, the others by a lock taken on it.
        #[cfg(windows)]
        keep_others_from_writing(&mut options);
        match options.open(&path) {
            Err(error) if error.kind() == ErrorKind::AlreadyExists => {}
            opened => {
                let file = opened?;
                #[cfg(unix)]
                hold(&file)?;
                return Ok((file, path));
            }
        }
    }
}

/// Windows refuses to open a file for writing while a handle that does not share it for writing is open, which is how [`claim`] learns that a file is still growing. Reading it, and renaming or removing it through another handle, stay possible.
#[cfg(windows)]
fn keep_others_from_writing(options: &mut std::fs::OpenOptions) {
    use std::os::windows::fs::OpenOptionsExt;
    /// `FILE_SHARE_READ` and `FILE_SHARE_DELETE`.
    const SHARE_READ_AND_DELETE: u32 = 0x1 | 0x4;
    options.share_mode(SHARE_READ_AND_DELETE);
}

/// Holds a growing file until it is closed, which a killed process does too.
#[cfg(unix)]
fn hold(file: &File) -> std::io::Result<()> {
    match file.lock() {
        // A file system that locks nothing leaves every file on it where it is, as `claim` fails there too.
        Err(error) if error.kind() == ErrorKind::Unsupported => Ok(()),
        locked => locked,
    }
}

/// Takes hold of a file that grew beside another, so that it can be removed or replaced: nothing when a command is still writing it.
///
/// # Errors
///
/// Why it cannot be told whether the file is in use.
#[cfg(unix)]
fn claim(path: &Path) -> std::io::Result<Option<File>> {
    use std::os::unix::fs::MetadataExt;
    let file = File::open(path)?;
    match file.try_lock() {
        Ok(()) => {}
        Err(std::fs::TryLockError::WouldBlock) => return Ok(None),
        Err(std::fs::TryLockError::Error(error)) => return Err(error),
    }
    // The name may have passed to another file since this one was opened.
    let (held, named) = (file.metadata()?, std::fs::metadata(path)?);
    Ok(((held.dev(), held.ino()) == (named.dev(), named.ino())).then_some(file))
}

/// Takes hold of a file that grew beside another, so that it can be removed or replaced: nothing when a command is still writing it.
///
/// # Errors
///
/// Why it cannot be told whether the file is in use.
#[cfg(windows)]
fn claim(path: &Path) -> std::io::Result<Option<File>> {
    /// `ERROR_SHARING_VIOLATION`.
    const IN_USE: i32 = 32;
    match File::options().write(true).open(path) {
        Err(error) if error.raw_os_error() == Some(IN_USE) => Ok(None),
        opened => opened.map(Some),
    }
}

/// Gives the file at `from` the name of a claimed one, which is held until it is replaced.
#[cfg(unix)]
fn replace(from: &Path, to: &Path, claimed: File) -> std::io::Result<()> {
    let renamed = std::fs::rename(from, to);
    drop(claimed);
    renamed
}

/// Windows does not replace an open file everywhere, so the claim is given up first.
#[cfg(windows)]
fn replace(from: &Path, to: &Path, claimed: File) -> std::io::Result<()> {
    drop(claimed);
    std::fs::rename(from, to)
}

/// Removes the files stopped commands left beside `target` whose every byte `target` now begins with, as the log of a stopped run of the same command does, and says so. One that holds anything else, or that a command is still writing, is kept.
///
/// `target` is whole by now, so what cannot be looked at or removed is said on standard error and stays.
///
/// # Errors
///
/// [`CliError::Failure`] when standard error cannot be written.
fn remove_superseded(target: &Path) -> Result<()> {
    let unlooked = |error: std::io::Error| {
        writeln!(
            std::io::stderr().lock(),
            "motes: {} is written, but what stopped commands left beside it was not looked for: {error}",
            target.display()
        )
    };
    let Some(parent) = target.parent() else { return Ok(()) };
    // A bare file name has an empty parent, which is the working directory.
    let looked = std::fs::read(target).and_then(|whole| {
        let entries = std::fs::read_dir(Path::new(".").join(parent))?;
        Ok((whole, entries.collect::<std::io::Result<Vec<_>>>()?))
    });
    let (whole, entries) = match looked {
        Ok(looked) => looked,
        Err(error) => return Ok(unlooked(error)?),
    };
    for entry in entries {
        let left = entry.file_name();
        let Some(number) = left.to_str().and_then(partial_number) else { continue };
        let path = target.with_file_name(&left);
        if path == target || partial(target, number) != path {
            continue;
        }
        match remove_if_held_by(&path, &whole) {
            Ok(false) => {}
            Ok(true) => {
                writeln!(
                    std::io::stderr().lock(),
                    "motes: removed {}, whose rows {} holds",
                    path.display(),
                    target.display()
                )?;
            }
            // Another command cleared it first.
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => {
                writeln!(std::io::stderr().lock(), "motes: kept {}: {error}", path.display())?;
            }
        }
    }
    Ok(())
}

/// The number of a name a file grows under, or nothing for any other name.
fn partial_number(name: &str) -> Option<u32> {
    let (_, rest) = name.rsplit_once(".partial")?;
    if rest.is_empty() {
        return Some(1);
    }
    rest.strip_prefix('-').and_then(|number| number.parse().ok()).filter(|number| *number > 1)
}

/// Removes a file a stopped command left when `whole` begins with all of it, and says whether it did.
fn remove_if_held_by(path: &Path, whole: &[u8]) -> std::io::Result<bool> {
    let Some(_claimed) = claim(path)? else { return Ok(false) };
    let held = std::fs::read(path)?;
    // An empty one can be a command that has only begun.
    if held.is_empty() || !whole.starts_with(&held) {
        return Ok(false);
    }
    std::fs::remove_file(path)?;
    Ok(true)
}
