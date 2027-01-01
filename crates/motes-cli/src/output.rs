//! Writing what a command gives: every command prints and saves through here, so a closed pipe is reported as an error instead of a panic, and no file is replaced unless `--force` says to.

use crate::error::{CliError, Result};
use crate::run::fnv1a64;
use serde::Serialize;
use std::borrow::Cow;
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

/// How far the growing file has got in holding all of what a stopped command left.
enum Progress {
    /// It holds something else, so the stopped command's rows are another search's.
    Diverged,
    /// It holds the start of them only.
    Short,
    /// It holds every one of them.
    Whole,
}

impl Behind {
    /// Takes in the text the growing file was given since the last call, or all it holds at the first.
    fn advance(&mut self, text: &[u8]) -> Progress {
        let Some(rest) = self.held.get(self.matched..) else { return Progress::Diverged };
        let shared = rest.len().min(text.len());
        if rest.get(..shared) != text.get(..shared) {
            return Progress::Diverged;
        }
        self.matched += shared;
        if self.matched < self.held.len() { Progress::Short } else { Progress::Whole }
    }
}

/// What a growing file has yet to do about the stopped command's file under the first of its names.
enum Follow {
    /// Nothing: it has the first name, or holds other rows than the file under it.
    Done,
    /// That name is held by a command that is running, or holds nothing, so it is looked at again with each row.
    Waiting(PathBuf),
    /// That name holds the rows of a stopped command, which the growing file has yet to hold all of.
    Behind(Behind),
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
    follow: Follow,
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
                follow: Follow::Done,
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
        let follow = if at == first {
            Follow::Done
        } else {
            left_under(first.clone()).map_or(Follow::Waiting(first), Follow::Behind)
        };
        Ok(Self { file, at, place: Place::Beside { target, replaces }, written: false, follow })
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
        let (mut behind, fresh) = match std::mem::replace(&mut self.follow, Follow::Done) {
            Follow::Done => return Ok(None),
            Follow::Behind(behind) => (behind, Cow::Borrowed(text.as_bytes())),
            Follow::Waiting(first) => {
                // A command that held the name may have stopped since, and what this file holds is then what it has to match.
                let Some(behind) = left_under(first.clone()) else {
                    self.follow = Follow::Waiting(first);
                    return Ok(None);
                };
                let own = std::fs::read(&self.at).map_err(|error| naming(&self.at, &error))?;
                (behind, Cow::Owned(own))
            }
        };
        match behind.advance(&fresh) {
            Progress::Diverged => Ok(None),
            Progress::Short => {
                self.follow = Follow::Behind(behind);
                Ok(None)
            }
            Progress::Whole => self.take_name(behind),
        }
    }

    /// Takes the name of the file a stopped command left, whose every byte this file holds.
    fn take_name(&mut self, behind: Behind) -> Result<Option<Renamed>> {
        let Behind { path, held, .. } = behind;
        // One that another command took since, or cannot be told apart from one in use, is left as it is. The claim is kept until the name is taken, so no other command takes it between.
        let Ok(Some(claimed)) = claim(&path) else { return Ok(None) };
        if std::fs::read(&path).ok().as_ref() != Some(&held) {
            return Ok(None);
        }
        std::fs::rename(&self.at, &path).map_err(|error| naming(&self.at, &error))?;
        drop(claimed);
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
                .and_then(|()| std::fs::rename(&at, &target))
                .map_err(|error| naming(&at, &error))?;
        } else {
            publish(&at, &target).map_err(|error| match error.kind() {
                ErrorKind::AlreadyExists => CliError::failure(format!(
                    "{}; {} holds what this command wrote",
                    exists(&target),
                    at.display()
                )),
                _ => naming(&at, &error),
            })?;
        }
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

/// The names a file grows under beside `target`: `log.jsonl.partial`, then `log.jsonl.partial-2` and so on. Where the file system takes no name that long, the end of the target's name makes way for a hash of it and the suffix.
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
    // What is dropped is made up for by a hash of the whole name, so that no other target's name shortens to this one, and what is added is ASCII, so the name is no longer than the target's, however the file system counts.
    let hash = fnv1a64(name.as_bytes());
    let kept = name.chars().count().saturating_sub(suffix.len() + 1 + hash.len());
    let short: String =
        name.chars().take(kept).chain(['-']).chain(hash.chars()).chain(suffix.chars()).collect();
    target.with_file_name(short)
}

/// Makes the file that grows beside another, under the first of its names that no earlier command's file still has, and holds it.
fn beside(target: &Path) -> std::io::Result<(File, PathBuf)> {
    let mut number = 1_u32;
    loop {
        let path = partial(target, number);
        number += 1;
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
    let mut options = File::options();
    options.write(true);
    // Shared as the growing file is, so that two commands cannot both hold one.
    keep_others_from_writing(&mut options);
    match options.open(path) {
        Err(error) if error.raw_os_error() == Some(IN_USE) => Ok(None),
        opened => opened.map(Some),
    }
}

/// Gives the finished file at `at` the name `target` that nothing has, and fails with [`ErrorKind::AlreadyExists`] when something has, whatever another command did since it looked. A hard link takes the name or fails in one step, where a rename would replace what another command put there between looking and renaming, and the file has its whole contents under both names until `at` is removed.
fn publish(at: &Path, target: &Path) -> std::io::Result<()> {
    match std::fs::hard_link(at, target) {
        Ok(()) => std::fs::remove_file(at),
        Err(error) if error.kind() == ErrorKind::AlreadyExists => Err(error),
        // A file system without hard links, such as exFAT, refuses the link.
        Err(_) => rename_to_a_name_taken_first(at, target),
    }
}

/// As [`publish`], for a file system without hard links: the name is taken by making an empty file of it, which fails when something has it, and the finished file is renamed over that. A command stopped between the two leaves the name empty and the rows at `at`.
fn rename_to_a_name_taken_first(at: &Path, target: &Path) -> std::io::Result<()> {
    drop(File::options().write(true).create_new(true).open(target)?);
    std::fs::rename(at, target)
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

#[cfg(test)]
mod tests {
    use super::{ErrorKind, claim, publish, rename_to_a_name_taken_first};
    use std::path::{Path, PathBuf};

    type TestResult = Result<(), Box<dyn std::error::Error>>;
    type Publish = fn(&Path, &Path) -> std::io::Result<()>;

    fn scratch(name: &str) -> std::io::Result<PathBuf> {
        let directory =
            std::env::temp_dir().join(format!("motes-output-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&directory)?;
        Ok(directory)
    }

    #[test]
    fn a_name_another_command_took_is_not_replaced_by_publishing() -> TestResult {
        let ways: [(&str, Publish); 2] =
            [("link", publish), ("reserve", rename_to_a_name_taken_first)];
        for (way, take) in ways {
            let directory = scratch(way)?;
            let (at, target) = (directory.join("log.partial"), directory.join("log"));
            std::fs::write(&at, "mine")?;
            std::fs::write(&target, "theirs")?;
            let refused = take(&at, &target).err().ok_or("a taken name was replaced")?;
            assert_eq!(refused.kind(), ErrorKind::AlreadyExists, "{way}");
            assert_eq!(std::fs::read_to_string(&target)?, "theirs", "{way}");
            assert_eq!(std::fs::read_to_string(&at)?, "mine", "{way}");
            std::fs::remove_file(&target)?;
            take(&at, &target)?;
            assert_eq!(std::fs::read_to_string(&target)?, "mine", "{way}");
            assert!(!at.exists(), "{way}");
        }
        Ok(())
    }

    #[test]
    fn a_file_is_held_by_one_command_at_a_time() -> TestResult {
        let directory = scratch("claim")?;
        let path = directory.join("log.partial");
        std::fs::write(&path, "rows")?;
        let first = claim(&path)?.ok_or("a file nobody holds was in use")?;
        assert!(claim(&path)?.is_none(), "a file was held by two commands");
        drop(first);
        assert!(claim(&path)?.is_some(), "a file was in use after its holder let go");
        Ok(())
    }
}
