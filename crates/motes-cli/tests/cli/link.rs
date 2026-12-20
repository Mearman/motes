//! The share links match the ones the TypeScript encoder produces (`tests/fixtures/link-reference.json`, made by `scripts/link-reference.ts`): `motes link` prints the link of every model run the reference holds, from its model, values, seed and tick.

use crate::common::{TestResult, at, motes};
use motes::model::model_by_id;
use motes::search::parameter::{ParameterValue, Values};
use motes_cli::link::{
    ENGINE_MAJOR_VERSION, LinkState, View, WORLD_VIEW_VERSION, base64url, fragment, js_number,
    model_link,
};
use serde_json::Value;

const REFERENCE: &str = include_str!("../fixtures/link-reference.json");

fn cases() -> TestResult<Vec<Value>> {
    Ok(serde_json::from_str(REFERENCE)?)
}

fn text<'a>(case: &'a Value, key: &str) -> TestResult<&'a str> {
    case[key].as_str().ok_or_else(|| format!("{key} is not text").into())
}

fn indices(value: &Value) -> TestResult<Vec<usize>> {
    value
        .as_array()
        .ok_or("a list")?
        .iter()
        .map(|entry| Ok(usize::try_from(entry.as_u64().ok_or("a count")?)?))
        .collect()
}

fn counts(value: &Value) -> TestResult<Vec<u64>> {
    value
        .as_array()
        .ok_or("a list")?
        .iter()
        .map(|entry| entry.as_u64().ok_or_else(|| "a count".into()))
        .collect()
}

fn decode_fragment_json(fragment_text: &str) -> TestResult<(u32, Value)> {
    let (version, payload_b64) = fragment_text.split_once('.').ok_or("missing version dot")?;
    let version: u32 = version.parse()?;
    let bytes = decode_base64url(payload_b64)?;
    let value: Value = serde_json::from_slice(&bytes)?;
    Ok((version, value))
}

fn decode_base64url(text: &str) -> TestResult<Vec<u8>> {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = Vec::new();
    let mut buffer = 0_u32;
    let mut bits = 0_u32;
    for byte in text.bytes() {
        let pos = ALPHABET
            .iter()
            .position(|entry| *entry == byte)
            .ok_or_else(|| format!("invalid base64url byte {byte}"))?;
        buffer = (buffer << 6) | u32::try_from(pos)?;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            let [low, ..] = (buffer >> bits).to_le_bytes();
            out.push(low);
            buffer &= (1 << bits) - 1;
        }
    }
    Ok(out)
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
        let axes = indices(&at(case, "/view/axes"))?;
        let view = View {
            layer: usize::try_from(at(case, "/view/layer").as_u64().ok_or("layer")?)?,
            axes: [*axes.first().ok_or("axis")?, *axes.get(1).ok_or("axis")?],
            fixed: counts(&at(case, "/view/fixed"))?,
            segment: at(case, "/view/segment").as_u64(),
            cutaway: at(case, "/view/cutaway").as_str().map(str::to_owned),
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
fn the_command_reproduces_the_fragment_of_every_model_run() -> TestResult {
    let mut checked = 0;
    for case in cases()? {
        if at(&case, "/fromModel") != true {
            continue;
        }
        let seed = at(&case, "/seed").to_string();
        let tick = at(&case, "/tick").to_string();
        let mut arguments = vec!["link".to_owned(), text(&case, "model")?.to_owned()];
        for (name, value) in at(&case, "/values").as_object().ok_or("values")? {
            let spelled = value.as_str().map_or_else(|| value.to_string(), str::to_owned);
            arguments.extend(["--param".to_owned(), format!("{name}={spelled}")]);
        }
        arguments.extend(["--seed".to_owned(), seed, "--tick".to_owned(), tick]);
        let printed = motes(&arguments.iter().map(String::as_str).collect::<Vec<_>>())?;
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
    assert_eq!(
        View::default_for(&[48, 48]),
        View { layer: 0, axes: [0, 1], fixed: vec![24, 24], segment: None, cutaway: None }
    );
    assert_eq!(
        View::default_for(&[10]),
        View { layer: 0, axes: [0, 0], fixed: vec![5], segment: None, cutaway: None }
    );
    assert_eq!(
        View::default_for(&[]),
        View { layer: 0, axes: [0, 0], fixed: vec![], segment: None, cutaway: None }
    );
    assert_eq!(
        View::default_for(&[1_800_000, 1, 1]),
        View { layer: 0, axes: [0, 1], fixed: vec![900_000, 0, 0], segment: None, cutaway: None }
    );
    assert_eq!(View::default_for(&[9, 7, 5]).fixed, [4, 3, 2]);
}

#[test]
fn v3_link_encodes_version_64_bit_fixed_and_optional_topopolis_fields() -> TestResult {
    assert_eq!(ENGINE_MAJOR_VERSION, 3);
    assert_eq!(WORLD_VIEW_VERSION, 2);

    let values = Values::new().with("segments", 1_800_000.0);
    let view = View {
        layer: 1,
        axes: [0, 2],
        fixed: vec![9_007_199_254_740_991, 0, 1],
        segment: Some(900_000),
        cutaway: Some("cutaway".to_owned()),
    };
    let encoded = fragment(&LinkState {
        model: "heavens-river",
        values: &values,
        seed: 7,
        tick: 20,
        view: &view,
    })?;
    let (version, payload) = decode_fragment_json(&encoded)?;
    assert_eq!(version, 3);
    assert_eq!(at(&payload, "/m"), "heavens-river");
    assert_eq!(at(&payload, "/s"), 7);
    assert_eq!(at(&payload, "/t"), 20);
    assert_eq!(at(&payload, "/v/a"), serde_json::json!([0, 2]));
    assert_eq!(at(&payload, "/v/f"), serde_json::json!([9_007_199_254_740_991_u64, 0, 1]));
    assert_eq!(at(&payload, "/v/l"), 1);
    assert_eq!(at(&payload, "/v/s"), 900_000);
    assert_eq!(at(&payload, "/v/u"), "cutaway");

    let bad_view = View { cutaway: Some("invalid".to_owned()), ..view };
    assert!(
        fragment(&LinkState {
            model: "heavens-river",
            values: &values,
            seed: 7,
            tick: 20,
            view: &bad_view,
        })
        .is_err()
    );

    let model = model_by_id("heavens-river")?;
    let link = model_link(&model, &model.defaults, 1, 0, None)?;
    let frag = link.strip_prefix("#/run/").ok_or("missing #/run/ prefix")?;
    let (hr_version, hr_payload) = decode_fragment_json(frag)?;
    assert_eq!(hr_version, 3);
    assert_eq!(at(&hr_payload, "/m"), "heavens-river");
    assert_eq!(at(&hr_payload, "/v/f"), serde_json::json!([900_000, 0, 0]));
    assert_eq!(at(&hr_payload, "/v/s"), Value::Null);
    assert_eq!(at(&hr_payload, "/v/u"), Value::Null);
    Ok(())
}
