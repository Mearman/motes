//! The examples in README.md run: every `$ motes ...` line of a `console` block is executed in a scratch directory (one per block, the lines of a block in order) and must succeed, and the lines printed below it, when there are any, must be exactly what it prints.

use crate::common::{TestResult, motes_in, scratch};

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
            assert_eq!(run.stderr, "", "{arguments:?}");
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
        "search life",
        "search merge",
        "analyse life",
        "link life",
        "digest life",
    ] {
        assert!(first_words.iter().any(|words| words == command), "no example of {command}");
    }
    Ok(())
}
