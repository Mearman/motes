//! What a refusal says: the flag, file or case at fault, and what to write instead.

use crate::common::{TestResult, at, motes_fails, motes_in, motes_ok_in, scratch};
use clap::{Arg, Command, CommandFactory};
use motes_cli::args::{AnalyseMergeArgs, Cli, MergeArgs};
use std::any::TypeId;

const SEARCH: &str = "search life --searcher random --param-range density=0.1:0.6 --param size=8 --ticks 40 --budget 4";
const ANALYSE: &str = "analyse life --method morris --param-range density=0.1:0.6 --param size=8 --ticks 40 --samples 2";

fn refused(flags: &str) -> TestResult<String> {
    motes_fails(&flags.split(' ').collect::<Vec<_>>(), 2)
}

#[test]
fn a_statistic_of_runs_nobody_observes_is_refused_with_the_flag_that_observes_them() -> TestResult {
    for flags in
        [format!("{SEARCH} --objective alive.min:max"), format!("{ANALYSE} --objective alive.min")]
    {
        assert_eq!(
            refused(&flags)?,
            "motes: life reports no metric alive.min: it is a statistic of an observed run, so give --observe FROM:EVERY, as in --observe 8:1\n"
        );
        // The window it offers is one the command takes.
        let observed = format!("{flags} --observe 8:1");
        motes_ok_in(&scratch("observe-hint")?, &observed.split(' ').collect::<Vec<_>>())?;
    }
    // A name that is no statistic, or a statistic of nothing the model reports, is refused with the metrics there are.
    for name in ["alive.least", "cells.min", "cells"] {
        assert_eq!(
            refused(&format!("{SEARCH} --objective {name}:max"))?,
            format!("motes: life reports no metric {name}; its metrics are alive and density\n")
        );
    }
    assert_eq!(
        refused(&format!("{SEARCH} --objective cells:max --observe 8:1"))?,
        "motes: life reports no metric cells; its metrics are alive and density, each with the statistics .crossings, .drift, .max, .mean, .min, .sd and .start\n"
    );
    Ok(())
}

#[test]
fn a_setting_that_would_do_nothing_is_refused() -> TestResult {
    assert_eq!(
        refused(&format!("{SEARCH} --objective alive:max --aggregate worst"))?,
        "motes: --aggregate worst needs --replicates of at least 2: one run is both the worst and the mean\n"
    );
    for flags in
        [format!("{SEARCH} --objective alive.sd:max"), format!("{ANALYSE} --objective alive.sd")]
    {
        for observe in ["40:5", "20:21"] {
            let message = refused(&format!("{flags} --observe {observe}"))?;
            assert!(message.starts_with("motes: --observe: "), "{message}");
            assert!(message.contains("samples a run of 40 ticks once"), "{message}");
        }
    }
    Ok(())
}

const GOOD: &str = r#"{"model":"life","behaviour":"Some cells live on.","cases":[{"name":"lives","values":{"size":16},"ticks":40,"observe":{"from":10,"every":10},"criteria":[{"metric":"alive.max","atLeast":1}],"seed":1,"replicates":2,"perturb":0.1},{"name":"empty","values":{"size":16,"density":0},"ticks":5,"criteria":[{"metric":"alive","atMost":0}],"seed":1,"replicates":1}]}"#;

#[test]
fn a_check_names_the_file_and_case_at_fault_before_it_runs_any() -> TestResult {
    let directory = scratch("check-refusals")?;
    std::fs::write(directory.join("good.json"), GOOD)?;
    let observe = r#""observe":{"from":10,"every":10},"#;
    for (from, to, status, said) in [
        ("\"life\"", "\"live\"", 2, "bad.json: no model has the id live; "),
        ("alive.max", "alive.most", 2, "bad.json: lives: life reports no metric alive.most; "),
        (
            observe,
            "",
            2,
            r#"bad.json: lives: life reports no metric alive.max: it is a statistic of an observed run, so give the case an observe, as in "observe": {"from": 8, "every": 1}"#,
        ),
        ("\"size\":16}", "\"size\":7}", 1, "bad.json: lives: life.size: 7 is outside [8, 256]"),
        ("\"atLeast\":1", "\"share\":0.5", 1, "bad.json: lives: the criterion on alive.max: "),
        ("\"perturb\":0.1", "\"perturb\":-1", 1, "bad.json: lives: perturb must be "),
        ("\"replicates\":2", "\"replicates\":0", 1, "bad.json: lives: replicates must be "),
    ] {
        assert!(GOOD.contains(from), "{from}");
        std::fs::write(directory.join("bad.json"), GOOD.replace(from, to))?;
        let run = motes_in(&directory, &["check", "good.json", "bad.json"])?;
        assert_eq!((run.status, run.stdout.as_str()), (Some(status), ""), "{to}: {}", run.stderr);
        assert!(run.stderr.starts_with(&format!("motes: {said}")), "{to}: {}", run.stderr);
    }
    Ok(())
}

#[test]
fn a_case_that_no_file_holds_is_refused_with_the_cases_there_are() -> TestResult {
    let directory = scratch("check-cases")?;
    std::fs::write(directory.join("one.json"), GOOD)?;
    std::fs::write(directory.join("two.json"), GOOD.replace("lives", "goes on"))?;
    let run = |arguments: &[&str]| motes_in(&directory, &[&["check"][..], arguments].concat());
    // One name that matches does not hide another that does not.
    let missed = run(&["one.json", "--case", "lives", "--case", "none"])?;
    assert_eq!((missed.status, missed.stdout.as_str()), (Some(2), ""));
    assert_eq!(
        missed.stderr,
        "motes: --case none: no case has that name; one.json has \"lives\", \"empty\"\n"
    );
    let missed = run(&["one.json", "two.json", "--case", "none"])?;
    assert_eq!(
        missed.stderr,
        "motes: --case none: no case has that name; one.json has \"lives\", \"empty\"; two.json has \"goes on\", \"empty\"\n"
    );
    // A name one of the files holds is enough.
    assert_eq!(run(&["one.json", "two.json", "--case", "goes on"])?.status, Some(0));
    Ok(())
}

#[test]
fn a_check_switches_its_steps_off_names_the_flag_and_says_how_it_ended() -> TestResult {
    let directory = scratch("check-steps")?;
    std::fs::write(directory.join("life.json"), GOOD)?;
    let run = |arguments: &[&str]| {
        motes_in(&directory, &[&["check", "life.json"][..], arguments].concat())
    };
    let stepped = run(&[])?;
    assert_eq!(
        (stepped.status, stepped.stdout.lines().count()),
        (Some(0), 6),
        "{}",
        stepped.stderr
    );
    assert_eq!(stepped.stderr, "motes: 6 of 6 points passed their criteria\n");
    let still = run(&["--perturb", "0"])?;
    assert_eq!((still.status, still.stdout.lines().count()), (Some(0), 2), "{}", still.stderr);
    for share in ["-0.1", "NaN", "inf", "some"] {
        let refused = run(&["--perturb", share])?;
        assert_eq!((refused.status, refused.stdout.as_str()), (Some(2), ""));
        assert!(
            refused.stderr.contains(&format!("'{share}' for '--perturb <SHARE>'")),
            "{}",
            refused.stderr
        );
    }
    // 0.3 a tenth up is 0.33, however the arithmetic rounds it.
    let moved: Vec<String> = stepped
        .stdout
        .lines()
        .map(|line| Ok(at(&serde_json::from_str(line)?, "/moved").to_string()))
        .collect::<TestResult<_>>()?;
    assert!(moved.contains(&r#"{"density":0.33}"#.to_owned()), "{moved:?}");
    assert!(moved.contains(&r#"{"density":0.27}"#.to_owned()), "{moved:?}");
    Ok(())
}

/// Every command with options of its own, by the words that call it.
fn commands() -> Vec<(Vec<String>, Command)> {
    fn walk(prefix: &[String], command: &Command, found: &mut Vec<(Vec<String>, Command)>) {
        for sub in command.get_subcommands() {
            let mut path = prefix.to_vec();
            path.push(sub.get_name().to_owned());
            walk(&path, sub, found);
            found.push((path, sub.clone()));
        }
    }
    let mut found = Vec::new();
    walk(&[], &Cli::command(), &mut found);
    for (word, command) in
        [("search", MergeArgs::command()), ("analyse", AnalyseMergeArgs::command())]
    {
        found.push((vec![word.to_owned(), "merge".to_owned()], command));
    }
    found
}

fn takes_a_number(argument: &Arg) -> bool {
    let read = argument.get_value_parser().type_id();
    [TypeId::of::<u32>(), TypeId::of::<u64>(), TypeId::of::<usize>(), TypeId::of::<f64>()]
        .iter()
        .any(|number| read == *number)
}

#[test]
fn a_negative_number_is_read_as_the_value_of_the_option_before_it() -> TestResult {
    let mut numbers = 0;
    for (path, command) in commands() {
        for option in command.get_arguments().filter(|argument| takes_a_number(argument)) {
            let long = option.get_long().ok_or("a number that is not an option")?;
            numbers += 1;
            assert!(
                option.is_allow_negative_numbers_set(),
                "{path:?} --{long} takes -5 for a flag"
            );
        }
    }
    assert!(numbers > 0, "no option takes a number");
    for (flags, option) in [
        ("run life --ticks -5", "'-5' for '--ticks <TICKS>'"),
        ("search merge shard.jsonl --expect -5", "'-5' for '--expect <N>'"),
        ("search life --observe -5:10", "'-5:10' for '--observe <FROM:EVERY>'"),
        ("search life --shard -1/3", "'-1/3' for '--shard <i/n>'"),
    ] {
        let message = refused(flags)?;
        assert!(message.starts_with(&format!("motes: invalid value {option}: ")), "{message}");
        assert!(!message.contains("tip:"), "{message}");
    }
    assert!(refused("run life --ticks -5")?.contains("give a whole number, 0 or more"));
    assert!(refused("run life --seed 1.5")?.contains("give a whole number, 0 or more"));
    assert!(refused("run life --seed 4294967296")?.contains("the number is too large"));
    Ok(())
}
