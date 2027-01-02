//! The examples in README.md run: every `$ motes ...` line of a `console` block is executed in a scratch directory (one per block, the lines of a block in order) and must succeed, and the lines printed below it, when there are any, must be exactly what it prints.

use crate::common::{TestResult, csv_rows_go_to, motes_in, rows_go_to, scratch};
use clap::{Command, CommandFactory};
use motes_cli::args::{AnalyseMergeArgs, Cli, MergeArgs};

const README: &str = include_str!("../../README.md");

struct Step {
    arguments: Vec<String>,
    expected: Vec<String>,
}

fn blocks() -> Vec<Vec<Step>> {
    let mut blocks = Vec::new();
    let mut current: Option<Vec<Step>> = None;
    for line in README.lines() {
        if line.starts_with("```") {
            match current.take() {
                Some(block) => blocks.push(block),
                None if line == "```console" => current = Some(Vec::new()),
                None => {}
            }
        } else if let Some(block) = current.as_mut() {
            if let Some(command) = line.strip_prefix("$ motes ") {
                let arguments = command.split_whitespace().map(str::to_owned).collect();
                block.push(Step { arguments, expected: Vec::new() });
            } else if let Some(step) = block.last_mut() {
                step.expected.push(line.to_owned());
            }
        }
    }
    blocks
}

#[test]
fn every_example_in_the_readme_runs_and_prints_what_it_shows() -> TestResult {
    let blocks = blocks();
    assert!(blocks.len() >= 8, "{} console blocks", blocks.len());
    let mut first_words = Vec::new();
    for (number, block) in blocks.iter().enumerate() {
        let directory = scratch(&format!("readme-{number}"))?;
        for step in block {
            let arguments: Vec<&str> = step.arguments.iter().map(String::as_str).collect();
            let run = motes_in(&directory, &arguments)?;
            assert_eq!(run.status, Some(0), "{arguments:?}: {}", run.stderr);
            // A search that writes a file says where its rows go until it is done, and nothing else writes to standard error.
            let searches =
                arguments.first() == Some(&"search") && arguments.get(1) != Some(&"merge");
            let named = |wanted: &str| {
                let flag = arguments.iter().position(|argument| *argument == wanted)?;
                arguments.get(flag + 1).copied()
            };
            let said: String = if searches {
                named("--out")
                    .map(rows_go_to)
                    .into_iter()
                    .chain(named("--csv").map(csv_rows_go_to))
                    .collect()
            } else {
                String::new()
            };
            assert_eq!(run.stderr, said, "{arguments:?}");
            if !step.expected.is_empty() {
                assert_eq!(run.stdout, format!("{}\n", step.expected.join("\n")), "{arguments:?}");
            }
            first_words.push(arguments.iter().take(2).copied().collect::<Vec<_>>().join(" "));
        }
    }
    for command in [
        "models list",
        "models show",
        "run life",
        "run trails",
        "search life",
        "search merge",
        "analyse life",
        "analyse merge",
        "link life",
        "digest life",
        "digest trails",
    ] {
        assert!(first_words.iter().any(|words| words == command), "no example of {command}");
    }
    Ok(())
}

/// Every command with its own flags, as the heading its README section carries: `motes run`, `motes models show`, `motes search merge`.
fn documented_commands() -> Vec<(String, Command)> {
    fn walk(prefix: &str, command: &Command, found: &mut Vec<(String, Command)>) {
        for sub in command.get_subcommands() {
            let path = format!("{prefix} {}", sub.get_name());
            found.push((path.clone(), sub.clone()));
            walk(&path, sub, found);
        }
    }
    let mut found = vec![("motes".to_owned(), Cli::command())];
    walk("motes", &Cli::command(), &mut found);
    found.push(("motes search merge".to_owned(), MergeArgs::command()));
    found.push(("motes analyse merge".to_owned(), AnalyseMergeArgs::command()));
    found
}

/// The text of the README section whose heading is the path in backticks, at the third level.
fn section(path: &str) -> Option<&'static str> {
    let heading = format!("### `{path}`\n");
    let start = README.find(&heading)? + heading.len();
    let rest = &README[start..];
    Some(rest.find("\n#").map_or(rest, |end| &rest[..end]))
}

#[test]
fn every_flag_of_every_command_is_in_its_readme_reference_table() {
    let mut missing = Vec::new();
    for (path, command) in documented_commands() {
        let Some(text) = section(&path) else {
            missing.push(format!("no section `### `{path}`` in the README reference"));
            continue;
        };
        for argument in command.get_arguments() {
            let Some(long) = argument.get_long() else { continue };
            // clap adds `--help` and `--version` to every command that has them: the README documents them once.
            if long == "help" || long == "version" {
                continue;
            }
            if !text.contains(&format!("| `--{long}`")) {
                missing.push(format!("`--{long}` has no row under `{path}`"));
            }
        }
        for sub in command.get_subcommands() {
            if !text.contains(&format!("`{}`", sub.get_name())) {
                missing.push(format!("`{}` is not named under `{path}`", sub.get_name()));
            }
        }
    }
    assert!(missing.is_empty(), "the README reference lacks:\n{}", missing.join("\n"));
}

/// The version a token names when it is a release tag such as `v1.2.3`.
fn tag(token: &str) -> Option<[u64; 3]> {
    // A tag that ends a sentence has its full stop after it.
    let mut parts =
        token.trim_end_matches('.').strip_prefix('v')?.split('.').map(str::parse::<u64>);
    let version = [parts.next()?.ok()?, parts.next()?.ok()?, parts.next()?.ok()?];
    parts.next().is_none().then_some(version)
}

#[test]
fn the_install_section_names_no_release_that_has_no_binaries() -> TestResult {
    let start = README.find("\n## Install\n").ok_or("no Install section")?;
    let rest = &README[start + 1..];
    let text = rest[3..].find("\n## ").map_or(rest, |end| &rest[..end + 3]);
    let tokens: Vec<&str> = text
        .split(|character: char| !(character.is_ascii_alphanumeric() || character == '.'))
        .collect();
    // The section says after which release the binaries are attached, and every release it names as an example is a later one.
    let after = tokens
        .iter()
        .position(|token| *token == "after")
        .and_then(|at| tokens.get(at + 1))
        .and_then(|version| tag(&format!("v{version}")))
        .ok_or("the Install section does not say after which release the binaries are attached")?;
    let early: Vec<&str> = tokens
        .iter()
        .copied()
        .filter(|token| tag(token).is_some_and(|named| named <= after))
        .collect();
    assert!(early.is_empty(), "{early:?} names a release with no binaries");
    Ok(())
}

#[test]
fn a_tag_is_read_through_the_full_stop_that_ends_its_sentence() {
    assert_eq!(tag("v1.2.3."), Some([1, 2, 3]));
    assert_eq!(tag("v1.2.3"), Some([1, 2, 3]));
    assert_eq!(tag("v1.2"), None);
}
