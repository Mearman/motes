//! The share links match the ones the TypeScript encoder produces (`tests/fixtures/link-reference.json`, made by `scripts/link-reference.ts`).

use crate::common::{TestResult, at, motes};
use motes::search::parameter::{ParameterValue, Values};
use motes_cli::link::{LinkState, View, base64url, fragment, js_number};
use serde_json::Value;

const REFERENCE: &str = include_str!("../fixtures/link-reference.json");

fn cases() -> TestResult<Vec<Value>> {
    Ok(serde_json::from_str(REFERENCE)?)
}

fn text<'a>(case: &'a Value, key: &str) -> TestResult<&'a str> {
    case[key].as_str().ok_or_else(|| format!("{key} is not text").into())
}

fn counts(value: &Value) -> TestResult<Vec<usize>> {
    value
        .as_array()
        .ok_or("a list")?
        .iter()
        .map(|entry| Ok(usize::try_from(entry.as_u64().ok_or("a count")?)?))
        .collect()
}

#[test]
fn the_rust_encoder_reproduces_every_typescript_fragment() -> TestResult {
    let all = cases()?;
    assert!(all.len() > 12);
    for case in &all {
        let mut values = Values::new();
        // Inserted against the sorted order of the fixture, so that the encoder has to sort the names itself.
        for (name, value) in at(case, "/values").as_object().ok_or("values")?.iter().rev() {
            match value {
                Value::String(word) => values.insert(name, ParameterValue::from(word.as_str())),
                other => {
                    values.insert(name, ParameterValue::from(other.as_f64().ok_or("a number")?));
                }
            }
        }
        let axes = counts(&at(case, "/view/axes"))?;
        let view = View {
            layer: usize::try_from(at(case, "/view/layer").as_u64().ok_or("layer")?)?,
            axes: [*axes.first().ok_or("axis")?, *axes.get(1).ok_or("axis")?],
            fixed: counts(&at(case, "/view/fixed"))?,
        };
        let state = LinkState {
            model: text(case, "model")?,
            values: &values,
            seed: u32::try_from(at(case, "/seed").as_u64().ok_or("seed")?)?,
            tick: at(case, "/tick").as_u64().ok_or("tick")?,
            view: &view,
        };
        assert_eq!(fragment(&state)?, text(case, "fragment")?, "{}", text(case, "name")?);
    }
    Ok(())
}

#[test]
fn the_command_reproduces_the_fragment_of_every_model_at_its_defaults() -> TestResult {
    let mut checked = 0;
    for case in cases()? {
        if at(&case, "/fromModel") != true {
            continue;
        }
        let printed = motes(&["link", text(&case, "model")?, "--seed", "1", "--tick", "0"])?;
        assert_eq!(
            printed,
            format!("#/run/{}\n", text(&case, "fragment")?),
            "{}",
            text(&case, "name")?
        );
        checked += 1;
    }
    assert!(checked > 0);
    Ok(())
}

#[test]
fn numbers_are_spelled_as_javascript_spells_them() -> TestResult {
    let table = [
        (0.1, "0.1"),
        (100.0, "100"),
        (1e-7, "1e-7"),
        (1e-6, "0.000001"),
        (1e21, "1e+21"),
        (1e20, "100000000000000000000"),
        (123_456_789_012_345_680_000.0, "123456789012345680000"),
        (1.5e300, "1.5e+300"),
        (-2.5e-10, "-2.5e-10"),
        (5e-324, "5e-324"),
        (1.234_567_890_123_456e-5, "0.00001234567890123456"),
        (-0.0, "0"),
        (0.0, "0"),
        (-12.5, "-12.5"),
        (f64::MAX, "1.7976931348623157e+308"),
    ];
    for (number, spelling) in table {
        assert_eq!(js_number(number)?, spelling);
    }
    Ok(())
}

#[test]
fn base64url_is_unpadded_and_uses_the_url_alphabet() -> Result<(), Box<dyn std::error::Error>> {
    assert_eq!(base64url(b"")?, "");
    assert_eq!(base64url(b"f")?, "Zg");
    assert_eq!(base64url(b"fo")?, "Zm8");
    assert_eq!(base64url(b"foo")?, "Zm9v");
    assert_eq!(base64url(b"foob")?, "Zm9vYg");
    assert_eq!(base64url(&[0xfb, 0xff, 0xfe])?, "-__-");
    Ok(())
}

#[test]
fn the_default_view_cuts_every_axis_through_its_middle() {
    assert_eq!(View::default_for(&[48, 48]), View { layer: 0, axes: [0, 1], fixed: vec![24, 24] });
    assert_eq!(View::default_for(&[10]), View { layer: 0, axes: [0, 0], fixed: vec![5] });
    assert_eq!(View::default_for(&[]), View { layer: 0, axes: [0, 0], fixed: vec![] });
    assert_eq!(View::default_for(&[9, 7, 5]).fixed, [4, 3, 2]);
}
