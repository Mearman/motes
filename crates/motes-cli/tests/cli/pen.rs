//! The drawing of a model whose motes carry pens: `motes run --drawing` prints it, a snapshot carries it and `motes digest` covers it.

use crate::common::{TestResult, at, motes, motes_ok_in, scratch};
use motes::model::instantiate;
use motes::search::parameter::Values;
use serde_json::{Value, json};

fn final_line(text: &str) -> TestResult<Value> {
    let line = text.lines().last().ok_or("no output")?;
    Ok(serde_json::from_str(line)?)
}

fn strokes_of(line: &Value) -> TestResult<Vec<Value>> {
    Ok(at(line, "/strokes").as_array().ok_or("no strokes array")?.clone())
}

#[test]
fn run_with_drawing_prints_every_stroke_of_the_final_world() -> TestResult {
    let line =
        final_line(&motes(&["run", "trails", "--seed", "7", "--ticks", "10", "--drawing"])?)?;
    let strokes = strokes_of(&line)?;
    assert!(!strokes.is_empty(), "trails drew nothing in 10 ticks");
    for stroke in &strokes {
        let object = stroke.as_object().ok_or("a stroke is not an object")?;
        let keys: Vec<&str> = object.keys().map(String::as_str).collect();
        // serde_json's map is ordered by key, so these are the fields of a `Stroke` sorted.
        assert_eq!(keys, ["colour", "end", "mote", "start", "tick", "width"], "{stroke}");
        for end in ["/start", "/end"] {
            assert_eq!(at(stroke, end).as_array().map(Vec::len), Some(2), "{stroke}");
        }
        // A stroke's tick is the one it was drawn in, counted from 0, so ten ticks draw in ticks 0 to 9.
        assert!(at(stroke, "/tick").as_u64().is_some_and(|tick| tick < 10), "{stroke}");
    }
    let plain = final_line(&motes(&["run", "trails", "--seed", "7", "--ticks", "10"])?)?;
    assert_eq!(at(&plain, "/strokes"), Value::Null, "the drawing is printed only when asked for");
    assert_eq!(at(&plain, "/metrics"), at(&line, "/metrics"));
    Ok(())
}

#[test]
fn run_with_drawing_prints_the_strokes_the_library_draws() -> TestResult {
    let model = motes::model::model_by_id("trails")?;
    let values = Values::new().with("walkers", 3.0).with("size", 8.0);
    let mut instance = instantiate(&model, &values, 4)?;
    instance.run(12)?;
    let expected: Vec<Value> = instance
        .world()?
        .strokes()
        .iter()
        .map(|stroke| {
            json!({
                "mote": stroke.mote,
                "tick": stroke.tick,
                "start": stroke.start,
                "end": stroke.end,
                "colour": stroke.colour,
                "width": stroke.width,
            })
        })
        .collect();
    assert!(!expected.is_empty(), "trails drew nothing in 12 ticks");
    let printed = motes(&[
        "run",
        "trails",
        "--param",
        "walkers=3",
        "--param",
        "size=8",
        "--seed",
        "4",
        "--ticks",
        "12",
        "--drawing",
    ])?;
    assert_eq!(strokes_of(&final_line(&printed)?)?, expected);
    Ok(())
}

#[test]
fn a_snapshot_carries_the_drawing_into_the_resumed_run() -> TestResult {
    let directory = scratch("pen-resume")?;
    let whole =
        motes_ok_in(&directory, &["run", "trails", "--seed", "3", "--ticks", "30", "--drawing"])?;
    motes_ok_in(
        &directory,
        &["run", "trails", "--seed", "3", "--ticks", "15", "--snapshot", "half.bin"],
    )?;
    let rest = motes_ok_in(
        &directory,
        &["run", "trails", "--seed", "3", "--ticks", "15", "--resume", "half.bin", "--drawing"],
    )?;
    assert_eq!(whole, rest);
    let strokes = strokes_of(&final_line(&rest)?)?;
    assert!(
        strokes.iter().any(|stroke| at(stroke, "/tick").as_u64().is_some_and(|tick| tick < 15)),
        "no stroke from before the snapshot survived it"
    );
    let resumed = motes_ok_in(
        &directory,
        &["run", "trails", "--seed", "3", "--ticks", "0", "--resume", "half.bin", "--drawing"],
    )?;
    let at_snapshot = strokes_of(&final_line(&resumed)?)?;
    let half =
        motes_ok_in(&directory, &["run", "trails", "--seed", "3", "--ticks", "15", "--drawing"])?;
    assert!(!at_snapshot.is_empty(), "the snapshot holds no stroke");
    assert_eq!(at_snapshot, strokes_of(&final_line(&half)?)?);
    Ok(())
}

#[test]
fn the_digest_of_a_run_changes_with_its_drawing_alone() -> TestResult {
    // A walker's pen width feeds only its strokes, never its walk, so two widths give the same world but for the drawing.
    let thin = ["--param", "width=0.3", "--seed", "7", "--ticks", "30"];
    let thick = ["--param", "width=0.5", "--seed", "7", "--ticks", "30"];
    let run =
        |flags: &[&str]| -> TestResult<String> { motes(&[&["run", "trails"][..], flags].concat()) };
    let digest = |flags: &[&str]| -> TestResult<String> {
        motes(&[&["digest", "trails"][..], flags].concat())
    };
    assert_eq!(run(&thin)?, run(&thick)?);
    assert_ne!(digest(&thin)?, digest(&thick)?);
    Ok(())
}

#[test]
fn the_digest_of_a_drawing_matches_the_committed_golden() -> TestResult {
    // The same bytes on every platform: CI checks this literal on each of them, strokes and all.
    assert_eq!(
        motes(&["digest", "trails", "--seed", "7", "--ticks", "30"])?.trim_end(),
        "5e5c5bd53485fba7"
    );
    Ok(())
}

#[test]
fn a_model_that_never_draws_prints_an_empty_drawing() -> TestResult {
    let line = final_line(&motes(&["run", "life", "--seed", "7", "--ticks", "5", "--drawing"])?)?;
    assert_eq!(strokes_of(&line)?, Vec::<Value>::new());
    Ok(())
}
