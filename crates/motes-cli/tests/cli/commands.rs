//! Every subcommand, determinism, resumption, sharding and the error cases.

use crate::common::{
    TestResult, at, csv_rows_go_to, motes, motes_fails, motes_in, motes_ok_in, rows_go_to, scratch,
};
use motes_cli::run::fnv1a64;
use serde_json::Value;

fn json(text: &str) -> TestResult<Value> {
    Ok(serde_json::from_str(text)?)
}

fn rows(text: &str) -> TestResult<Vec<Value>> {
    text.lines().map(json).collect()
}

fn last_line(text: &str) -> TestResult<&str> {
    text.lines().last().ok_or_else(|| "no output".into())
}

/// The lines as the text of a log file.
fn jsonl<'a>(lines: impl IntoIterator<Item = &'a str>) -> String {
    let mut text = String::new();
    for line in lines {
        text.push_str(line);
        text.push('\n');
    }
    text
}

fn read(directory: &std::path::Path, name: &str) -> TestResult<String> {
    Ok(std::fs::read_to_string(directory.join(name))?)
}

fn write(directory: &std::path::Path, name: &str, text: &str) -> TestResult {
    Ok(std::fs::write(directory.join(name), text)?)
}

#[test]
fn models_list_names_every_model_of_the_library() -> TestResult {
    let text = motes(&["models", "list"])?;
    let models = motes::model::models()?;
    assert_eq!(text.lines().count(), models.len());
    for (line, model) in text.lines().zip(&models) {
        assert!(line.starts_with(&model.id), "{line}");
        assert!(line.contains(&model.title) && line.contains(&model.summary));
    }
    let listing = json(&motes(&["models", "list", "--json"])?)?;
    let entries = listing.as_array().ok_or("an array")?;
    assert_eq!(entries.len(), models.len());
    for (entry, model) in entries.iter().zip(&models) {
        assert_eq!(at(entry, "/id"), model.id.as_str());
        assert_eq!(at(entry, "/title"), model.title.as_str());
        assert_eq!(at(entry, "/summary"), model.summary.as_str());
        assert!(at(entry, "/category").is_string());
    }
    Ok(())
}

#[test]
fn models_show_gives_parameters_layers_metrics_and_baseline() -> TestResult {
    let text = motes(&["models", "show", "life"])?;
    assert!(text.contains("density  real 0 to 1, default 0.3"), "{text}");
    assert!(text.contains("size     integer 8 to 256, default 48"), "{text}");
    assert!(text.contains("Alive (cell.alive, binary palette, 0 to 1)"), "{text}");
    assert!(text.contains("The baseline runs 60 ticks."), "{text}");
    let detail = json(&motes(&["models", "show", "life", "--json"])?)?;
    assert_eq!(at(&detail, "/id"), "life");
    assert_eq!(at(&detail, "/baselineTicks"), 60);
    assert_eq!(at(&detail, "/parameters/size/kind"), "integer");
    assert_eq!(at(&detail, "/defaults/size").as_f64(), Some(48.0));
    assert_eq!(at(&detail, "/layers/0/field"), "alive");
    assert_eq!(at(&detail, "/metrics"), serde_json::json!(["alive", "density"]));
    for model in motes::model::models()? {
        assert!(!motes(&["models", "show", &model.id])?.is_empty(), "{}", model.id);
    }
    Ok(())
}

#[test]
fn run_is_deterministic_and_depends_on_the_seed() -> TestResult {
    let first = motes(&["run", "life", "--seed", "7", "--ticks", "30"])?;
    assert_eq!(first, motes(&["run", "life", "--seed", "7", "--ticks", "30"])?);
    assert_ne!(first, motes(&["run", "life", "--seed", "8", "--ticks", "30"])?);
    let line = json(last_line(&first)?)?;
    assert_eq!(at(&line, "/tick"), 30);
    assert!(at(&line, "/metrics/density").is_f64());
    Ok(())
}

#[test]
fn run_defaults_to_the_baseline_length_and_takes_parameters() -> TestResult {
    assert_eq!(at(&json(&motes(&["run", "life"])?)?, "/tick"), 60);
    let small =
        motes(&["run", "life", "--param", "size=8", "--param", "density=0.5", "--ticks", "0"])?;
    let metrics = at(&json(&small)?, "/metrics");
    assert_eq!(
        at(&metrics, "/alive").as_f64().map(|alive| alive / 64.0),
        at(&metrics, "/density").as_f64()
    );
    Ok(())
}

#[test]
fn run_prints_metrics_every_k_ticks_and_at_the_end() -> TestResult {
    let text = motes(&["run", "life", "--seed", "7", "--ticks", "25", "--metrics-every", "10"])?;
    let ticks: Vec<Value> = rows(&text)?.into_iter().map(|row| at(&row, "/tick")).collect();
    assert_eq!(ticks, [10, 20, 25]);
    let exact = motes(&["run", "life", "--seed", "7", "--ticks", "20", "--metrics-every", "10"])?;
    assert_eq!(exact.lines().count(), 2);
    let plain = motes(&["run", "life", "--seed", "7", "--ticks", "20"])?;
    assert_eq!(last_line(&exact)?, last_line(&plain)?);
    Ok(())
}

#[test]
fn run_resumed_from_a_snapshot_equals_the_uninterrupted_run() -> TestResult {
    let directory = scratch("resume-equality")?;
    let whole = motes_ok_in(
        &directory,
        &["run", "life", "--seed", "7", "--ticks", "40", "--snapshot", "whole.bin"],
    )?;
    motes_ok_in(
        &directory,
        &["run", "life", "--seed", "7", "--ticks", "15", "--snapshot", "half.bin"],
    )?;
    let rest = motes_ok_in(
        &directory,
        &[
            "run",
            "life",
            "--seed",
            "7",
            "--ticks",
            "25",
            "--resume",
            "half.bin",
            "--snapshot",
            "rest.bin",
        ],
    )?;
    assert_eq!(whole, rest);
    let bytes = |name: &str| std::fs::read(directory.join(name));
    assert_eq!(bytes("whole.bin")?, bytes("rest.bin")?);
    assert_ne!(bytes("half.bin")?, bytes("rest.bin")?);
    Ok(())
}

#[test]
fn run_resumes_every_model_to_the_same_world() -> TestResult {
    for model in motes::model::models()? {
        let directory = scratch(&format!("resume-{}", model.id))?;
        let whole = motes_ok_in(&directory, &["run", &model.id, "--ticks", "6"])?;
        motes_ok_in(&directory, &["run", &model.id, "--ticks", "2", "--snapshot", "a.bin"])?;
        let rest =
            motes_ok_in(&directory, &["run", &model.id, "--ticks", "4", "--resume", "a.bin"])?;
        assert_eq!(whole, rest, "{}", model.id);
    }
    Ok(())
}

#[test]
fn digest_is_the_hash_of_the_saved_snapshot() -> TestResult {
    let directory = scratch("digest")?;
    motes_ok_in(
        &directory,
        &["run", "life", "--seed", "7", "--ticks", "100", "--snapshot", "s.bin"],
    )?;
    let digest = motes(&["digest", "life", "--seed", "7", "--ticks", "100"])?;
    assert_eq!(digest.trim_end(), fnv1a64(&std::fs::read(directory.join("s.bin"))?));
    assert_eq!(digest.len(), 17);
    assert_ne!(digest, motes(&["digest", "life", "--seed", "8", "--ticks", "100"])?);
    Ok(())
}

#[test]
fn digest_matches_the_committed_golden() -> TestResult {
    // The same bytes on every platform: CI checks this literal on each of them.
    assert_eq!(
        motes(&["digest", "life", "--seed", "7", "--ticks", "100"])?.trim_end(),
        "9fba0d3e2b46b25b"
    );
    Ok(())
}

const SEARCH: [&str; 11] = [
    "search",
    "life",
    "--objective",
    "density:max",
    "--param-range",
    "density=0.1:0.6",
    "--param",
    "size=8",
    "--ticks",
    "5",
    "--budget",
];

const SEARCHERS: [&str; 9] =
    ["grid", "random", "lhs", "sobol", "annealing", "genetic", "nsga2", "cmaes", "bayesian"];

fn search_args<'a>(searcher: &'a str, budget: &'a str, extra: &[&'a str]) -> Vec<&'a str> {
    let mut arguments = SEARCH.to_vec();
    arguments.extend([budget, "--searcher", searcher, "--batch-size", "4", "--population", "4"]);
    if searcher == "nsga2" {
        arguments.extend(["--objective", "alive:min"]);
    }
    arguments.extend(extra);
    arguments
}

#[test]
fn search_rows_carry_parameters_seed_metrics_and_a_link() -> TestResult {
    let all = rows(&motes(&search_args("random", "6", &[]))?)?;
    assert_eq!(all.len(), 6);
    for (index, row) in all.iter().enumerate() {
        assert_eq!(at(row, "/index"), index);
        assert_eq!(at(row, "/candidate"), index);
        assert_eq!(at(row, "/replicate"), 0);
        assert!(at(row, "/seed").is_u64());
        let density = at(row, "/parameters/density").as_f64().ok_or("density")?;
        assert!((0.1..=0.6).contains(&density));
        assert!(at(row, "/metrics/density").is_f64());
        assert!(at(row, "/link").as_str().ok_or("link")?.starts_with("#/run/3."));
    }
    let first = all.first().ok_or("a row")?;
    let linked = motes(&[
        "link",
        "life",
        "--param",
        "size=8",
        "--param",
        &format!("density={}", at(first, "/parameters/density")),
        "--seed",
        &at(first, "/seed").to_string(),
        "--tick",
        "5",
    ])?;
    assert_eq!(at(first, "/link").as_str(), Some(linked.trim_end()));
    let based = motes(&search_args("random", "2", &["--base-url", "https://example.com/app/"]))?;
    let row = json(based.lines().next().ok_or("a row")?)?;
    assert!(
        at(&row, "/link").as_str().ok_or("link")?.starts_with("https://example.com/app/#/run/3.")
    );
    Ok(())
}

#[test]
fn search_is_reproducible_and_seeded_for_every_searcher() -> TestResult {
    for searcher in SEARCHERS {
        let arguments = search_args(searcher, "12", &[]);
        let first = motes(&arguments)?;
        assert_eq!(first, motes(&arguments)?, "{searcher}");
        assert!(first.lines().count() >= 4, "{searcher}");
        if searcher != "grid" {
            let other = motes(&search_args(searcher, "12", &["--seed", "2"]))?;
            assert_ne!(first, other, "{searcher} ignores the seed");
        }
    }
    Ok(())
}

#[test]
fn search_replicates_share_seeds_between_candidates() -> TestResult {
    let all = rows(&motes(&search_args("random", "6", &["--replicates", "2"]))?)?;
    assert_eq!(all.len(), 6);
    let nth = |index: usize| all.get(index).ok_or("a row");
    assert_eq!(at(nth(0)?, "/candidate"), at(nth(1)?, "/candidate"));
    assert_eq!(
        (at(nth(0)?, "/replicate").as_u64(), at(nth(1)?, "/replicate").as_u64()),
        (Some(0), Some(1))
    );
    assert_eq!(at(nth(0)?, "/seed"), at(nth(2)?, "/seed"));
    assert_ne!(at(nth(0)?, "/seed"), at(nth(1)?, "/seed"));
    assert_eq!(at(nth(5)?, "/index"), 5);
    Ok(())
}

#[test]
fn search_log_does_not_depend_on_the_number_of_threads() -> TestResult {
    for searcher in ["random", "genetic", "bayesian"] {
        let one = motes(&search_args(searcher, "16", &["--jobs", "1"]))?;
        assert_eq!(one, motes(&search_args(searcher, "16", &["--jobs", "4"]))?, "{searcher}");
    }
    Ok(())
}

#[test]
fn search_shards_merge_into_the_unsharded_log_for_every_searcher() -> TestResult {
    for searcher in SEARCHERS {
        let directory = scratch(&format!("shards-{searcher}"))?;
        let arguments = search_args(searcher, "24", &["--replicates", "2"]);
        let whole = motes_ok_in(&directory, &arguments)?;
        for (number, shard) in [(1_u64, "1/3"), (2, "2/3"), (3, "3/3")] {
            let name = format!("shard-{number}.jsonl");
            let mut sharded = arguments.clone();
            sharded.extend(["--shard", shard, "--out", &name]);
            motes_ok_in(&directory, &sharded)?;
            let own = rows(&read(&directory, &name)?)?;
            assert!(!own.is_empty(), "{searcher} {shard}");
            assert!(own.iter().all(|row| {
                at(row, "/index").as_u64().is_some_and(|index| index % 3 == number - 1)
            }));
        }
        let count = whole.lines().count().to_string();
        let merged = motes_ok_in(
            &directory,
            &[
                "search",
                "merge",
                "shard-3.jsonl",
                "shard-1.jsonl",
                "shard-2.jsonl",
                "--out",
                "merged.jsonl",
                "--expect",
                &count,
            ],
        )?;
        assert_eq!(merged, "");
        assert_eq!(read(&directory, "merged.jsonl")?, whole, "{searcher}");
    }
    Ok(())
}

#[test]
fn search_resumed_from_a_prefix_of_its_log_equals_the_whole_search() -> TestResult {
    for searcher in ["random", "genetic", "annealing"] {
        let directory = scratch(&format!("resume-search-{searcher}"))?;
        let arguments = search_args(searcher, "20", &[]);
        let whole = motes_ok_in(&directory, &arguments)?;
        for kept in [0, 3, 8, 13, 20] {
            let prefix = jsonl(whole.lines().take(kept));
            write(&directory, "prefix.jsonl", &prefix)?;
            let mut resumed = arguments.clone();
            resumed.extend(["--resume", "prefix.jsonl"]);
            assert_eq!(motes_ok_in(&directory, &resumed)?, whole, "{searcher} from {kept}");
        }
    }
    Ok(())
}

#[test]
fn search_resume_with_other_flags_is_refused() -> TestResult {
    let directory = scratch("resume-mismatch")?;
    write(&directory, "log.jsonl", &motes_ok_in(&directory, &search_args("random", "6", &[]))?)?;
    let run = motes_in(
        &directory,
        &search_args("random", "6", &["--seed", "9", "--resume", "log.jsonl"]),
    )?;
    assert_eq!(run.status, Some(1), "{}", run.stderr);
    assert!(run.stderr.starts_with("motes: "), "{}", run.stderr);
    Ok(())
}

#[test]
fn search_writes_csv_and_out_files() -> TestResult {
    let directory = scratch("csv")?;
    let printed = motes_ok_in(
        &directory,
        &search_args("random", "4", &["--csv", "r.csv", "--out", "r.jsonl"]),
    )?;
    assert_eq!(printed, "");
    let csv = read(&directory, "r.csv")?;
    let mut lines = csv.lines();
    assert_eq!(
        lines.next(),
        Some("index,candidate,replicate,seed,parameter.density,metric.alive,metric.density,link")
    );
    assert_eq!(lines.count(), 4);
    assert_eq!(read(&directory, "r.jsonl")?.lines().count(), 4);
    Ok(())
}

#[test]
fn search_golden_log_digest() -> TestResult {
    // The same bytes on every platform: CI checks this literal on each of them.
    assert_eq!(fnv1a64(motes(&search_args("genetic", "16", &[]))?.as_bytes()), "1b918bb76d85b995");
    Ok(())
}

#[test]
fn search_grid_covers_the_range_ends() -> TestResult {
    let text = motes(&[
        "search",
        "life",
        "--searcher",
        "grid",
        "--objective",
        "density:max",
        "--param-range",
        "density=0.2:0.4",
        "--param",
        "size=8",
        "--ticks",
        "2",
        "--budget",
        "3",
    ])?;
    let densities: Vec<f64> =
        rows(&text)?.iter().filter_map(|row| at(row, "/parameters/density").as_f64()).collect();
    assert_eq!(densities.len(), 3);
    assert!(
        densities.iter().zip([0.2, 0.3, 0.4]).all(|(found, wanted)| (found - wanted).abs() < 1e-12)
    );
    Ok(())
}

#[test]
fn search_choice_ranges_and_integer_ranges() -> TestResult {
    let text = motes(&[
        "search",
        "life",
        "--searcher",
        "grid",
        "--objective",
        "density:max",
        "--param-range",
        "size=8,10,12",
        "--ticks",
        "2",
        "--budget",
        "10",
    ])?;
    let sizes: Vec<f64> =
        rows(&text)?.iter().filter_map(|row| at(row, "/parameters/size").as_f64()).collect();
    assert_eq!(sizes, [8.0, 10.0, 12.0]);
    let integers = motes(&[
        "search",
        "life",
        "--searcher",
        "random",
        "--objective",
        "density:max",
        "--param-range",
        "size=8:12",
        "--ticks",
        "2",
        "--budget",
        "6",
    ])?;
    assert!(rows(&integers)?.iter().all(|row| {
        at(row, "/parameters/size").as_f64().is_some_and(|size| (8.0..=12.0).contains(&size))
    }));
    Ok(())
}

const MORRIS: [&str; 13] = [
    "analyse",
    "life",
    "--method",
    "morris",
    "--objective",
    "density",
    "--param-range",
    "density=0.1:0.6",
    "--param-range",
    "size=8:12",
    "--samples",
    "4",
    "--ticks",
];

#[test]
fn analyse_prints_indices_for_both_methods() -> TestResult {
    let mut arguments = MORRIS.to_vec();
    arguments.push("5");
    let morris = motes(&arguments)?;
    let value = json(&morris)?;
    assert_eq!(at(&value, "/method"), "morris");
    assert_eq!(at(&value, "/metric"), "density");
    assert_eq!(at(&value, "/parameters/0/name"), "density");
    assert_eq!(at(&value, "/parameters/1/name"), "size");
    assert_eq!(at(&value, "/parameters").as_array().map(Vec::len), Some(2));
    assert!(at(&value, "/parameters/0/mu_star").is_f64());
    assert_eq!(at(&value, "/parameters/0/effects").as_array().map(Vec::len), Some(4));
    arguments.extend(["--jobs", "3"]);
    assert_eq!(morris, motes(&arguments)?);
    let sobol = json(&motes(&[
        "analyse",
        "life",
        "--method",
        "sobol",
        "--objective",
        "density",
        "--param-range",
        "density=0.1:0.6",
        "--param-range",
        "size=8:12",
        "--samples",
        "8",
        "--ticks",
        "5",
    ])?)?;
    assert_eq!(at(&sobol, "/method"), "sobol");
    assert!(at(&sobol, "/parameters/0/first_order/value").is_f64());
    assert_eq!(at(&sobol, "/parameters/1/total/interval").as_array().map(Vec::len), Some(2));
    Ok(())
}

#[test]
fn link_prints_a_fragment_or_a_whole_url() -> TestResult {
    let fragment = motes(&["link", "life", "--seed", "7", "--tick", "50"])?;
    assert!(fragment.starts_with("#/run/3.eyJt"), "{fragment}");
    let url = motes(&[
        "link",
        "life",
        "--seed",
        "7",
        "--tick",
        "50",
        "--base-url",
        "https://mearman.github.io/motes/",
    ])?;
    assert_eq!(url, format!("https://mearman.github.io/motes/{fragment}"));
    Ok(())
}

type ErrorCase = (Vec<&'static str>, i32, &'static str);

fn assert_errors(cases: Vec<ErrorCase>) -> TestResult {
    for (arguments, status, message) in cases {
        let stderr = motes_fails(&arguments, status)?;
        assert!(stderr.contains(message), "{arguments:?}: {stderr}");
        // No command at all is answered with the help.
        if arguments.is_empty() {
            continue;
        }
        assert!(stderr.starts_with("motes: "), "{arguments:?}: {stderr}");
        // A mistake in the flags themselves is followed by how to write the command.
        if !stderr.contains("For more information") {
            assert_eq!(stderr.trim_end().lines().count(), 1, "{arguments:?}: {stderr}");
        }
    }
    Ok(())
}

#[test]
fn run_errors_are_one_line_on_standard_error_with_a_status() -> TestResult {
    assert_errors(vec![
        (vec!["run", "nope"], 2, "no model has the id nope"),
        (vec!["run", "life", "--param", "bogus=1"], 2, "life has no parameter bogus"),
        (
            vec!["run", "life", "--param", "size=7"],
            2,
            "--param size=7: life.size: 7 is outside [8, 256]",
        ),
        (
            vec!["run", "life", "--param", "size=9999"],
            2,
            "--param size=9999: life.size: 9999 is outside [8, 256]",
        ),
        (vec!["run", "life", "--param", "size=9.5"], 2, "integer"),
        (vec!["run", "life", "--param", "size"], 2, "NAME=VALUE"),
        (
            vec!["run", "life", "--param", "size=abc"],
            2,
            "--param size=abc: \"abc\" is not a finite number",
        ),
        (vec!["run", "life", "--param", "size=9", "--param", "size=10"], 2, "twice"),
        (vec!["run", "life", "--metrics-every", "0"], 2, "at least 1"),
        (vec!["run", "life", "--tier", "1"], 2, "--tier 1"),
        (vec!["run", "heavens-river", "--tier", "3"], 2, "--tier 3"),
        (vec!["run", "life", "--segment", "0"], 2, "--segment"),
        (
            vec!["run", "heavens-river", "--segment", "1800000"],
            2,
            "--segment 1800000: segment 1800000 out of range",
        ),
        (vec!["run", "life", "--resume", "missing.bin"], 1, "missing.bin"),
    ])
}

#[test]
fn searcher_settings_the_library_refuses_are_usage_errors() -> TestResult {
    let tuned = |searcher: &'static str, extra: &[&'static str]| -> Vec<&'static str> {
        let mut arguments = vec![
            "search",
            "life",
            "--searcher",
            searcher,
            "--objective",
            "density:max",
            "--param-range",
            "density=0.1:0.6",
            "--budget",
            "8",
        ];
        arguments.extend(extra);
        arguments
    };
    assert_errors(vec![
        (tuned("genetic", &["--population", "1"]), 2, "--population 1: "),
        (
            tuned("annealing", &["--initial-temperature", "0.1", "--final-temperature", "1"]),
            2,
            "--initial-temperature 0.1 --final-temperature 1: temperatures",
        ),
        (tuned("grid", &["--levels", "0"]), 2, "--levels 0: "),
    ])
}

#[test]
fn search_errors_are_one_line_on_standard_error_with_a_status() -> TestResult {
    const R: [&str; 8] = [
        "search",
        "life",
        "--searcher",
        "random",
        "--objective",
        "density:max",
        "--param-range",
        "density=0.1:0.6",
    ];
    let with = |extra: &[&'static str]| -> Vec<&'static str> { [&R[..], extra].concat() };
    assert_errors(vec![
        (
            vec![
                "search",
                "life",
                "--searcher",
                "random",
                "--objective",
                "density:max",
                "--budget",
                "4",
            ],
            2,
            "--param-range",
        ),
        (with(&["--budget", "4", "--objective", "nonsense:max"]), 2, "reports no metric nonsense"),
        (
            vec![
                "search",
                "life",
                "--searcher",
                "random",
                "--objective",
                "density:max",
                "--param-range",
                "size=8:900",
                "--budget",
                "4",
            ],
            2,
            "outside",
        ),
        (with(&["--budget", "4", "--shard", "0/3"]), 2, "1 <= i <= n"),
        (with(&["--budget", "4", "--shard", "4/3"]), 2, "1 <= i <= n"),
        (with(&["--budget", "4", "--replicates", "5"]), 2, "cannot pay for one candidate"),
        (
            vec![
                "search",
                "life",
                "--searcher",
                "genetic",
                "--objective",
                "density:max",
                "--objective",
                "alive:min",
                "--param-range",
                "density=0.1:0.6",
                "--budget",
                "4",
            ],
            2,
            "one objective",
        ),
        (
            vec![
                "analyse",
                "life",
                "--method",
                "morris",
                "--objective",
                "density",
                "--param-range",
                "density=0.1:0.6",
                "--jobs",
                "0",
            ],
            2,
            "--jobs",
        ),
        (vec!["search", "life", "--searcher", "bogus"], 2, "invalid value"),
        (vec![], 2, "Usage"),
        (vec!["--nonsense"], 2, "unexpected argument"),
    ])
}

/// The arguments of a small analysis of the Life model by one method, which a shard count splits.
fn analyse_args<'a>(method: &'a str, samples: &'a str, extra: &[&'a str]) -> Vec<&'a str> {
    let mut arguments = vec![
        "analyse",
        "life",
        "--method",
        method,
        "--objective",
        "density",
        "--param-range",
        "density=0.1:0.6",
        "--param-range",
        "size=8:12",
        "--samples",
        samples,
        "--ticks",
        "5",
        "--replicates",
        "2",
    ];
    arguments.extend(extra);
    arguments
}

#[test]
fn analyse_shards_merge_into_the_unsharded_analysis_for_both_methods() -> TestResult {
    for method in ["morris", "sobol"] {
        let directory = scratch(&format!("analyse-shards-{method}"))?;
        let arguments = analyse_args(method, "4", &[]);
        let whole = motes_ok_in(&directory, &arguments)?;
        assert_eq!(whole.lines().count(), 1, "{method}");
        for count in [2_u64, 3, 7] {
            let mut names = Vec::new();
            for number in 1..=count {
                let name = format!("shard-{count}-{number}.jsonl");
                let shard = format!("{number}/{count}");
                let mut sharded = arguments.clone();
                sharded.extend(["--shard", &shard, "--out", &name]);
                assert_eq!(motes_ok_in(&directory, &sharded)?, "", "{method} {shard}");
                let text = read(&directory, &name)?;
                let lines = rows(&text)?;
                assert!(lines.len() > 1, "{method} {shard} holds a header and its runs");
                assert!(lines.iter().skip(1).all(|row| {
                    at(row, "/index").as_u64().is_some_and(|index| index % count == number - 1)
                }));
                names.push(name);
            }
            // The order the shards are named in does not matter.
            names.reverse();
            let mut merge = vec!["analyse", "merge"];
            merge.extend(names.iter().map(String::as_str));
            assert_eq!(motes_ok_in(&directory, &merge)?, whole, "{method} in {count} shards");
            let merged = format!("merged-{method}-{count}.json");
            merge.extend(["--out", &merged]);
            assert_eq!(motes_ok_in(&directory, &merge)?, "");
            assert_eq!(read(&directory, &merged)?, whole, "{method} in {count} shards");
        }
    }
    Ok(())
}

#[test]
fn analyse_merge_refuses_a_gap_a_duplicate_a_missing_tail_and_mixed_analyses() -> TestResult {
    let directory = scratch("analyse-merge-errors")?;
    let arguments = analyse_args("morris", "4", &[]);
    for (number, shard) in [(1, "1/2"), (2, "2/2")] {
        let name = format!("half-{number}.jsonl");
        let mut sharded = arguments.clone();
        sharded.extend(["--shard", shard, "--out", &name]);
        motes_ok_in(&directory, &sharded)?;
    }
    let first = read(&directory, "half-1.jsonl")?;
    let second = read(&directory, "half-2.jsonl")?;
    let header = first.lines().next().ok_or("no header")?;
    let runs = |text: &str| -> Vec<String> { text.lines().skip(1).map(str::to_owned).collect() };
    let keep = |name: &str, lines: Vec<String>| -> TestResult {
        let mut text = format!("{header}\n");
        text.push_str(&jsonl(lines.iter().map(String::as_str)));
        write(&directory, name, &text)
    };
    let failure = |arguments: &[&str]| -> TestResult<String> {
        let run = motes_in(&directory, arguments)?;
        assert_eq!(run.status, Some(1), "{arguments:?}");
        assert_eq!(run.stdout, "");
        assert!(
            run.stderr.starts_with("motes: ") && run.stderr.trim_end().lines().count() == 1,
            "{}",
            run.stderr
        );
        Ok(run.stderr)
    };
    assert!(
        failure(&["analyse", "merge", "half-1.jsonl"])?
            .contains("gap: the records from index 1 to 1 are missing")
    );
    let mut repeated = runs(&first);
    repeated.extend(runs(&second));
    repeated.push(runs(&first).first().cloned().ok_or("no runs")?);
    keep("repeated.jsonl", repeated)?;
    assert!(
        failure(&["analyse", "merge", "repeated.jsonl"])?.contains("duplicate record: index 0")
    );
    let mut short = runs(&first);
    short.extend(runs(&second));
    short.pop();
    keep("short.jsonl", short)?;
    assert!(
        failure(&["analyse", "merge", "short.jsonl"])?
            .contains("gap: the records from index 23 to 23 are missing")
    );
    let mut other = analyse_args("morris", "4", &["--seed", "2", "--shard", "2/2"]);
    other.extend(["--out", "other.jsonl"]);
    motes_ok_in(&directory, &other)?;
    assert!(
        failure(&["analyse", "merge", "half-1.jsonl", "other.jsonl"])?
            .contains("other.jsonl: not the analysis of half-1.jsonl")
    );
    assert!(failure(&["analyse", "merge", "missing.jsonl"])?.contains("missing.jsonl"));
    write(&directory, "empty.jsonl", "")?;
    assert!(failure(&["analyse", "merge", "empty.jsonl"])?.contains("empty.jsonl: no header"));
    write(&directory, "bad.jsonl", "not json\n")?;
    assert!(failure(&["analyse", "merge", "bad.jsonl"])?.contains("bad.jsonl: line 1"));
    Ok(())
}

#[test]
fn analyse_errors_are_usage_errors() -> TestResult {
    let base = |extra: &[&'static str]| -> Vec<&'static str> {
        let mut arguments = vec![
            "analyse",
            "life",
            "--method",
            "morris",
            "--objective",
            "density",
            "--param-range",
            "density=0.1:0.6",
        ];
        arguments.extend(extra);
        arguments
    };
    assert_errors(vec![
        (base(&["--levels", "3"]), 2, "even"),
        (base(&["--samples", "1"]), 2, "at least 2"),
        (base(&["--replicates", "0"]), 2, "--replicates"),
        (base(&["--shard", "0/3"]), 2, "1 <= i <= n"),
        (base(&["--shard", "4/3"]), 2, "1 <= i <= n"),
    ])
}

#[test]
fn merge_refuses_a_gap_a_duplicate_and_a_missing_tail() -> TestResult {
    let directory = scratch("merge-errors")?;
    let whole = motes_ok_in(&directory, &search_args("random", "12", &["--replicates", "2"]))?;
    let lines: Vec<&str> = whole.lines().collect();
    let keep = |name: &str, indices: &[usize]| -> TestResult {
        let text = jsonl(indices.iter().filter_map(|index| lines.get(*index)).copied());
        write(&directory, name, &text)
    };
    let evens: Vec<usize> = (0..12).step_by(2).collect();
    let odds: Vec<usize> = (1..12).step_by(2).collect();
    keep("a.jsonl", &evens)?;
    keep("b.jsonl", &odds)?;
    assert_eq!(motes_ok_in(&directory, &["search", "merge", "a.jsonl", "b.jsonl"])?, whole);
    let failure = |arguments: &[&str]| -> TestResult<String> {
        let run = motes_in(&directory, arguments)?;
        assert_eq!(run.status, Some(1), "{arguments:?}");
        assert_eq!(run.stdout, "");
        assert!(
            run.stderr.starts_with("motes: ") && run.stderr.trim_end().lines().count() == 1,
            "{}",
            run.stderr
        );
        Ok(run.stderr)
    };
    assert!(
        failure(&["search", "merge", "a.jsonl"])?
            .contains("gap: the records from index 1 to 1 are missing")
    );
    keep("c.jsonl", &[0, 1, 1, 2])?;
    assert!(failure(&["search", "merge", "c.jsonl"])?.contains("duplicate record: index 1"));
    keep("d.jsonl", &[0, 1, 2])?;
    assert!(
        failure(&["search", "merge", "d.jsonl"])?
            .contains("last candidate has 1 of its 2 replicates")
    );
    keep("e.jsonl", &[0, 1, 2, 3])?;
    assert!(
        failure(&["search", "merge", "e.jsonl", "--expect", "12"])?
            .contains("expected 12 records but found 4")
    );
    assert!(failure(&["search", "merge", "missing.jsonl"])?.contains("missing.jsonl"));
    write(&directory, "f.jsonl", "not json\n")?;
    assert!(failure(&["search", "merge", "f.jsonl"])?.contains("f.jsonl: line 1"));
    Ok(())
}

#[test]
fn help_describes_every_command_with_examples() -> TestResult {
    let commands: [&[&str]; 10] = [
        &["--help"],
        &["run", "--help"],
        &["search", "--help"],
        &["search", "merge", "--help"],
        &["analyse", "--help"],
        &["analyse", "merge", "--help"],
        &["link", "--help"],
        &["digest", "--help"],
        &["models", "list", "--help"],
        &["models", "show", "--help"],
    ];
    for command in commands {
        let help = motes(command)?;
        assert!(help.contains("Examples:"), "{command:?}");
        assert!(help.contains("motes "), "{command:?}");
    }
    assert!(motes(&["search", "--help"])?.contains("Sharding:"));
    assert!(motes(&["analyse", "--help"])?.contains("Sharding:"));
    Ok(())
}

#[test]
fn the_help_subcommands_print_help_and_succeed() -> TestResult {
    let help = motes(&["help", "--help"])?;
    // The binary is `motes.exe` on Windows, so the usage line is matched after the program name.
    assert!(help.contains(" help ") && help.contains("Usage:"), "{help}");
    let help = motes(&["models", "help", "--help"])?;
    assert!(help.contains(" models help ") && help.contains("Usage:"), "{help}");
    assert!(motes(&["help"])?.contains("Examples:"));
    assert!(motes(&["help", "run"])?.contains("--metrics-every"));
    assert!(motes(&["models", "help", "show"])?.contains(" models show "));
    assert!(motes_fails(&["help", "nosuch"], 2)?.contains("no command named `nosuch`"));
    Ok(())
}

#[test]
fn heavens_river_canonical_run_tier_and_segment_projections_are_pure_and_bounded() -> TestResult {
    let show = json(&motes(&["models", "show", "heavens-river", "--json"])?)?;
    assert_eq!(at(&show, "/tiers"), 3);

    let tier_only = json(&motes(&["run", "heavens-river", "--ticks", "20", "--tier", "1"])?)?;
    assert_eq!(at(&tier_only, "/tick"), 20);
    assert_eq!(at(&tier_only, "/tierSpace/tier"), 1);
    assert_eq!(at(&tier_only, "/tierSpace/cellCount"), 1_800_000);
    assert_eq!(at(&tier_only, "/tierSpace/axisSizes"), serde_json::json!([1_800_000, 1, 1]));
    assert_eq!(at(&tier_only, "/tierSpace/spaceKind/kind"), "topopolis");
    assert_eq!(at(&tier_only, "/segmentFrame"), Value::Null);

    let directory = scratch("heavens-river-purity")?;
    let plain_out = motes_ok_in(
        &directory,
        &["run", "heavens-river", "--ticks", "20", "--snapshot", "plain.bin"],
    )?;
    let projected_out = motes_ok_in(
        &directory,
        &[
            "run",
            "heavens-river",
            "--ticks",
            "20",
            "--tier",
            "1",
            "--segment",
            "900000",
            "--snapshot",
            "projected.bin",
        ],
    )?;
    assert_eq!(
        std::fs::read(directory.join("plain.bin"))?,
        std::fs::read(directory.join("projected.bin"))?,
        "segment projection must not mutate snapshots"
    );
    let plain = json(last_line(&plain_out)?)?;
    let projected = json(last_line(&projected_out)?)?;
    assert_eq!(at(&projected, "/tick"), 20);
    assert_eq!(at(&projected, "/metrics"), at(&plain, "/metrics"));
    assert_eq!(at(&projected, "/tierSpace"), Value::Null);
    assert_eq!(at(&projected, "/segmentFrame/segment"), 900_000);
    assert_eq!(at(&projected, "/segmentFrame/strand"), 1);
    assert_eq!(at(&projected, "/segmentFrame/isFocused"), true);
    let values_value = at(&projected, "/segmentFrame/values");
    let values = values_value.as_array().ok_or("segment values")?;
    assert_eq!(values.len(), 8 * 16 * 3);
    assert!(values.iter().all(|entry| entry.as_f64().is_some_and(f64::is_finite)));

    let unfocused =
        json(&motes(&["run", "heavens-river", "--ticks", "20", "--segment", "1234567"])?)?;
    assert_eq!(at(&unfocused, "/segmentFrame/segment"), 1_234_567);
    assert_eq!(at(&unfocused, "/segmentFrame/isFocused"), false);

    let streamed = rows(&motes(&[
        "run",
        "heavens-river",
        "--ticks",
        "10",
        "--metrics-every",
        "5",
        "--tier",
        "1",
        "--segment",
        "900000",
    ])?)?;
    assert_eq!(streamed.len(), 2);
    let first = streamed.first().ok_or("first line")?;
    let second = streamed.get(1).ok_or("second line")?;
    assert_eq!(at(first, "/tick"), 5);
    assert_eq!(at(first, "/segmentFrame"), Value::Null);
    assert_eq!(at(second, "/tick"), 10);
    assert_eq!(at(second, "/segmentFrame/segment"), 900_000);
    Ok(())
}

#[test]
fn heavens_river_link_and_digest_work_on_canonical_world() -> TestResult {
    let link = motes(&["link", "heavens-river"])?;
    assert!(link.starts_with("#/run/3."), "{link}");
    let first = motes(&["digest", "heavens-river", "--ticks", "10"])?;
    assert_eq!(first.trim_end().len(), 16);
    assert_eq!(first, motes(&["digest", "heavens-river", "--ticks", "10"])?);
    assert_ne!(first, motes(&["digest", "heavens-river", "--seed", "2", "--ticks", "10"])?);
    Ok(())
}

#[test]
fn a_range_the_model_or_library_refuses_names_its_flag() -> TestResult {
    let ranged = |range: &'static str| -> Vec<&'static str> {
        vec![
            "search",
            "life",
            "--searcher",
            "random",
            "--objective",
            "density:max",
            "--budget",
            "4",
            "--param-range",
            range,
        ]
    };
    assert_errors(vec![
        (ranged("size=8:900"), 2, "--param-range size=8:900: life.size: 900 is outside [8, 256]"),
        (ranged("density=0.6:0.1"), 2, "--param-range density=0.6:0.1: "),
    ])
}

#[test]
fn a_file_that_exists_is_replaced_only_with_force_which_says_so_on_standard_error() -> TestResult {
    let directory = scratch("replaced")?;
    let log = [
        "search",
        "life",
        "--searcher",
        "random",
        "--objective",
        "density:max",
        "--param-range",
        "density=0.1:0.6",
        "--param",
        "size=8",
        "--ticks",
        "2",
        "--budget",
        "2",
        "--out",
        "log.jsonl",
        "--csv",
        "log.csv",
    ];
    let run = ["run", "life", "--ticks", "2", "--snapshot", "world.bin"];
    let merge = ["search", "merge", "log.jsonl", "--out", "merged.jsonl"];
    let analyse = [
        "analyse",
        "life",
        "--method",
        "morris",
        "--objective",
        "density",
        "--param-range",
        "density=0.1:0.6",
        "--samples",
        "2",
        "--ticks",
        "2",
        "--out",
        "indices.json",
    ];
    let shard = |shard: &'static str, out: &'static str| {
        let whole = analyse.iter().take(analyse.len() - 1).copied();
        whole.chain([out, "--shard", shard]).collect::<Vec<_>>()
    };
    for (arguments, files) in [
        (log.to_vec(), &["log.csv", "log.jsonl"][..]),
        (run.to_vec(), &["world.bin"][..]),
        (merge.to_vec(), &["merged.jsonl"][..]),
        (analyse.to_vec(), &["indices.json"][..]),
        (shard("1/2", "one.jsonl"), &["one.jsonl"][..]),
        (shard("2/2", "two.jsonl"), &["two.jsonl"][..]),
        (
            vec!["analyse", "merge", "one.jsonl", "two.jsonl", "--out", "whole.json"],
            &["whole.json"][..],
        ),
    ] {
        // Only a search says anything before it runs.
        let starting = if arguments == log {
            rows_go_to("log.jsonl") + &csv_rows_go_to("log.csv")
        } else {
            String::new()
        };
        let first = motes_in(&directory, &arguments)?;
        assert_eq!((first.status, &first.stderr), (Some(0), &starting), "{arguments:?}");
        for file in files {
            let kept = std::fs::read(directory.join(file))?;
            let refused = motes_in(&directory, &arguments)?;
            assert_eq!((refused.status, refused.stdout.as_str()), (Some(2), ""), "{arguments:?}");
            assert!(
                refused.stderr.ends_with(": the file exists, and only --force replaces it\n"),
                "{arguments:?}: {}",
                refused.stderr
            );
            assert_eq!(std::fs::read(directory.join(file))?, kept, "{arguments:?}: {file}");
        }
        let again = motes_in(&directory, &[&arguments[..], &["--force"]].concat())?;
        let replaced = files.iter().map(|file| ["motes: replaced ", file, "\n"].concat());
        let said: String = std::iter::once(starting).chain(replaced).collect();
        assert_eq!((again.status, again.stderr), (Some(0), said), "{arguments:?}");
    }
    Ok(())
}

#[test]
fn a_command_that_cannot_keep_its_files_is_refused_before_it_runs() -> TestResult {
    let directory = scratch("kept")?;
    std::fs::write(directory.join("log.csv"), "written by hand")?;
    let search = |files: &[&'static str]| {
        let flags = "search life --searcher random --objective density:max --param-range density=0.1:0.6 --param size=8 --ticks 2 --budget 4 --jobs 1";
        motes_in(&directory, &flags.split(' ').chain(files.iter().copied()).collect::<Vec<_>>())
    };
    for (files, message) in [
        (
            &["--out", "log.jsonl", "--csv", "log.csv"][..],
            "motes: --csv log.csv: the file exists, and only --force replaces it\n",
        ),
        (&["--out", "same", "--csv", "./same"][..], "motes: --out and --csv both write ./same\n"),
        (
            &["--out", "same", "--csv", "same", "--force"][..],
            "motes: --out and --csv both write same\n",
        ),
    ] {
        let refused = search(files)?;
        assert_eq!((refused.status, refused.stderr.as_str()), (Some(2), message), "{files:?}");
        // A search writes its log once it has run, so one that had run would have left it.
        let left = std::fs::read_dir(&directory)?
            .map(|entry| entry.map(|entry| entry.file_name()))
            .collect::<Result<Vec<_>, _>>()?;
        assert_eq!(left, ["log.csv"], "{files:?}");
    }
    Ok(())
}

#[cfg(unix)]
#[test]
fn a_device_is_written_without_force() -> TestResult {
    motes(&["run", "life", "--ticks", "1", "--snapshot", "/dev/null"])?;
    Ok(())
}

#[test]
fn a_searcher_and_a_direction_are_accepted_under_the_bindings_names() -> TestResult {
    let search = |searcher: &'static str, objective: &'static str| {
        motes(&[
            "search",
            "life",
            "--searcher",
            searcher,
            "--objective",
            objective,
            "--param-range",
            "density=0.1:0.6",
            "--param",
            "size=8",
            "--ticks",
            "2",
            "--budget",
            "4",
        ])
    };
    assert_eq!(search("latin-hypercube", "density:minimise")?, search("lhs", "density:min")?);
    assert_eq!(search("latin-hypercube", "density:maximise")?, search("lhs", "density:max")?);
    Ok(())
}

#[test]
fn the_help_of_a_command_that_merges_points_to_the_help_of_merge() -> TestResult {
    for command in ["search", "analyse"] {
        let help = motes(&[command, "--help"])?;
        let pointer = format!("`motes {command} merge --help`");
        assert!(help.contains(&pointer), "{help}");
    }
    Ok(())
}

#[test]
fn a_direction_that_is_none_is_refused_with_every_spelling_of_the_two() -> TestResult {
    let spellings = ["min", "minimise", "max", "maximise"];
    let help = motes(&["search", "--help"])?;
    for objective in ["density:minimize", "density:", "density"] {
        let refused = motes_fails(
            &["search", "life", "--searcher", "random", "--objective", objective, "--budget", "1"],
            2,
        )?;
        for text in [option_help(&help, "--objective")?, refused.as_str()] {
            let words: Vec<&str> =
                text.split(|letter: char| !letter.is_ascii_alphanumeric()).collect();
            for spelling in spellings {
                assert!(words.contains(&spelling), "{objective}, {spelling}: {text}");
            }
        }
    }
    Ok(())
}

#[test]
fn a_searcher_is_listed_under_every_name_it_is_accepted_by() -> TestResult {
    let help = motes(&["search", "--help"])?;
    let refused = motes_fails(
        &["search", "life", "--searcher", "none", "--objective", "density:min", "--budget", "1"],
        2,
    )?;
    for name in ["lhs", "latin-hypercube"] {
        assert!(option_help(&help, "--searcher")?.contains(name), "{name}: {help}");
        assert!(refused.contains(name), "{name}: {refused}");
    }
    Ok(())
}

#[test]
fn the_help_of_every_file_a_command_writes_says_what_replaces_one() -> TestResult {
    for (command, options) in [
        (&["run"][..], &["--snapshot"][..]),
        (&["search"][..], &["--out", "--csv"][..]),
        (&["search", "merge"][..], &["--out"][..]),
        (&["analyse"][..], &["--out"][..]),
        (&["analyse", "merge"][..], &["--out"][..]),
    ] {
        let help = motes(&[command, &["--help"]].concat())?;
        for option in options {
            let text = option_help(&help, option)?;
            assert!(
                text.contains("refused unless --force is given"),
                "{command:?} {option}: {text}"
            );
        }
    }
    Ok(())
}

/// What a command's help says of one of its options, from the line that names it to the next option's; an error for an option it does not list.
fn option_help<'a>(help: &'a str, option: &str) -> Result<&'a str, String> {
    let (_, from) = help
        .split_once(&format!("      {option} <"))
        .ok_or_else(|| format!("the help has no {option}: {help}"))?;
    Ok(from.find("\n      --").map_or(from, |end| from.split_at(end).0))
}

const CHECK: &str = r#"{"model":"life","behaviour":"Some cells live on.","cases":[{"name":"lives","values":{"size":16},"ticks":40,"observe":{"from":10,"every":10},"criteria":[{"metric":"alive.max","atLeast":1}],"seed":1,"replicates":2},{"name":"empty","values":{"size":16,"density":0},"ticks":5,"criteria":[{"metric":"alive","atMost":0}],"seed":1,"replicates":1}]}"#;

#[test]
fn check_reports_every_point_and_fails_when_one_misses_a_criterion() -> TestResult {
    let directory = scratch("check")?;
    write(&directory, "life.json", CHECK)?;
    let whole = motes_ok_in(&directory, &["check", "life.json"])?;
    let lines = rows(&whole)?;
    assert_eq!(lines.len(), 2);
    for (line, name) in lines.iter().zip(["lives", "empty"]) {
        assert_eq!(at(line, "/model"), "life");
        assert_eq!(at(line, "/case"), name);
        assert_eq!(at(line, "/passed"), true);
        assert_eq!(at(line, "/moved"), serde_json::json!({}));
    }
    assert_eq!(at(lines.first().ok_or("no line")?, "/criteria/0/held"), 2);
    let stepped = motes_ok_in(
        &directory,
        &["check", "life.json", "--case", "lives", "--perturb", "0.1", "--jobs", "3"],
    )?;
    assert_eq!(rows(&stepped)?.len(), 5, "the values and two steps along each parameter");
    let failed = motes_in(&directory, &["check", "life.json", "--param", "density=0"])?;
    assert_eq!(failed.status, Some(1));
    assert_eq!(failed.stderr, "motes: 1 of 2 points failed their criteria\n");
    assert_eq!(rows(&failed.stdout)?.len(), 2);
    Ok(())
}

#[test]
fn check_errors_name_the_file_the_case_or_the_flag() -> TestResult {
    let directory = scratch("check-errors")?;
    write(&directory, "life.json", CHECK)?;
    write(&directory, "metric.json", &CHECK.replace("alive.max", "alive.most"))?;
    write(&directory, "late.json", &CHECK.replace("\"from\":10", "\"from\":41"))?;
    write(&directory, "broken.json", "{")?;
    for (arguments, status, said) in [
        (&["check", "life.json", "--case", "none"][..], 2, "no case has that name"),
        (&["check", "metric.json"][..], 2, "life reports no metric alive.most"),
        (&["check", "late.json"][..], 1, "late.json: lives: "),
        (&["check", "broken.json"][..], 1, "broken.json: "),
        (&["check", "absent.json"][..], 1, "absent.json: "),
        (&["check", "life.json", "--param", "speed=1"][..], 2, "life has no parameter speed"),
    ] {
        let run = motes_in(&directory, arguments)?;
        assert_eq!(run.status, Some(status), "{arguments:?}: {}", run.stderr);
        assert!(run.stderr.contains(said), "{arguments:?}: {}", run.stderr);
    }
    Ok(())
}

#[test]
fn a_search_observes_its_runs_and_bounds_their_worst() -> TestResult {
    let base = [
        "search",
        "life",
        "--searcher",
        "grid",
        "--objective",
        "alive.min:max",
        "--param-range",
        "density=0:0.4",
        "--param",
        "size=16",
        "--ticks",
        "20",
        "--budget",
        "6",
        "--replicates",
        "2",
    ];
    let log =
        rows(&motes(&[&base[..], &["--observe", "10:5", "--bound", "alive.min=1"]].concat())?)?;
    assert_eq!(log.len(), 6);
    for row in &log {
        let read = |name: &str| at(row, &format!("/metrics/{name}")).as_f64();
        assert!(read("alive.min") <= read("alive.mean") && read("alive.mean") <= read("alive.max"));
        assert!(read("alive").is_some());
    }
    assert_eq!(at(log.first().ok_or("no row")?, "/metrics/alive.max"), 0.0);
    for (more, said) in [
        (&[][..], "life reports no metric alive.min"),
        (&["--observe", "21:5"][..], "--observe: a run of 20 ticks"),
        (&["--observe", "5"][..], "is not FROM:EVERY"),
        (&["--observe", "5:0"][..], "is not FROM:EVERY"),
        (&["--observe", "10:5", "--bound", "alive=1"][..], "no --objective names alive"),
        (&["--observe", "10:5", "--bound", "alive.min"][..], "is not METRIC=VALUE"),
        (
            &["--observe", "10:5", "--bound", "alive.min=1", "--bound", "alive.min=2"][..],
            "--bound alive.min is given twice",
        ),
    ] {
        let refused = motes_fails(&[&base[..], more].concat(), 2)?;
        assert!(refused.contains(said), "{more:?}: {refused}");
    }
    Ok(())
}

#[test]
fn an_adaptive_search_follows_the_worst_replicate_when_told_to() -> TestResult {
    let search = |aggregate: &str| {
        motes(&[
            "search",
            "life",
            "--searcher",
            "genetic",
            "--objective",
            "alive:max",
            "--param-range",
            "density=0.05:0.9",
            "--param",
            "size=8",
            "--ticks",
            "10",
            "--budget",
            "48",
            "--population",
            "4",
            "--replicates",
            "3",
            "--aggregate",
            aggregate,
        ])
    };
    assert_ne!(search("mean")?, search("worst")?);
    Ok(())
}

#[test]
fn an_analysis_takes_a_statistic_of_an_observed_run_and_its_shards_keep_the_window() -> TestResult {
    let directory = scratch("analyse-observe")?;
    let base = [
        "analyse",
        "life",
        "--method",
        "morris",
        "--objective",
        "alive.mean",
        "--param-range",
        "density=0.1:0.6",
        "--param",
        "size=8",
        "--samples",
        "3",
        "--ticks",
        "10",
    ];
    let whole = motes_ok_in(&directory, &[&base[..], &["--observe", "2:2"]].concat())?;
    assert_eq!(at(&json(&whole)?, "/observe"), serde_json::json!({"from": 2, "every": 2}));
    let shard = |index: &str, every: &str| {
        // Forced, as the second shard is written again with another window.
        let own = format!("{index}/2");
        let flags = ["--observe", every, "--shard", &own, "--out", index, "--force"];
        motes_ok_in(&directory, &[&base[..], &flags].concat())
    };
    shard("1", "2:2")?;
    shard("2", "2:2")?;
    assert_eq!(motes_ok_in(&directory, &["analyse", "merge", "1", "2"])?, whole);
    shard("2", "2:4")?;
    let mixed = motes_in(&directory, &["analyse", "merge", "1", "2"])?;
    assert_eq!(mixed.status, Some(1));
    assert!(mixed.stderr.contains("not the analysis of"), "{}", mixed.stderr);
    Ok(())
}
