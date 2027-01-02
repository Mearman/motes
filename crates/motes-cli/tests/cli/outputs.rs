//! The files a command writes: one it could not write is refused before any work, and a search keeps every run as it finishes, so one that stops loses none of them and carries on from its log.

use crate::common::{
    Failure, Run, TestResult, csv_rows_go_to, motes_in, motes_ok_in, rows_go_to, scratch,
};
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
    assert!(
        said.contains(
            "rows go to log.jsonl.partial-2, which becomes log.jsonl when the search is done; if it is stopped, carry on with --resume log.jsonl.partial-2"
        ),
        "{said}"
    );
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
const LONG_NAME: usize = 250;

#[cfg(unix)]
#[test]
fn a_name_with_no_room_for_a_suffix_is_written_stopped_and_resumed() -> TestResult {
    let directory = scratch("long")?;
    let name = "n".repeat(LONG_NAME);
    finished(&directory, &["--budget", "2", "--out", &name])?;
    assert_eq!(listed(&directory)?, [name.as_str()]);
    std::fs::remove_file(directory.join(&name))?;
    // The name the rows are under, which has no room for the whole of the target's.
    let left = motes_cli::output::partial(&directory.join(&name), 1);
    let left = left.file_name().and_then(std::ffi::OsStr::to_str).ok_or("no name")?.to_owned();
    assert!(left.ends_with(".partial") && left.len() <= LONG_NAME, "{left}");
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
    let starting = rows_go_to("none.jsonl") + &csv_rows_go_to("none.csv");
    let error = failed.stderr.strip_prefix(&starting);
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

/// The names a longer target's file grows under, which a longer search would take over when another search finished its output there.
fn grown_names(directory: &Path) -> TestResult<Vec<String>> {
    let prefix = "n".repeat(LONG_NAME - ".partial".len());
    let (first, second) =
        (directory.join(format!("{prefix}aaaaaaaa")), directory.join(format!("{prefix}zzzzzzzz")));
    let grown = |target: &Path, number| -> TestResult<String> {
        let path = motes_cli::output::partial(target, number);
        Ok(path.file_name().and_then(std::ffi::OsStr::to_str).ok_or("no name")?.to_owned())
    };
    // A shortened name carries a hash of the whole name, so two targets that share their start do not share a file.
    assert_ne!(grown(&first, 1)?, grown(&second, 1)?);
    Ok(vec![grown(&second, 1)?, grown(&second, 2)?])
}

#[test]
fn an_output_cannot_be_named_as_a_file_a_search_grows_under() -> TestResult {
    let directory = scratch("reserved")?;
    // However the name is written: with other capitals, which a file system that ignores case reads as the same, and at any number.
    let names: Vec<String> = [
        "log.jsonl.partial",
        "log.jsonl.partial-2",
        "log.PARTIAL",
        "log.jsonl.Partial-9",
        "log.jsonl.partial.",
        "log.jsonl.partial ",
        "log.jsonl.partial-2. .",
    ]
    .into_iter()
    .map(str::to_owned)
    .chain(if cfg!(unix) { grown_names(&directory)? } else { Vec::new() })
    .collect();
    for name in &names {
        for flag in ["--out", "--csv"] {
            let run = motes_in(&directory, &words(SEARCH, &["--budget", "2", flag, name]))?;
            assert_eq!(
                (run.status, run.stdout.as_str()),
                (Some(2), ""),
                "{flag} {name}: {}",
                run.stderr
            );
            assert!(run.stderr.contains("grows"), "{flag} {name}: {}", run.stderr);
        }
        // Every command that writes a file is held to it, a merge and a snapshot included.
        let merge = motes_in(&directory, &["search", "merge", "nothing.jsonl", "--out", name])?;
        assert_eq!(
            (merge.status, merge.stdout.as_str()),
            (Some(2), ""),
            "merge {name}: {}",
            merge.stderr
        );
        assert!(merge.stderr.contains("grows"), "merge {name}: {}", merge.stderr);
        let snapshot = ["run", "life", "--param", "size=8", "--ticks", "2", "--snapshot", name];
        let run = motes_in(&directory, &snapshot)?;
        assert_eq!(run.status, Some(2), "--snapshot {name}: {}", run.stderr);
    }
    // A second output that is refused leaves no file of the first.
    let run = motes_in(
        &directory,
        &words(SEARCH, &["--budget", "2", "--out", "log.jsonl", "--csv", "log.csv.partial"]),
    )?;
    assert_eq!(run.status, Some(2), "{}", run.stderr);
    assert_eq!(listed(&directory)?, Vec::<String>::new());
    Ok(())
}

/// A name that is no text cannot be taken for another, so it is the bytes of a name that are told.
#[cfg(unix)]
#[test]
fn an_output_whose_name_is_no_text_cannot_be_named_as_a_file_a_search_grows_under() -> TestResult {
    use std::os::unix::ffi::OsStrExt;
    let directory = scratch("reserved-bytes")?;
    let name = std::ffi::OsStr::from_bytes(b"log\xff.jsonl.partial");
    let run = Command::new(env!("CARGO_BIN_EXE_motes"))
        .args(words(SEARCH, &["--budget", "2", "--out"]))
        .arg(name)
        .current_dir(&directory)
        .output()?;
    assert_eq!(run.status.code(), Some(2), "{}", String::from_utf8_lossy(&run.stderr));
    assert_eq!(std::fs::read_dir(&directory)?.count(), 0);
    Ok(())
}

#[test]
fn a_search_that_got_further_takes_the_first_name_once_the_search_that_held_it_has_stopped()
-> TestResult {
    let directory = scratch("overtaken")?;
    let held = directory.join("log.jsonl.partial");
    let mut earlier = start(&directory, &["--out", "log.jsonl"])?;
    while std::fs::read_to_string(&held).map_or(0, |text| text.matches('\n').count()) < 3 {
        std::thread::sleep(LOOK_AGAIN);
    }
    let mut later = start(&directory, &["--out", "log.jsonl"])?;
    let second = directory.join("log.jsonl.partial-2");
    while !second.exists() {
        std::thread::sleep(LOOK_AGAIN);
    }
    earlier.kill()?;
    earlier.wait()?;
    // The later search takes the name once it holds every row the earlier one left, and its own name is then gone.
    while second.exists() {
        assert!(later.try_wait()?.is_none(), "the later search ended");
        std::thread::sleep(LOOK_AGAIN);
    }
    assert!(later.try_wait()?.is_none(), "the later search ended");
    later.kill()?;
    later.wait()?;
    assert_eq!(listed(&directory)?, ["log.jsonl.partial"]);
    Ok(())
}

#[test]
fn a_search_that_writes_only_a_csv_says_where_its_rows_go() -> TestResult {
    let directory = scratch("csv-only")?;
    let run = motes_in(&directory, &words(SEARCH, &["--budget", "2", "--csv", "log.csv"]))?;
    assert_eq!(run.status, Some(0), "{}", run.stderr);
    assert!(run.stderr.starts_with(&csv_rows_go_to("log.csv")), "{}", run.stderr);
    Ok(())
}

#[test]
fn a_log_whose_last_line_was_cut_inside_a_character_is_resumed() -> TestResult {
    let directory = scratch("torn-character")?;
    let base = ["--base-url", "https://example.com/\u{e9}/"];
    let whole = motes_ok_in(&directory, &words(SEARCH, &["--budget", "4", base[0], base[1]]))?;
    let mut lines: Vec<&str> = whole.lines().collect();
    let last = lines.pop().ok_or("no rows")?;
    // The first byte of the two that make the character is all the last line has of it.
    let cut = last.find('\u{e9}').ok_or("no character in the link")? + 1;
    let mut torn = format!("{}\n", lines.join("\n")).into_bytes();
    torn.extend_from_slice(last.as_bytes().get(..cut).ok_or("the line is shorter than the cut")?);
    assert!(std::str::from_utf8(&torn).is_err());
    std::fs::write(directory.join("torn.jsonl"), torn)?;
    let resumed = in_directory(
        &directory,
        &format!("{SEARCH} --budget 4 --base-url https://example.com/\u{e9}/ --resume torn.jsonl"),
    )?;
    assert_eq!((resumed.status, resumed.stdout), (Some(0), whole), "{}", resumed.stderr);
    assert!(resumed.stderr.contains("the last line is cut short"), "{}", resumed.stderr);
    Ok(())
}

#[test]
fn a_missing_log_is_pointed_to_the_file_a_stopped_search_got_furthest_in() -> TestResult {
    let directory = scratch("furthest")?;
    let whole = motes_ok_in(&directory, &words(SEARCH, &["--budget", "4"]))?;
    let lines: Vec<&str> = whole.lines().collect();
    let rows = |count: usize| {
        format!("{}\n", lines.iter().take(count).copied().collect::<Vec<_>>().join("\n"))
    };
    // The later search stops first and the earlier one next, so the furthest file is the one with the later number, and then the one with the earlier.
    for (shorter, longer) in
        [("log.jsonl.partial", "log.jsonl.partial-2"), ("log.jsonl.partial-2", "log.jsonl.partial")]
    {
        std::fs::write(directory.join(shorter), rows(1))?;
        std::fs::write(directory.join(longer), rows(3))?;
        let refused = in_directory(&directory, &format!("{SEARCH} --budget 4 --resume log.jsonl"))?;
        assert_eq!(refused.status, Some(1), "{}", refused.stderr);
        let pointed = refused.stderr.rsplit("--resume ").next().map(str::trim_end);
        assert_eq!(pointed, Some(longer), "{shorter} is the shorter: {}", refused.stderr);
    }
    Ok(())
}

#[test]
fn a_log_whose_last_line_holds_a_byte_no_character_has_is_refused() -> TestResult {
    let directory = scratch("malformed-character")?;
    let whole = motes_ok_in(&directory, &words(SEARCH, &["--budget", "4"]))?;
    let mut lines: Vec<&str> = whole.lines().collect();
    let last = lines.pop().ok_or("no rows")?;
    // A byte that starts no character, with more of the line after it: the line is not cut short, it is corrupt.
    let at = last.len() / 2;
    let mut corrupt = format!("{}\n", lines.join("\n")).into_bytes();
    corrupt.extend_from_slice(last.as_bytes().get(..at).ok_or("the line is too short")?);
    corrupt.push(0xff);
    corrupt.extend_from_slice(last.as_bytes().get(at..).ok_or("the line is too short")?);
    std::fs::write(directory.join("corrupt.jsonl"), corrupt)?;
    let refused = in_directory(&directory, &format!("{SEARCH} --budget 4 --resume corrupt.jsonl"))?;
    assert_eq!((refused.status, refused.stdout.as_str()), (Some(1), ""), "{}", refused.stderr);
    assert!(refused.stderr.contains("corrupt.jsonl"), "{}", refused.stderr);
    assert!(!refused.stderr.contains("cut short"), "{}", refused.stderr);
    Ok(())
}

/// What a finished file holds that no search left, at the names a search grows under.
#[test]
fn a_file_that_is_no_log_a_search_left_is_never_taken_replaced_or_removed() -> TestResult {
    let directory = scratch("not-a-log")?;
    let csv = "index,candidate\n0,0\n";
    std::fs::write(directory.join("log.jsonl.partial"), csv)?;
    // A finished log that holds the first rows of the search below, which a link leads to from a name a search grows under.
    let other = directory.join("other.jsonl");
    finished(&directory, &["--budget", "3", "--out", "other.jsonl"])?;
    let kept = std::fs::read_to_string(&other)?;
    #[cfg(unix)]
    std::os::unix::fs::symlink("other.jsonl", directory.join("log.jsonl.partial-2"))?;
    let said = finished(&directory, &["--budget", "5", "--out", "log.jsonl"])?;
    assert!(!said.contains("removed") && !said.contains("takes its name"), "{said}");
    assert_eq!(read(&directory, "log.jsonl.partial")?, csv);
    assert_eq!(std::fs::read_to_string(&other)?, kept);
    // The link is left as it was, and not removed for a stopped search's file.
    #[cfg(unix)]
    assert_eq!(
        std::fs::read_link(directory.join("log.jsonl.partial-2"))?,
        Path::new("other.jsonl")
    );
    assert_eq!(read(&directory, "log.jsonl")?.lines().count(), 5);
    Ok(())
}

/// A file that is the start of a search's rows is a stopped search's, whatever wrote it: a row cut short at its first byte is the start of every row.
#[test]
fn a_file_that_holds_only_the_start_of_a_row_is_taken_for_a_stopped_search() -> TestResult {
    let directory = scratch("torn-start")?;
    std::fs::write(directory.join("log.jsonl.partial"), "{")?;
    let said = finished(&directory, &["--budget", "3", "--out", "log.jsonl"])?;
    // The start line named the file `log.jsonl.partial-2`, which is gone once it takes the name, so the line that says so names the file to carry on with.
    assert!(
        said.contains(
            "log.jsonl.partial-2 holds every row of log.jsonl.partial and takes its name; if it is stopped, carry on with --resume log.jsonl.partial\n"
        ),
        "{said}"
    );
    assert_eq!(listed(&directory)?, ["log.jsonl"]);
    Ok(())
}

/// An output named through links that lead to a file not there yet goes to that file, and the links stay.
#[cfg(unix)]
#[test]
fn a_search_writes_to_the_end_of_a_chain_of_links_that_leads_nowhere() -> TestResult {
    use std::os::unix::fs::symlink;
    let directory = scratch("chain")?;
    symlink("hop", directory.join("alias"))?;
    symlink("leaf.jsonl", directory.join("hop"))?;
    finished(&directory, &["--budget", "3", "--out", "alias"])?;
    assert_eq!(read(&directory, "leaf.jsonl")?.lines().count(), 3);
    assert_eq!(std::fs::read_link(directory.join("alias"))?, Path::new("hop"));
    assert_eq!(std::fs::read_link(directory.join("hop"))?, Path::new("leaf.jsonl"));
    assert_eq!(listed(&directory)?, ["alias", "hop", "leaf.jsonl"]);
    Ok(())
}

/// A device reached through a link is no file to replace or name, whatever the link leads to.
#[cfg(unix)]
#[test]
fn a_snapshot_goes_to_a_standard_output_that_is_a_pipe() -> TestResult {
    let directory = scratch("stdout")?;
    let run = Command::new(env!("CARGO_BIN_EXE_motes"))
        .args(["run", "life", "--param", "size=8", "--ticks", "2", "--snapshot", "/dev/stdout"])
        .current_dir(&directory)
        .output()?;
    assert_eq!(run.status.code(), Some(0), "{}", String::from_utf8_lossy(&run.stderr));
    assert!(!run.stdout.is_empty(), "nothing was written to standard output");
    Ok(())
}

/// Where a csv that cannot take its name is said, beside a log that does.
#[cfg(unix)]
#[test]
fn a_csv_that_cannot_take_its_name_does_not_keep_the_log_from_its_own() -> TestResult {
    let directory = scratch("two-outputs")?;
    let said = directory.join("said");
    let mut running = Paused(
        Command::new(env!("CARGO_BIN_EXE_motes"))
            .args(words(
                SEARCH,
                &["--budget", "6000", "--jobs", "2", "--out", "log.jsonl", "--csv", "log.csv"],
            ))
            .current_dir(&directory)
            .stdout(Stdio::null())
            .stderr(std::fs::File::create(&said)?)
            .spawn()?,
    );
    let partial = directory.join("log.jsonl.partial");
    let deadline = std::time::Instant::now() + Duration::from_secs(30);
    while !std::fs::read_to_string(&partial).is_ok_and(|text| text.contains('\n')) {
        let ended = running.0.try_wait()?;
        let late = std::time::Instant::now() > deadline;
        assert!(
            ended.is_none() && !late,
            "no row was written ({ended:?}): {}",
            read(&directory, "said")?
        );
        std::thread::sleep(LOOK_AGAIN);
    }
    signal(&running.0, "-STOP")?;
    assert!(!directory.join("log.jsonl").exists(), "the search finished before it was stopped");
    // Another command made the csv since this one began.
    std::fs::write(directory.join("log.csv"), "theirs")?;
    signal(&running.0, "-CONT")?;
    let status = running.0.wait()?;
    assert_eq!(status.code(), Some(1));
    assert_eq!(read(&directory, "log.csv")?, "theirs");
    assert!(directory.join("log.csv.partial").is_file());
    assert!(directory.join("log.jsonl").is_file() && !partial.exists());
    Ok(())
}

#[cfg(unix)]
#[test]
fn a_pipe_beside_a_missing_log_is_not_opened_to_look_at() -> TestResult {
    let directory = scratch("pipe")?;
    std::fs::write(directory.join("log.jsonl.partial"), "")?;
    let made = Command::new("mkfifo").arg(directory.join("log.jsonl.partial-2")).status()?;
    assert!(made.success(), "mkfifo failed");
    let mut resume = Command::new(env!("CARGO_BIN_EXE_motes"))
        .args(words(SEARCH, &["--budget", "4", "--resume", "log.jsonl"]))
        .current_dir(&directory)
        .stdout(Stdio::null())
        .stderr(std::fs::File::create(directory.join("said"))?)
        .spawn()?;
    // Opening the pipe to read it waits for a writer that never comes, so the command is still there when the wait ends.
    let deadline = std::time::Instant::now() + Duration::from_secs(20);
    let status = loop {
        if let Some(status) = resume.try_wait()? {
            break Some(status);
        }
        if std::time::Instant::now() > deadline {
            resume.kill()?;
            resume.wait()?;
            break None;
        }
        std::thread::sleep(LOOK_AGAIN);
    };
    let said = read(&directory, "said")?;
    assert_eq!(status.and_then(|status| status.code()), Some(1), "{said}");
    assert!(said.contains("--resume log.jsonl.partial"), "{said}");
    Ok(())
}

/// Sends a signal to a process the test started.
#[cfg(unix)]
fn signal(child: &Child, name: &str) -> TestResult {
    let status = Command::new("kill").arg(name).arg(child.id().to_string()).status()?;
    assert!(status.success(), "kill {name} failed");
    Ok(())
}

/// A search a test paused, which is killed and reaped when the test ends, however it does.
#[cfg(unix)]
struct Paused(Child);

#[cfg(unix)]
impl Drop for Paused {
    fn drop(&mut self) {
        drop(self.0.kill());
        drop(self.0.wait());
    }
}

#[cfg(unix)]
#[test]
fn a_paused_search_is_killed_and_reaped_when_its_test_ends_early() -> TestResult {
    let child = Command::new("sleep").arg("60").spawn()?;
    let pid = child.id();
    let paused = Paused(child);
    signal(&paused.0, "-STOP")?;
    // A test that fails here returns at once, and what it paused is gone with it.
    drop(paused);
    let alive = Command::new("kill").arg("-0").arg(pid.to_string()).output()?.status.success();
    assert!(!alive, "the paused process outlived the test");
    Ok(())
}

#[cfg(unix)]
#[test]
fn a_finished_search_leaves_a_log_only_the_lock_protects() -> TestResult {
    let directory = scratch("paused")?;
    let running = Paused(start(&directory, &["--out", "log.jsonl"])?);
    let partial = directory.join("log.jsonl.partial");
    while !std::fs::read_to_string(&partial).is_ok_and(|text| text.contains('\n')) {
        std::thread::sleep(LOOK_AGAIN);
    }
    // Paused, the running search writes no more, so what its log holds is a prefix of the finished search's whole log, which only the lock keeps from being taken for a stopped search's.
    signal(&running.0, "-STOP")?;
    let held = read(&directory, "log.jsonl.partial")?;
    let rows = held.matches('\n').count() + 2;
    let said = finished(&directory, &["--budget", &rows.to_string(), "--out", "log.jsonl"])?;
    signal(&running.0, "-CONT")?;
    assert!(!said.contains("removed"), "{said}");
    assert!(read(&directory, "log.jsonl")?.starts_with(&held));
    assert_eq!(listed(&directory)?, ["log.jsonl", "log.jsonl.partial"]);
    Ok(())
}
