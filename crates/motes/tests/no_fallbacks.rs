//! Guards the rule that an absent value is an error or an `Option` handled in the open, never a fallback.
//!
//! Clippy's `disallowed-methods` (see `clippy.toml`) bans `Option::unwrap_or_else` and every `Result::unwrap_or*`. It cannot ban the rest outright: `Option::unwrap_or_default` appears in the code `wasm_bindgen` generates, and `Option::unwrap_or` is demanded by the repository's own lints (`manual_unwrap_or`, `option_if_let_else`, `useless_let_if_seq`) for the documented default of an optional parameter. What this test forbids over every Rust source of the workspace is `unwrap_or_default` written anywhere, and `unwrap_or` on the result of a call (a lookup, a conversion, a parse, a `?`), which is exactly how `.get(index).copied().unwrap_or(0.0)` hides a missing element.

use std::fs;
use std::path::{Path, PathBuf};

type TestResult = Result<(), Box<dyn std::error::Error>>;

/// The method name, assembled so that this file does not match its own rule.
const METHOD: &str = concat!("unwrap", "_or(");
const DEFAULT_METHOD: &str = concat!("unwrap", "_or_default");

fn sources(directory: &Path, found: &mut Vec<PathBuf>) -> TestResult {
    for entry in fs::read_dir(directory)? {
        let path = entry?.path();
        if path.is_dir() {
            if path.file_name().is_some_and(|name| name != "target") {
                sources(&path, found)?;
            }
        } else if path.extension().is_some_and(|extension| extension == "rs") {
            found.push(path);
        }
    }
    Ok(())
}

/// The lines on which `unwrap_or_default` is written, or `unwrap_or` is called on the result of a call, an index or a `?`, whatever the line breaks of the method chain.
fn violations(text: &str) -> Vec<usize> {
    let mut lines = Vec::new();
    for (position, _) in text.match_indices(DEFAULT_METHOD) {
        let (before, _) = text.split_at(position);
        lines.push(before.matches('\n').count() + 1);
    }
    for (position, _) in text.match_indices(METHOD) {
        let (before, _) = text.split_at(position);
        let Some(receiver) = before.trim_end().strip_suffix('.') else {
            continue;
        };
        let receiver_end = receiver.trim_end();
        if matches!(receiver_end.chars().next_back(), Some(')' | ']' | '?')) {
            lines.push(before.matches('\n').count() + 1);
        }
    }
    lines
}

#[test]
fn no_source_defaults_the_result_of_a_call() -> TestResult {
    let crates = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let mut files = Vec::new();
    sources(&crates, &mut files)?;
    let own = Path::new(file!()).file_name();
    let mut found = Vec::new();
    for file in files.iter().filter(|file| file.file_name() != own) {
        for line in violations(&fs::read_to_string(file)?) {
            found.push(format!("{}:{line}", file.display()));
        }
    }
    assert!(
        found.is_empty(),
        "a fallback on the result of a call hides an absent value; return an error or handle the Option in the open: {found:#?}"
    );
    Ok(())
}

#[test]
fn the_rule_recognises_the_shapes_it_forbids() {
    let lookup = format!("let x = values.get(i).copied().{METHOD}0.0);");
    let broken = format!("let x = values\n    .first()\n    .copied()\n    .{METHOD}0.0);");
    let question = format!("let cell = mote.cell()?.{METHOD}0);");
    let indexed = format!("let x = table[i].{METHOD}0);");
    let named = format!("let x = options.depth.{METHOD}DEFAULT);");
    assert_eq!(violations(&lookup), [1]);
    assert_eq!(violations(&broken), [4]);
    assert_eq!(violations(&question), [1]);
    assert_eq!(violations(&indexed), [1]);
    assert_eq!(violations(&named), Vec::<usize>::new());
    assert_eq!(violations(&format!("let x = names.{DEFAULT_METHOD}();")), [1]);
}
