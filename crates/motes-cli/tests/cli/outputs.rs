//! The files a command writes: one it could not write is refused before any work, and a search keeps every run as it finishes, so one that stops loses none of them and carries on from its log.

use crate::common::{Failure, Run, TestResult, motes_in, motes_ok_in, rows_go_to, scratch};
use motes_cli::stream::Progress;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::time::Duration;

/// A search of runs so short that a test can afford many of them.
const SEARCH: &str = "search life --searcher random --objective density:max --param-range density=0.1:0.6 --param size=8 --ticks 1";
/// More runs than a search finishes before the test that watches it stops it, and few enough that one nobody stops ends.
const MANY: &str = "50000";
/// How long to wait before looking at a log again.
const LOOK_AGAIN: Duration = Duration::from_millis(5);

fn words<'a>(flags: &'a str, more: &[&'a str]) -> Vec<&'a str> {
    flags.split(' ').chain(more.iter().copied()).collect()
}

fn in_directory(directory: &Path, flags: &str) -> TestResult<Run> {
    motes_in(directory, &words(flags, &[]))
}

fn read(directory: &Path, name: &str) -> TestResult<String> {
    Ok(std::fs::read_to_string(directory.join(name))?)
}

/// The names of a directory's files, in order.
fn listed(directory: &Path) -> TestResult<Vec<String>> {
    let mut names = std::fs::read_dir(directory)?
        .map(|entry| Ok(entry?.file_name().to_string_lossy().into_owned()))
        .collect::<Result<Vec<_>, Failure>>()?;
    names.sort();
    Ok(names)
}

/// The commands that write a file, without the flag that names it and with it.
const WRITERS: [(&str, &str); 6] = [
    ("run life --param size=8 --ticks 2", "--snapshot"),
    (SEARCH, "--out"),
    (SEARCH, "--csv"),
    ("search merge absent.jsonl", "--out"),
    (
        "analyse life --method morris --objective density --param-range density=0.1:0.6 --param size=8 --samples 2 --ticks 1",
        "--out",
    ),
    ("analyse merge absent.jsonl", "--out"),
];

#[test]
fn a_file_that_cannot_be_written_is_refused_before_any_work() -> TestResult {
    let directory = scratch("unwritable")?;
    std::fs::create_dir(directory.join("folder"))?;
    std::fs::write(directory.join("file"), "kept")?;
    let before = listed(&directory)?;
    // No file system takes a name this long, whoever asks; each system has its own words for it.
    let long = "x".repeat(1000);
    for (command, flag) in WRITERS {
        for (path, reason) in [
            ("folder", "it is a directory, not a file"),
            ("absent/log", "the directory absent does not exist"),
            ("file/log", "file is not a directory"),
            (long.as_str(), ""),
        ] {
            for force in [&[][..], &["--force"][..]] {
                let mut arguments = words(command, &[flag, path]);
                arguments.extend(force);
                if command == SEARCH {
                    arguments.extend(["--budget", "2"]);
                }
                let refused = motes_in(&directory, &arguments)?;
                let named = format!("motes: {flag} {path}: {reason}");
                assert_eq!(
                    (refused.status, refused.stdout.as_str()),
                    (Some(2), ""),
                    "{arguments:?}: {}",
                    refused.stderr
                );
                assert!(refused.stderr.starts_with(&named), "{arguments:?}: {}", refused.stderr);
                assert_eq!(refused.stderr.lines().count(), 1, "{arguments:?}: {}", refused.stderr);
            }
        }
        assert_eq!(listed(&directory)?, before, "{command}");
    }
    assert_eq!(read(&directory, "file")?, "kept");
    Ok(())
}

/// Starts a search of many runs in a directory.
fn start(directory: &Path, more: &[&str]) -> TestResult<Child> {
    Ok(Command::new(env!("CARGO_BIN_EXE_motes"))
        .args(words(SEARCH, &["--budget", MANY, "--jobs", "2"]))
        .args(more)
        .current_dir(directory)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?)
}

/// Stops a search once its log holds a few runs, and returns the runs the log then holds.
fn stop_part_way(mut search: Child, log: &Path) -> TestResult<usize> {
    let lines = || {
        // The file is made by the search, so it can be absent at first.
        std::fs::read_to_string(log).map_or(0, |text| text.matches('\n').count())
    };
    while lines() < 3 {
        if let Some(status) = search.try_wait()? {
            return Err(format!("the search ended with {status} and {} rows", lines()).into());
        }
        std::thread::sleep(LOOK_AGAIN);
    }
    search.kill()?;
    search.wait()?;
    Ok(lines())
}

#[test]
fn a_search_that_is_stopped_keeps_the_runs_it_finished_and_carries_on_from_them() -> TestResult {
    let directory = scratch("stopped")?;
    let search = start(&directory, &["--out", "log.jsonl", "--csv", "log.csv"])?;
    let kept = stop_part_way(search, &directory.join("log.jsonl.partial"))?;
    assert!(kept < MANY.parse::<usize>()?, "the search was stopped after its last run");
    // Neither file takes its name before it is whole.
    assert_eq!(listed(&directory)?, ["log.csv.partial", "log.jsonl.partial"]);
    assert!(read(&directory, "log.csv.partial")?.starts_with("index,candidate,replicate,seed,"));
    let longer = (kept + 5).to_string();
    let budget = ["--budget", longer.as_str()];
    let whole = motes_ok_in(&directory, &words(SEARCH, &budget))?;
    let left = read(&directory, "log.jsonl.partial")?;
    assert!(whole.starts_with(&left), "the log is not the search's own");
    let resumed = [&budget[..], &["--resume", "log.jsonl.partial"]].concat();
    assert_eq!(motes_ok_in(&directory, &words(SEARCH, &resumed))?, whole);
    // The name is still free, and the finished log takes the place of what the stopped search left of it.
    let finished = [&resumed[..], &["--out", "log.jsonl"]].concat();
    motes_ok_in(&directory, &words(SEARCH, &finished))?;
    assert_eq!(read(&directory, "log.jsonl")?, whole);
    assert_eq!(listed(&directory)?, ["log.csv.partial", "log.jsonl"]);
    // The same file can be read and then replaced, which is how a search goes on in place.
    let in_place =
        [&budget[..], &["--resume", "log.jsonl", "--out", "log.jsonl", "--force"]].concat();
    motes_ok_in(&directory, &words(SEARCH, &in_place))?;
    assert_eq!(read(&directory, "log.jsonl")?, whole);
    Ok(())
}

#[test]
fn a_search_that_is_stopped_leaves_the_file_it_was_to_replace_whole() -> TestResult {
    let directory = scratch("stopped-force")?;
    std::fs::write(directory.join("log.jsonl"), "from another day")?;
    let search = start(&directory, &["--out", "log.jsonl", "--force"])?;
    let kept = stop_part_way(search, &directory.join("log.jsonl.partial"))?;
    assert_eq!(read(&directory, "log.jsonl")?, "from another day");
    let budget = kept.to_string();
    let flags = ["--budget", budget.as_str()];
    let whole = motes_ok_in(&directory, &words(SEARCH, &flags))?;
    let resumed = [&flags[..], &["--resume", "log.jsonl.partial"]].concat();
    assert_eq!(motes_ok_in(&directory, &words(SEARCH, &resumed))?, whole);
    // What holds other rows than the finished log is kept, and what the finished log holds every row of goes.
    std::fs::write(directory.join("log.jsonl.partial-2"), "another search's rows")?;
    let again = [&flags[..], &["--out", "log.jsonl", "--force"]].concat();
    motes_ok_in(&directory, &words(SEARCH, &again))?;
    assert_eq!(read(&directory, "log.jsonl")?, whole);
    assert_eq!(listed(&directory)?, ["log.jsonl", "log.jsonl.partial-2"]);
    Ok(())
}

/// Runs a search to its end in a directory and returns what it said on standard error.
fn finished(directory: &Path, more: &[&str]) -> TestResult<String> {
    let run = motes_in(directory, &words(SEARCH, more))?;
    assert_eq!(run.status, Some(0), "{more:?}: {}", run.stderr);
    Ok(run.stderr)
}

#[test]
fn a_finished_search_leaves_the_log_a_running_search_is_writing() -> TestResult {
    let directory = scratch("running")?;
    let mut running = start(&directory, &["--out", "log.jsonl"])?;
    let partial = directory.join("log.jsonl.partial");
    while std::fs::read_to_string(&partial).map_or(0, |text| text.matches('\n').count()) < 3 {
        std::thread::sleep(LOOK_AGAIN);
    }
    // Its rows are the first of the running search's, which is when they were taken for a stopped one's.
    let said = finished(&directory, &["--budget", "2", "--out", "log.jsonl"])?;
    assert!(said.contains("rows go to log.jsonl.partial-2, which becomes log.jsonl"), "{said}");
    assert!(!said.contains("removed"), "{said}");
    assert!(running.try_wait()?.is_none(), "the running search ended");
    assert_eq!(listed(&directory)?, ["log.jsonl", "log.jsonl.partial"]);
    // The rows it has made since are in the file of that name, not in one that is gone.
    let before = read(&directory, "log.jsonl.partial")?.len();
    while read(&directory, "log.jsonl.partial")?.len() == before {
        std::thread::sleep(LOOK_AGAIN);
    }
    running.kill()?;
    running.wait()?;
    Ok(())
}

#[test]
fn the_first_partial_file_is_the_one_that_got_furthest() -> TestResult {
    let directory = scratch("twice")?;
    let search = start(&directory, &["--out", "log.jsonl"])?;
    let first = stop_part_way(search, &directory.join("log.jsonl.partial"))?;
    let rows = || {
        std::fs::read_to_string(directory.join("log.jsonl.partial"))
            .map_or(0, |text| text.matches('\n').count())
    };
    let mut resumed = start(&directory, &["--resume", "log.jsonl.partial", "--out", "log.jsonl"])?;
    while rows() <= first + 3 {
        assert!(resumed.try_wait()?.is_none(), "the resumed search ended");
        std::thread::sleep(LOOK_AGAIN);
    }
    resumed.kill()?;
    resumed.wait()?;
    assert_eq!(listed(&directory)?, ["log.jsonl.partial"]);
    // One stopped before it got as far leaves the further one its name.
    let further = read(&directory, "log.jsonl.partial")?;
    let spoilt = format!("{}\n", further.lines().next().ok_or("no rows")?);
    std::fs::write(directory.join("one.jsonl"), &spoilt)?;
    let failed = in_directory(
        &directory,
        &format!("{SEARCH} --budget 1 --resume one.jsonl --out log.jsonl --csv log.csv"),
    )?;
    assert_eq!(failed.status, Some(0), "{}", failed.stderr);
    assert_eq!(read(&directory, "log.jsonl.partial")?, further);
    Ok(())
}

#[test]
fn a_resume_from_the_name_a_stopped_search_never_took_names_the_file_it_left() -> TestResult {
    let directory = scratch("habit")?;
    let search = start(&directory, &["--out", "log.jsonl"])?;
    stop_part_way(search, &directory.join("log.jsonl.partial"))?;
    let run = in_directory(
        &directory,
        &format!("{SEARCH} --budget 4 --resume log.jsonl --out log.jsonl --force"),
    )?;
    assert_eq!(run.status, Some(1), "{}", run.stderr);
    assert!(run.stderr.contains("--resume log.jsonl.partial"), "{}", run.stderr);
    Ok(())
}

#[test]
fn the_help_says_where_the_rows_of_a_stopped_search_are() -> TestResult {
    let help = motes_ok_in(Path::new(env!("CARGO_TARGET_TMPDIR")), &["search", "--help"])?;
    assert!(help.matches("FILE.partial").count() >= 3, "{help}");
    Ok(())
}

/// A name this many bytes long is one every common file system takes, with no room for a suffix.
#[cfg(unix)]
const LONG_NAME: usize = 250;

#[cfg(unix)]
#[test]
fn a_name_with_no_room_for_a_suffix_is_written_stopped_and_resumed() -> TestResult {
    let directory = scratch("long")?;
    let name = "n".repeat(LONG_NAME);
    finished(&directory, &["--budget", "2", "--out", &name])?;
    assert_eq!(listed(&directory)?, [name.as_str()]);
    std::fs::remove_file(directory.join(&name))?;
    let left = format!("{}.partial", "n".repeat(LONG_NAME - ".partial".len()));
    let search = start(&directory, &["--out", &name])?;
    let kept = stop_part_way(search, &directory.join(&left))?;
    let budget = (kept + 5).to_string();
    finished(&directory, &["--budget", &budget, "--resume", &left, "--out", &name])?;
    assert_eq!(listed(&directory)?, [name.as_str()]);
    Ok(())
}

#[cfg(unix)]
#[test]
fn what_cannot_be_cleared_away_beside_a_finished_log_is_said_and_no_failure() -> TestResult {
    use std::os::unix::fs::PermissionsExt;
    let mode = |path: &Path, mode: u32| {
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode))
    };
    let directory = scratch("uncleared")?;
    // A partial file nobody may read.
    std::fs::write(directory.join("log.jsonl.partial"), "rows")?;
    mode(&directory.join("log.jsonl.partial"), 0o000)?;
    let said = finished(&directory, &["--budget", "2", "--out", "log.jsonl"])?;
    assert!(said.contains("motes: kept log.jsonl.partial: "), "{said}");
    mode(&directory.join("log.jsonl.partial"), 0o600)?;
    // A directory that takes files and does not list them.
    let unlisted = directory.join("unlisted");
    std::fs::create_dir(&unlisted)?;
    mode(&unlisted, 0o300)?;
    let said = finished(&directory, &["--budget", "2", "--out", "unlisted/log.jsonl"]);
    mode(&unlisted, 0o700)?;
    let said = said?;
    assert!(said.contains("was not looked for"), "{said}");
    assert_eq!(listed(&unlisted)?, ["log.jsonl"]);
    Ok(())
}

/// Changes the seed a row of a log records, so a search that resumes from the log stops there.
fn spoilt(log: &str, spoil: usize) -> TestResult<String> {
    let mut text = String::new();
    for (number, line) in log.lines().enumerate() {
        let mut row: serde_json::Value = serde_json::from_str(line)?;
        if number == spoil {
            *row.pointer_mut("/seed").ok_or("a row has no seed")? = 0.into();
            text.push_str(&row.to_string());
        } else {
            text.push_str(line);
        }
        text.push('\n');
    }
    Ok(text)
}

#[test]
fn a_search_that_fails_says_where_its_finished_runs_are() -> TestResult {
    let directory = scratch("failed")?;
    let whole = motes_ok_in(&directory, &words(SEARCH, &["--budget", "6"]))?;
    std::fs::write(directory.join("spoilt.jsonl"), spoilt(&whole, 4)?)?;
    std::fs::write(directory.join("old.jsonl"), "from another day")?;
    let first_four: String = whole.split_inclusive('\n').take(4).collect();
    for (out, force, held) in
        [("new.jsonl", "", "new.jsonl.partial"), ("old.jsonl", " --force", "old.jsonl.partial")]
    {
        let failed = in_directory(
            &directory,
            &format!("{SEARCH} --budget 6 --resume spoilt.jsonl --out {out}{force}"),
        )?;
        assert_eq!(failed.status, Some(1), "{}", failed.stderr);
        let told = format!(
            "; {held} holds the 4 runs that finished, and --resume {held} carries on from them\n"
        );
        assert!(failed.stderr.starts_with(&rows_go_to(out)), "{}", failed.stderr);
        assert!(failed.stderr.ends_with(&told), "{}", failed.stderr);
        assert_eq!(failed.stderr.lines().count(), 2, "{}", failed.stderr);
        assert_eq!(read(&directory, held)?, first_four);
    }
    assert_eq!(read(&directory, "old.jsonl")?, "from another day");
    // A search that fails before its first run leaves nothing behind.
    std::fs::write(directory.join("spoilt.jsonl"), spoilt(&whole, 0)?)?;
    let before = listed(&directory)?;
    let failed = in_directory(
        &directory,
        &format!("{SEARCH} --budget 6 --resume spoilt.jsonl --out none.jsonl --csv none.csv"),
    )?;
    assert_eq!(failed.status, Some(1), "{}", failed.stderr);
    let error = failed.stderr.strip_prefix(&rows_go_to("none.jsonl"));
    assert!(error.is_some_and(|error| !error.contains("none.")), "{}", failed.stderr);
    assert_eq!(listed(&directory)?, before);
    Ok(())
}

#[test]
fn a_search_resumes_from_a_log_whose_last_line_was_cut_short() -> TestResult {
    let directory = scratch("torn")?;
    let whole = motes_ok_in(&directory, &words(SEARCH, &["--budget", "4"]))?;
    let mut lines: Vec<&str> = whole.lines().collect();
    let last = lines.pop().ok_or("no rows")?;
    let (half, _) = last.split_at(last.len() / 2);
    let earlier = lines.join("\n");
    std::fs::write(directory.join("torn.jsonl"), format!("{earlier}\n{half}"))?;
    let resumed = in_directory(&directory, &format!("{SEARCH} --budget 4 --resume torn.jsonl"))?;
    assert_eq!((resumed.status, resumed.stdout), (Some(0), whole.clone()), "{}", resumed.stderr);
    assert_eq!(
        resumed.stderr,
        "motes: torn.jsonl: the last line is cut short, so its run is done again\n"
    );
    // A line cut short anywhere else, or one with an end, is no log a search left.
    for spoilt in [format!("{half}\n{earlier}\n"), format!("{earlier}\n{half}\n")] {
        std::fs::write(directory.join("torn.jsonl"), spoilt)?;
        let refused =
            in_directory(&directory, &format!("{SEARCH} --budget 4 --resume torn.jsonl"))?;
        assert_eq!((refused.status, refused.stdout.as_str()), (Some(1), ""), "{}", refused.stderr);
    }
    // A merge has nothing to do a missing run again with.
    std::fs::write(directory.join("torn.jsonl"), format!("{earlier}\n{half}"))?;
    assert_eq!(in_directory(&directory, "search merge torn.jsonl")?.status, Some(1));
    Ok(())
}

#[test]
fn a_count_of_runs_is_drawn_once_a_moment_and_wiped() -> TestResult {
    let mut line = Vec::new();
    let mut progress = Progress::new(Some(&mut line), 12);
    // The second run finishes in the moment the first is drawn for.
    progress.step()?;
    progress.step()?;
    progress.clear()?;
    progress.clear()?;
    let drawn = "1 of up to 12 runs";
    assert_eq!(String::from_utf8(line)?, format!("\r{drawn}\r{}\r", " ".repeat(drawn.len())));
    Ok(())
}
