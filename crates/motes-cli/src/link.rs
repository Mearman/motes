//! The share link of a run: the URL fragment the web app opens, in the encoding of `src/web/url-state.ts` for a model of the library.
//!
//! The fragment is `<engine>.<payload>`, where the payload is unpadded base64url of the UTF-8 of a JSON object with the keys `m` (the model id), `p` (the parameters sorted by name), `s` (the seed), `t` (the tick) and `v` (the view: `a` the two axes drawn, `f` the coordinate fixed along each lattice axis, `l` the layer; the app's `c` and `h` keys, which hide the cells or agent layers, are left out, so every layer is drawn, and so is its `g` key, the three-dimensional view, so a link of the command line opens as the slice). Numbers are spelled as JavaScript's `JSON.stringify` spells them.

use crate::error::{CliError, Result};
use motes::model::ModelDefinition;
use motes::search::parameter::{ParameterValue, Values};

/// The major version of the link format, which the web app checks before opening a link.
pub const ENGINE_MAJOR_VERSION: u32 = 1;

/// The route the web app reads a run from.
pub const RUN_PREFIX: &str = "#/run/";

const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
/// The shift of each of the four sextets of a group of three bytes, first to last.
const SEXTET_SHIFTS: [u32; 4] = [18, 12, 6, 0];
const SEXTET_MASK: u8 = 0x3f;
const BYTE_BITS: u32 = 8;
const GROUP_BYTES: usize = 3;
const EXPONENT_LIMIT_HIGH: i32 = 21;
const EXPONENT_LIMIT_LOW: i32 = -6;

/// How the web app shows a run: the two axes drawn across and down, the coordinate each lattice axis is cut at, and the layer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct View {
    /// The layer shown, counting from zero.
    pub layer: usize,
    /// The lattice axes drawn horizontally and vertically.
    pub axes: [usize; 2],
    /// One coordinate per lattice axis; empty for a space without axes.
    pub fixed: Vec<usize>,
}

impl View {
    /// The view the app opens a system with: the first layer, the first two axes, every axis cut through its middle. `axis_sizes` is the size of each lattice axis, empty for a space without axes.
    #[must_use]
    pub fn default_for(axis_sizes: &[usize]) -> Self {
        Self {
            layer: 0,
            axes: [0, 1.min(axis_sizes.len().saturating_sub(1))],
            fixed: axis_sizes.iter().map(|size| size / 2).collect(),
        }
    }
}

/// Everything a link holds for a model of the library.
#[derive(Debug, Clone, PartialEq)]
pub struct LinkState<'a> {
    /// The model's identifier.
    pub model: &'a str,
    /// A value for every parameter.
    pub values: &'a Values,
    /// The seed of the world.
    pub seed: u32,
    /// The tick the system is at.
    pub tick: u64,
    /// How the system is shown.
    pub view: &'a View,
}

/// Unpadded base64url (RFC 4648 section 5) of some bytes.
///
/// # Errors
///
/// [`CliError::Failure`] when a sextet is beyond the alphabet, which no input produces.
pub fn base64url(bytes: &[u8]) -> Result<String> {
    let mut out = String::with_capacity(bytes.len().div_ceil(GROUP_BYTES) * 4);
    for chunk in bytes.chunks(GROUP_BYTES) {
        let mut group = 0_u32;
        // A short final chunk is padded with zero bytes.
        for &byte in chunk.iter().chain(core::iter::repeat(&0)).take(GROUP_BYTES) {
            group = (group << BYTE_BITS) | u32::from(byte);
        }
        for shift in SEXTET_SHIFTS.into_iter().take(chunk.len() + 1) {
            let [low, ..] = (group >> shift).to_le_bytes();
            let sextet = usize::from(low & SEXTET_MASK);
            let symbol = ALPHABET
                .get(sextet)
                .copied()
                .ok_or_else(|| CliError::failure(format!("no base64url symbol {sextet}")))?;
            out.push(char::from(symbol));
        }
    }
    Ok(out)
}

/// A finite number spelled as JavaScript's `Number.prototype.toString` spells it: shortest digits that read back, positional between 1e-6 and 1e21, exponential outside, and `0` for either zero.
///
/// # Errors
///
/// [`CliError::Failure`] when the number is not finite.
pub fn js_number(number: f64) -> Result<String> {
    if number == 0.0 {
        return Ok("0".to_owned());
    }
    let malformed = || CliError::failure(format!("{number} has no JavaScript spelling"));
    let scientific = format!("{:e}", number.abs());
    let (mantissa, exponent) = scientific.split_once('e').ok_or_else(malformed)?;
    let exponent: i32 = exponent.parse().map_err(|_| malformed())?;
    let digits: String = mantissa.chars().filter(char::is_ascii_digit).collect();
    let count = i32::try_from(digits.len()).map_err(|_| malformed())?;
    // The decimal point sits after `point` digits of the number 0.DIGITS x 10^point.
    let point = exponent + 1;
    let sign = if number < 0.0 { "-" } else { "" };
    let body = if count <= point && point <= EXPONENT_LIMIT_HIGH {
        let zeros = usize::try_from(point - count).map_err(|_| malformed())?;
        format!("{digits}{}", "0".repeat(zeros))
    } else if 0 < point && point <= EXPONENT_LIMIT_HIGH {
        let split = usize::try_from(point).map_err(|_| malformed())?;
        let (whole, fraction) = digits.split_at_checked(split).ok_or_else(malformed)?;
        format!("{whole}.{fraction}")
    } else if EXPONENT_LIMIT_LOW < point && point <= 0 {
        let zeros = usize::try_from(-point).map_err(|_| malformed())?;
        format!("0.{}{digits}", "0".repeat(zeros))
    } else {
        let exponent_sign = if exponent < 0 { '-' } else { '+' };
        let (first, rest) = digits.split_at_checked(1).ok_or_else(malformed)?;
        let fraction = if rest.is_empty() { String::new() } else { format!(".{rest}") };
        format!("{first}{fraction}e{exponent_sign}{}", exponent.abs())
    };
    Ok(format!("{sign}{body}"))
}

fn json_string(text: &str) -> Result<String> {
    Ok(serde_json::to_string(text)?)
}

fn list(numbers: &[usize]) -> String {
    let items: Vec<String> = numbers.iter().map(ToString::to_string).collect();
    format!("[{}]", items.join(","))
}

fn json_value(name: &str, value: &ParameterValue) -> Result<String> {
    if let Some(number) = value.as_number() {
        if !number.is_finite() {
            return Err(CliError::failure(format!("the parameter {name} must be finite")));
        }
        return js_number(number);
    }
    let text = value.as_text().ok_or_else(|| {
        CliError::failure(format!("the parameter {name} is neither a number nor text"))
    })?;
    json_string(text)
}

/// The text after `#/run/` for a state: the engine version, a dot and the encoded payload.
///
/// # Errors
///
/// [`CliError::Failure`] when a parameter is not finite.
pub fn fragment(state: &LinkState<'_>) -> Result<String> {
    let mut entries: Vec<(&str, &ParameterValue)> = state.values.iter().collect();
    entries.sort_by(|(left, _), (right, _)| left.encode_utf16().cmp(right.encode_utf16()));
    let mut parameters = Vec::with_capacity(entries.len());
    for (name, value) in entries {
        parameters.push(format!("{}:{}", json_string(name)?, json_value(name, value)?));
    }
    let payload = format!(
        "{{\"m\":{},\"p\":{{{}}},\"s\":{},\"t\":{},\"v\":{{\"a\":{},\"f\":{},\"l\":{}}}}}",
        json_string(state.model)?,
        parameters.join(","),
        state.seed,
        state.tick,
        list(&state.view.axes),
        list(&state.view.fixed),
        state.view.layer,
    );
    Ok(format!("{ENGINE_MAJOR_VERSION}.{}", base64url(payload.as_bytes())?))
}

/// The share link of a state: the fragment prefixed with the run route, and with `base_url` in front when one is given.
///
/// # Errors
///
/// As [`fragment`].
pub fn share_link(state: &LinkState<'_>, base_url: Option<&str>) -> Result<String> {
    let base = base_url.unwrap_or("");
    Ok(format!("{base}{RUN_PREFIX}{}", fragment(state)?))
}

/// The share link of a model run with a value for every parameter, opened as the app opens a system: the default view of the space the model builds.
///
/// # Errors
///
/// [`CliError::Failure`] when the model cannot be built with the values.
pub fn model_link(
    model: &ModelDefinition,
    values: &Values,
    seed: u32,
    tick: u64,
    base_url: Option<&str>,
) -> Result<String> {
    let instance = motes::model::instantiate(model, values, seed)?;
    let view = View::default_for(&instance.space.axis_sizes());
    share_link(&LinkState { model: &model.id, values, seed, tick, view: &view }, base_url)
}
