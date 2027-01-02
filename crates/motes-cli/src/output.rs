//! Writing what a command gives: every command prints and saves through here, so a closed pipe is reported as an error instead of a panic, and no file is replaced unless `--force` says to.

use crate::error::{CliError, Result};
use crate::run::fnv1a64;
use serde::Serialize;
use std::borrow::Cow;
use std::ffi::{OsStr, OsString};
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

/// Whether a file name is one a search grows a file under (`.partial`, `.partial-N`), which is refused as an output so that the file a command finishes is never taken for the log of a stopped search.
///
/// The threat is a name chosen by mistake, not a link changed while a command runs, so only the name given is looked at: its bytes, with ASCII capitals folded (a file system that ignores case, or a name that is no text, is no way round it) and the dots and spaces Windows drops from the end of a name folded away on every system, so that a script means the same on each. A file that is a prefix of another search's log cannot be told from the log of a stopped search by what it holds, which is why the name is what is refused.
fn reserved(name: Option<&OsStr>) -> bool {
    let Some(name) = name else { return false };
    let folded = name.to_ascii_lowercase();
    let bytes = folded.as_encoded_bytes();
    let end = bytes.iter().rposition(|byte| !matches!(byte, b'.' | b' ')).map_or(0, |at| at + 1);
    bytes.get(..end).and_then(number_in).is_some()
}

/// Checks the files a command is asked to write, each given with its flag.
///
/// A command that cannot keep what it makes is so refused before it does the work. It opens each file to be sure, and leaves every one as it was.
///
/// No output is given a name a search grows a file under (ending in `.partial` or `.partial-N`, in any capitals), whichever command writes it.
///
/// # Errors
///
/// [`CliError::Usage`] naming the flag of a file that is there already unless `force` is set, of one that cannot be written, of one named as a search grows a file, or the two flags that name one file.
pub fn check(files: &[(&str, Option<&PathBuf>)], force: bool) -> Result<()> {
    let mut seen: Vec<(&str, PathBuf)> = Vec::new();
    for (flag, path) in files {
        let Some(path) = path else { continue };
        let refused =
            |reason: String| CliError::usage(format!("{flag} {}: {reason}", path.display()));
        if reserved(path.file_name()) {
            return Err(refused(
                "a file grows under a name ending in .partial or .partial-N until it is finished, so no output has one"
                    .to_owned(),
            ));
        }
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

impl Renamed {
    /// The line a search says when its growing file takes another name. The start line named the file by the name it had then, so this line names it again, with what to do if the search is stopped.
    #[must_use]
    pub fn said(&self, rows: Rows) -> String {
        format!(
            "motes: {} holds every row of {} and takes its name; {}",
            self.from.display(),
            self.to.display(),
            stopped(rows, &self.to)
        )
    }
}

/// What a file that grows under another name holds, which decides what a search tells of a stop before it starts.
#[derive(Clone, Copy)]
pub enum Rows {
    /// The log of a search, which `--resume` carries on from.
    Log,
    /// A CSV of a search, which holds no log to resume from.
    Csv,
}

/// The line a search says on standard error before it starts about a file that grows under another name.
///
/// It says where the rows go and what to do if the search is stopped, and it is said first because a command a signal stops can say nothing at its end.
///
/// A log is carried on from the file it grows in, which is not always the one that got furthest: another stopped search may have left a file of an earlier number with more rows, and `--resume` on the name the log is to take names that one.
#[must_use]
pub fn rows_go_to(rows: Rows, at: &Path, target: &Path) -> String {
    format!(
        "motes: rows go to {}, which becomes {} when the search is done; {}",
        at.display(),
        target.display(),
        stopped(rows, at)
    )
}

/// What to do if a search is stopped, as every line that says so words it.
///
/// It says to carry on with `--resume` and not to add it, as the command may have the flag already and it cannot be given twice.
fn stopped(rows: Rows, at: &Path) -> String {
    match rows {
        Rows::Log => format!("if it is stopped, carry on with --resume {}", at.display()),
        Rows::Csv => "if it is stopped, only a log written with --out can be resumed".to_owned(),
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
        let target = destination(path).map_err(failed)?;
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
        self.take_name_with(
            behind,
            |from, to| std::fs::rename(from, to),
            &mut std::io::stderr().lock(),
        )
    }

    /// As [`Self::take_name`], with the rename given and the place a refusal is said.
    fn take_name_with(
        &mut self,
        behind: Behind,
        rename: impl FnOnce(&Path, &Path) -> std::io::Result<()>,
        said: &mut impl Write,
    ) -> Result<Option<Renamed>> {
        match promote(&self.at, &behind, rename) {
            Promotion::Taken => Ok(Some(Renamed {
                from: std::mem::replace(&mut self.at, behind.path.clone()),
                to: behind.path,
            })),
            Promotion::Left => Ok(None),
            // A file system that keeps a name from being replaced while it is held leaves this file growing where it is, as it would had no command held the name.
            Promotion::Refused(error) => {
                writeln!(
                    said,
                    "motes: {} could not take the name {}, so the rows stay in it: {error}",
                    self.at.display(),
                    behind.path.display()
                )?;
                Ok(None)
            }
        }
    }

    /// Puts the finished file in its place, saying so on standard error when it replaces one, and removes what stopped commands left beside it of which it holds every byte.
    ///
    /// # Errors
    ///
    /// [`CliError::Failure`] naming the file when it cannot take its place, when one was made there since the command began and it may not be replaced, or when standard error cannot be written. What cannot be cleared away beside a file that took its place is said on standard error and is no error.
    pub fn finish(self) -> Result<()> {
        self.finish_with(|at, target| std::fs::hard_link(at, target))
    }

    /// As [`Self::finish`], with the way the name is taken given.
    fn finish_with(self, link: impl FnOnce(&Path, &Path) -> std::io::Result<()>) -> Result<()> {
        // The file stays open, and so held, until it has its new name.
        let Self { file, at, place, .. } = self;
        let Place::Beside { target, replaces } = place else { return Ok(()) };
        if replaces {
            std::fs::metadata(&target)
                .and_then(|replaced| std::fs::set_permissions(&at, replaced.permissions()))
                .and_then(|()| std::fs::rename(&at, &target))
                .map_err(|error| naming(&at, &error))?;
        } else {
            // A hard link takes the name or fails in one step, where a rename would replace what another command put there between looking and renaming.
            link(&at, &target).map_err(|error| cannot_take(&at, &target, &error))?;
            // The name is taken and the file whole under it, so what stays is said and is no failure.
            if let Err(error) = std::fs::remove_file(&at) {
                writeln!(
                    std::io::stderr().lock(),
                    "motes: {} is written, but {} was not removed: {error}",
                    target.display(),
                    at.display()
                )?;
            }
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

/// What came of a growing file taking the name of the file a stopped command left.
enum Promotion {
    Taken,
    /// Another command took the name since, or it cannot be told apart from one in use.
    Left,
    /// The name is held and the file system does not rename over it.
    Refused(std::io::Error),
}

/// Renames the file at `at` to the name `behind` left, when it still holds every byte `behind` read. The claim is kept until the name is taken, so no other command takes it between.
fn promote(
    at: &Path,
    behind: &Behind,
    rename: impl FnOnce(&Path, &Path) -> std::io::Result<()>,
) -> Promotion {
    let Ok(Some(_claimed)) = claim(&behind.path) else { return Promotion::Left };
    if std::fs::read(&behind.path).ok().as_ref() != Some(&behind.held) {
        return Promotion::Left;
    }
    match rename(at, &behind.path) {
        Ok(()) => Promotion::Taken,
        Err(error) => Promotion::Refused(error),
    }
}

/// What is under a name a file grows under, when a command that has since stopped left it there. One that holds nothing can be a command that has only begun, so it counts for nothing, as does one that cannot be read.
fn left_under(path: PathBuf) -> Option<Behind> {
    let _claimed = claim(&path).ok().flatten()?;
    let held = std::fs::read(&path).ok().filter(|held| !held.is_empty())?;
    Some(Behind { path, held, matched: 0 })
}

/// The most links followed to the file a name leads to.
const MAX_LINKS: usize = 40;

/// The file a name leads to through its links, which is the name itself when it is no link, and a file that is not there yet when the last link leads nowhere.
fn destination(path: &Path) -> std::io::Result<PathBuf> {
    let mut at = path.to_path_buf();
    for _ in 0..MAX_LINKS {
        if !at.is_symlink() {
            return Ok(at);
        }
        let led = std::fs::read_link(&at)?;
        // A bare file name has an empty parent, and a link to an absolute path replaces the parent.
        at = at.parent().map_or_else(|| led.clone(), |parent| parent.join(&led));
    }
    Err(std::io::Error::other(format!("{} leads through too many links", path.display())))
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
    let Some(name) = target.file_name().and_then(OsStr::to_str).filter(|_| too_long) else {
        return whole;
    };
    let short = shortened(name, &suffix);
    target.with_file_name(short)
}

/// `name` with its end made way for a hash of the whole of it and then `suffix`, so that no other name shortens to this one, and what is added is ASCII, so the result is no longer than `name`, however the file system counts.
fn shortened(name: &str, suffix: &str) -> String {
    let hash = fnv1a64(name.as_bytes());
    let kept = name.chars().count().saturating_sub(suffix.len() + 1 + hash.len());
    name.chars().take(kept).chain(['-']).chain(hash.chars()).chain(suffix.chars()).collect()
}

/// Makes the file that grows beside another, under the first of its names that no earlier command's file still has, and holds it.
fn beside(target: &Path) -> std::io::Result<(File, PathBuf)> {
    #[cfg(unix)]
    return beside_holding(target, hold);
    // Windows holds the file by how it was opened.
    #[cfg(not(unix))]
    return beside_holding(target, |_| Ok(()));
}

/// As [`beside`], with how the file is held given. A file that cannot be held is removed, so that no file of this run is left when it fails.
fn beside_holding(
    target: &Path,
    hold: impl Fn(&File) -> std::io::Result<()>,
) -> std::io::Result<(File, PathBuf)> {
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
                if let Err(error) = hold(&file) {
                    return Err(match std::fs::remove_file(&path) {
                        Ok(()) => error,
                        Err(left) => std::io::Error::new(
                            error.kind(),
                            format!("{error}; {} was not removed: {left}", path.display()),
                        ),
                    });
                }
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

/// Why the finished file at `at` cannot take the name `target`: another command made a file of it since this one began, or the file system does not link files, which taking a name that nothing has, whatever another command does meanwhile, needs.
fn cannot_take(at: &Path, target: &Path, error: &std::io::Error) -> CliError {
    if error.kind() == ErrorKind::AlreadyExists {
        return CliError::failure(format!(
            "{}; {} holds what this command wrote",
            exists(target),
            at.display()
        ));
    }
    CliError::failure(format!(
        "{}: {error}; a file system that does not link files (exFAT, for one) cannot give the name to a file that is done, so the rows stay in {}: rename it by hand, or write to a directory on another file system",
        target.display(),
        at.display()
    ))
}

/// Puts the finished files in their places, each whether or not another could be, and fails with every failure said.
///
/// # Errors
///
/// As [`Growing::finish`], of each file that failed, in order.
pub fn finish_all(files: impl IntoIterator<Item = Growing>) -> Result<()> {
    finish_all_with(files, |at, target| std::fs::hard_link(at, target))
}

/// As [`finish_all`], with the way each name is taken given.
fn finish_all_with(
    files: impl IntoIterator<Item = Growing>,
    link: impl Fn(&Path, &Path) -> std::io::Result<()>,
) -> Result<()> {
    let mut failures =
        files.into_iter().map(|file| file.finish_with(&link)).filter_map(std::result::Result::err);
    let Some(first) = failures.next() else { return Ok(()) };
    Err(failures.fold(first, |failed, next| failed.followed_by(&format!("; {next}"))))
}

/// Opens the two files of a search, and leaves neither when one cannot be opened.
///
/// # Errors
///
/// As [`Growing::create`], of the first that cannot be opened, with what could not be removed of the other.
pub fn create_both(
    first: Option<&Path>,
    second: Option<&Path>,
    force: bool,
) -> Result<[Option<Growing>; 2]> {
    let first = first.map(|path| Growing::create(path, force)).transpose()?;
    match second.map(|path| Growing::create(path, force)).transpose() {
        Ok(second) => Ok([first, second]),
        Err(error) => Err(match first.map(Growing::stop).transpose() {
            Ok(_) => error,
            Err(left) => error.followed_by(&format!("; {left}")),
        }),
    }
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
    let looked = std::fs::read(target).and_then(|whole| Ok((whole, left_beside(target)?)));
    let (whole, left) = match looked {
        Ok(looked) => looked,
        Err(error) => return Ok(unlooked(error)?),
    };
    for (_, path) in left {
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

/// The files stopped commands left beside `target`, each with its number: those under a name `target` grows under.
fn left_beside(target: &Path) -> std::io::Result<Vec<(u32, PathBuf)>> {
    let Some(parent) = target.parent() else { return Ok(Vec::new()) };
    let mut found = Vec::new();
    // A bare file name has an empty parent, which is the working directory.
    for entry in std::fs::read_dir(Path::new(".").join(parent))? {
        let left = entry?.file_name();
        let Some(number) = partial_number(&left) else { continue };
        let path = target.with_file_name(&left);
        // Only a file is one a command left: opening a pipe or a device to look at it can wait for ever.
        let is_file = std::fs::symlink_metadata(&path).is_ok_and(|held| held.is_file());
        if path != target && partial(target, number) == path && is_file {
            found.push((number, path));
        }
    }
    Ok(found)
}

/// The file beside `target` that a stopped command got furthest in, or nothing when there is none: the one that holds the most, the earlier of any that hold as much.
#[must_use]
pub fn furthest_left(target: &Path) -> Option<PathBuf> {
    // A directory that cannot be read has nothing to point to, and whatever made the caller look is what it reports.
    let Ok(left) = left_beside(target) else { return None };
    left.into_iter()
        .filter_map(|(number, path)| {
            // One a command is still writing is not left.
            let file = claim(&path).ok().flatten()?;
            Some((file.metadata().ok()?.len(), std::cmp::Reverse(number), path))
        })
        .max()
        .map(|(_, _, path)| path)
}

/// The number of a name a file grows under, or nothing for any other name. The name is taken as bytes with ASCII capitals folded, as a file system that ignores case takes it.
fn partial_number(name: &OsStr) -> Option<u32> {
    number_in(name.to_ascii_lowercase().as_encoded_bytes())
}

/// As [`partial_number`], for the bytes of a name whose capitals are folded.
fn number_in(bytes: &[u8]) -> Option<u32> {
    const MARK: &[u8] = b".partial";
    let at = bytes.windows(MARK.len()).rposition(|window| window == MARK)?;
    let rest = bytes.get(at + MARK.len()..)?;
    if rest.is_empty() {
        return Some(1);
    }
    let digits = rest.strip_prefix(b"-").filter(|digits| digits.iter().all(u8::is_ascii_digit))?;
    std::str::from_utf8(digits).ok()?.parse().ok().filter(|number| *number > 1)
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
    use super::{
        Behind, ErrorKind, Growing, Promotion, beside_holding, cannot_take, claim, create_both,
        finish_all, finish_all_with, furthest_left, partial_number, promote, reserved, shortened,
    };
    use std::cell::Cell;
    use std::ffi::OsStr;
    use std::io::Write;
    use std::path::{Path, PathBuf};

    type TestResult = Result<(), Box<dyn std::error::Error>>;

    fn scratch(name: &str) -> std::io::Result<PathBuf> {
        let directory =
            std::env::temp_dir().join(format!("motes-output-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&directory)?;
        Ok(directory)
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

    #[test]
    fn a_name_is_taken_while_it_is_held() -> TestResult {
        let directory = scratch("promote")?;
        let (at, left) = (directory.join("log.partial-2"), directory.join("log.partial"));
        std::fs::write(&at, "rows and more")?;
        std::fs::write(&left, "rows")?;
        let behind = || Behind { path: left.clone(), held: b"rows".to_vec(), matched: 4 };
        // The name is held while it is renamed over, so no other command takes it between.
        let held = Cell::new(false);
        let taken = promote(&at, &behind(), |from, to| {
            held.set(claim(to)?.is_none());
            std::fs::rename(from, to)
        });
        assert!(matches!(taken, Promotion::Taken));
        assert!(held.get(), "the name was not held while it was taken");
        assert_eq!(std::fs::read_to_string(&left)?, "rows and more");
        // A name another command wrote other rows to since is not taken.
        std::fs::write(&at, "rows and more")?;
        std::fs::write(&left, "others")?;
        assert!(matches!(
            promote(&at, &behind(), |from, to| std::fs::rename(from, to)),
            Promotion::Left
        ));
        assert_eq!(std::fs::read_to_string(&left)?, "others");
        Ok(())
    }

    #[test]
    fn a_name_that_cannot_be_renamed_over_is_said_and_the_search_goes_on() -> TestResult {
        let directory = scratch("refused")?;
        let target = directory.join("log");
        let left = directory.join("other.partial");
        std::fs::write(&left, "rows")?;
        let mut growing = Growing::create(&target, false)?;
        growing.file.write_all(b"rows and more")?;
        let at = growing.at.clone();
        let behind = Behind { path: left.clone(), held: b"rows".to_vec(), matched: 4 };
        let mut said = Vec::new();
        let refused = |_: &Path, _: &Path| Err(ErrorKind::PermissionDenied.into());
        // The search is not ended, it stays where it is, and the refusal is said with both names.
        assert!(growing.take_name_with(behind, refused, &mut said)?.is_none());
        assert_eq!(growing.at, at);
        assert_eq!(std::fs::read_to_string(&left)?, "rows");
        let said = String::from_utf8(said)?;
        assert!(said.contains(&at.display().to_string()), "{said}");
        assert!(said.contains(&left.display().to_string()), "{said}");
        assert!(said.contains("denied"), "{said}");
        Ok(())
    }

    #[test]
    fn a_name_a_file_cannot_take_says_why_and_how_to_go_on() {
        let (at, target) = (Path::new("log.partial"), Path::new("log"));
        let taken = cannot_take(at, target, &ErrorKind::AlreadyExists.into()).to_string();
        assert!(taken.contains("only --force replaces it"), "{taken}");
        let unlinked = cannot_take(at, target, &ErrorKind::Unsupported.into()).to_string();
        assert!(unlinked.contains("does not link files"), "{unlinked}");
        assert!(
            unlinked.contains("rename it by hand") && !unlinked.contains("--resume"),
            "{unlinked}"
        );
    }

    #[test]
    fn the_names_a_file_grows_under_are_told_as_bytes_without_regard_to_case() {
        for name in [
            "a.partial",
            "a.partial-2",
            "a.partial-17",
            "A.PARTIAL",
            "a.Partial-3",
            "a.partial.partial",
        ] {
            assert!(partial_number(OsStr::new(name)).is_some(), "{name}");
        }
        for name in [
            "a",
            "a.partial-1",
            "a.partial-x",
            "a.partial-+5",
            "a.partials",
            "partial",
            "a.partial-2x",
        ] {
            assert!(partial_number(OsStr::new(name)).is_none(), "{name}");
        }
        #[cfg(unix)]
        {
            use std::os::unix::ffi::OsStrExt;
            assert_eq!(partial_number(OsStr::from_bytes(b"a\xff.partial")), Some(1));
            assert_eq!(partial_number(OsStr::from_bytes(b"a\xff.PARTIAL-9")), Some(9));
        }
    }

    #[test]
    fn a_log_a_command_is_writing_or_that_is_no_file_is_not_the_one_to_go_on_from() -> TestResult {
        let directory = scratch("furthest")?;
        let target = directory.join("log");
        let (first, second, third) = (
            directory.join("log.partial"),
            directory.join("log.partial-2"),
            directory.join("log.partial-3"),
        );
        std::fs::write(&first, "rows")?;
        std::fs::write(&second, "rows and more")?;
        std::fs::create_dir(&third)?;
        assert_eq!(furthest_left(&target), Some(second.clone()));
        // A command writing the furthest is not stopped, so the one before it is the furthest left.
        let writing = claim(&second)?.ok_or("a file nobody holds was in use")?;
        assert_eq!(furthest_left(&target), Some(first));
        drop(writing);
        assert_eq!(furthest_left(&target), Some(second));
        Ok(())
    }

    #[test]
    fn a_name_a_file_grows_under_is_told_by_its_bytes_whatever_the_capitals_and_the_ending() {
        for name in [
            "log.partial",
            "LOG.PARTIAL",
            "log.partial-2",
            "a.Partial-17",
            "log.partial.",
            "log.partial ",
            "LOG.PARTIAL. .",
            "log.partial-2.",
        ] {
            assert!(reserved(Some(OsStr::new(name))), "{name}");
        }
        for name in ["log", "log.partial-1", "log.partialx", "log.partial-2x", "..."] {
            assert!(!reserved(Some(OsStr::new(name))), "{name}");
        }
        assert!(!reserved(None));
    }

    #[test]
    fn a_shortened_name_names_the_whole_of_what_it_shortens() {
        let (long, other) = ("n".repeat(250), format!("{}x", "n".repeat(249)));
        for suffix in [".partial", ".partial-2"] {
            let (short, beside) = (shortened(&long, suffix), shortened(&other, suffix));
            assert!(short.ends_with(suffix) && short.len() <= long.len(), "{short}");
            // Two names that differ only at the end, where the cut falls, do not shorten to one.
            assert_ne!(short, beside);
        }
        assert_ne!(shortened(&long, ".partial"), shortened(&long, ".partial-2"));
    }

    #[test]
    fn a_file_that_cannot_take_its_name_does_not_keep_another_from_taking_its() -> TestResult {
        let directory = scratch("independent")?;
        let (csv, log) = (directory.join("log.csv"), directory.join("log.jsonl"));
        let files = create_both(Some(&csv), Some(&log), false)?;
        // Another command made the csv since, so it cannot take the name, and the log can.
        std::fs::write(&csv, "theirs")?;
        let failed =
            finish_all(files.into_iter().flatten()).err().ok_or("a taken name was replaced")?;
        assert!(failed.to_string().contains("log.csv.partial"), "{failed}");
        assert!(!failed.to_string().contains("--resume"), "{failed}");
        assert_eq!(std::fs::read_to_string(&csv)?, "theirs");
        assert!(log.is_file() && !directory.join("log.jsonl.partial").exists());
        assert!(directory.join("log.csv.partial").is_file());
        Ok(())
    }

    #[test]
    fn a_second_file_that_cannot_be_opened_leaves_no_file_of_the_first() -> TestResult {
        let directory = scratch("both")?;
        let (log, csv) = (directory.join("log.jsonl"), directory.join("missing").join("log.csv"));
        assert!(create_both(Some(&log), Some(&csv), false).is_err());
        assert_eq!(std::fs::read_dir(&directory)?.count(), 0);
        Ok(())
    }

    #[test]
    fn a_file_that_cannot_be_held_is_not_left_behind() -> TestResult {
        let directory = scratch("unheld")?;
        let target = directory.join("log");
        let refused = beside_holding(&target, |_| Err(ErrorKind::PermissionDenied.into()))
            .err()
            .ok_or("a file that could not be held was kept")?;
        assert_eq!(refused.kind(), ErrorKind::PermissionDenied);
        assert_eq!(std::fs::read_dir(&directory)?.count(), 0);
        // A file that can be held is the first name, then the next.
        let (_held, first) = beside_holding(&target, |_| Ok(()))?;
        let (_next, second) = beside_holding(&target, |_| Ok(()))?;
        assert_eq!(
            (first, second),
            (directory.join("log.partial"), directory.join("log.partial-2"))
        );
        Ok(())
    }

    #[test]
    fn a_file_system_that_does_not_link_leaves_every_file_where_it_is_and_says_so_of_each()
    -> TestResult {
        let directory = scratch("unlinked")?;
        let (log, csv) = (directory.join("log.jsonl"), directory.join("log.csv"));
        let files = create_both(Some(&log), Some(&csv), false)?;
        let said =
            finish_all_with(files.into_iter().flatten(), |_, _| Err(ErrorKind::Unsupported.into()))
                .err()
                .ok_or("a name was taken without a link")?
                .to_string();
        for partial in ["log.jsonl.partial", "log.csv.partial"] {
            assert!(said.contains(partial), "{partial}: {said}");
            assert!(directory.join(partial).is_file(), "{partial}");
        }
        assert_eq!(said.matches("does not link files").count(), 2, "{said}");
        assert!(!log.exists() && !csv.exists());
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn a_name_is_followed_through_its_links_to_where_the_file_goes() -> TestResult {
        use super::destination;
        use std::os::unix::fs::symlink;
        let directory = scratch("destination")?;
        let (alias, hop, leaf) =
            (directory.join("alias"), directory.join("hop"), directory.join("leaf.jsonl"));
        symlink("hop", &alias)?;
        symlink("leaf.jsonl", &hop)?;
        // The last link leads to a file that is not there yet.
        assert_eq!(destination(&alias)?, leaf);
        assert_eq!(destination(&directory.join("plain"))?, directory.join("plain"));
        // Links that go round are refused, not followed for ever.
        let (a, b) = (directory.join("a"), directory.join("b"));
        symlink("b", &a)?;
        symlink("a", &b)?;
        assert!(destination(&a).is_err());
        Ok(())
    }
}
