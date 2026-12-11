//! Parameter spaces and the map between parameter values and the unit cube every searcher works in.
//!
//! A [`ParameterSpace`] is an ordered list of named parameters: the declaration order is part of its meaning, since the coordinates of a unit-cube point follow it. It serialises as a JSON object whose keys keep that order, so no name may look like an array index (JavaScript engines move integer keys to the front of an object).

use crate::error::{Error, Result};
use crate::js;
use crate::math;
use core::fmt;
use serde::de::{MapAccess, Visitor};
use serde::ser::SerializeMap;
use serde::{Deserialize, Deserializer, Serialize, Serializer};

/// The middle of the unit interval: where a choice's slice is centred, and the coordinate of a parameter with a single value.
const MIDDLE: f64 = 0.5;

/// How a real parameter maps the unit interval to its range.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scale {
    /// Uniform in the value.
    Linear,
    /// Uniform in the logarithm of the value, so the minimum must be positive.
    Log,
}

/// The value a parameter takes in a candidate: a number for real and integer parameters, and a number or a text for a choice.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ParameterValue {
    /// A number.
    Number(f64),
    /// A text.
    Text(String),
}

impl ParameterValue {
    /// The number, or `None` for a text.
    #[must_use]
    pub const fn as_number(&self) -> Option<f64> {
        match self {
            Self::Number(value) => Some(*value),
            Self::Text(_) => None,
        }
    }

    /// The text, or `None` for a number.
    #[must_use]
    pub fn as_text(&self) -> Option<&str> {
        match self {
            Self::Number(_) => None,
            Self::Text(text) => Some(text),
        }
    }

    /// JavaScript's `SameValueZero`, the equality of `Set` and `Array.prototype.includes`: every NaN is the same and +0 equals -0.
    #[must_use]
    pub fn same_value_zero(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Number(a), Self::Number(b)) => (a.is_nan() && b.is_nan()) || js::equal(*a, *b),
            (Self::Text(a), Self::Text(b)) => a == b,
            _ => false,
        }
    }

    /// JavaScript's strict equality, the equality of `Array.prototype.indexOf`: NaN equals nothing and +0 equals -0.
    #[must_use]
    pub fn strictly_equals(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Number(a), Self::Number(b)) => js::equal(*a, *b),
            (Self::Text(a), Self::Text(b)) => a == b,
            _ => false,
        }
    }
}

impl From<f64> for ParameterValue {
    fn from(value: f64) -> Self {
        Self::Number(value)
    }
}

impl From<&str> for ParameterValue {
    fn from(value: &str) -> Self {
        Self::Text(value.to_owned())
    }
}

impl From<String> for ParameterValue {
    fn from(value: String) -> Self {
        Self::Text(value)
    }
}

impl fmt::Display for ParameterValue {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Number(value) => write!(formatter, "{value}"),
            Self::Text(text) => formatter.write_str(text),
        }
    }
}

/// One parameter of a search. Serialises as the reference's JSON shape, `{"kind": "real", "min": 0, "max": 1}` and so on.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum ParameterSpec {
    /// A real number on `[min, max]`.
    Real {
        /// The smallest value.
        min: f64,
        /// The largest value.
        max: f64,
        /// How the unit interval maps to the range; linear when absent.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        scale: Option<Scale>,
        /// The unit the value is measured in, for display.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        unit: Option<String>,
    },
    /// An integer on `[min, max]`, both ends included. The bounds are doubles so that a fractional bound is reported rather than truncated.
    Integer {
        /// The smallest value.
        min: f64,
        /// The largest value.
        max: f64,
        /// The unit the value is measured in, for display.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        unit: Option<String>,
    },
    /// One of a fixed list of distinct values.
    Choice {
        /// The values, in order.
        choices: Vec<ParameterValue>,
    },
}

impl ParameterSpec {
    /// A real parameter on `[min, max]`, uniform in the value.
    #[must_use]
    pub const fn real(min: f64, max: f64) -> Self {
        Self::Real { min, max, scale: None, unit: None }
    }

    /// A real parameter on `[min, max]`, uniform in the logarithm; `min` must be positive.
    #[must_use]
    pub const fn log(min: f64, max: f64) -> Self {
        Self::Real { min, max, scale: Some(Scale::Log), unit: None }
    }

    /// An integer parameter on `[min, max]`.
    #[must_use]
    pub const fn integer(min: f64, max: f64) -> Self {
        Self::Integer { min, max, unit: None }
    }

    /// A choice among the values, in order.
    pub fn choice<V: Into<ParameterValue>>(choices: impl IntoIterator<Item = V>) -> Self {
        Self::Choice { choices: choices.into_iter().map(Into::into).collect() }
    }

    /// The parameter with a unit of measurement; a choice has none and is returned unchanged.
    #[must_use]
    pub fn with_unit(mut self, unit: impl Into<String>) -> Self {
        match &mut self {
            Self::Real { unit: slot, .. } | Self::Integer { unit: slot, .. } => {
                *slot = Some(unit.into());
            }
            Self::Choice { .. } => {}
        }
        self
    }
}

/// Entries in declaration order: a JSON object read and written without reordering its keys. Assigning a name that is already present replaces its value in place, as assigning a property of a JavaScript object does.
#[derive(Debug, Clone, PartialEq)]
struct Ordered<T> {
    entries: Vec<(String, T)>,
}

impl<T> Ordered<T> {
    const fn new() -> Self {
        Self { entries: Vec::new() }
    }

    fn insert(&mut self, name: String, value: T) {
        if let Some(entry) = self.entries.iter_mut().find(|(existing, _)| *existing == name) {
            entry.1 = value;
        } else {
            self.entries.push((name, value));
        }
    }

    fn get(&self, name: &str) -> Option<&T> {
        self.entries.iter().find(|(existing, _)| existing == name).map(|(_, value)| value)
    }
}

impl<T: Serialize> Serialize for Ordered<T> {
    fn serialize<S: Serializer>(&self, serializer: S) -> core::result::Result<S::Ok, S::Error> {
        let mut map = serializer.serialize_map(Some(self.entries.len()))?;
        for (name, value) in &self.entries {
            map.serialize_entry(name, value)?;
        }
        map.end()
    }
}

struct OrderedVisitor<T>(core::marker::PhantomData<T>);

impl<'de, T: Deserialize<'de>> Visitor<'de> for OrderedVisitor<T> {
    type Value = Ordered<T>;

    fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("an object")
    }

    fn visit_map<A: MapAccess<'de>>(
        self,
        mut access: A,
    ) -> core::result::Result<Self::Value, A::Error> {
        let mut ordered = Ordered::new();
        while let Some((name, value)) = access.next_entry::<String, T>()? {
            ordered.insert(name, value);
        }
        Ok(ordered)
    }
}

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Ordered<T> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> core::result::Result<Self, D::Error> {
        deserializer.deserialize_map(OrderedVisitor(core::marker::PhantomData))
    }
}

/// The parameters of a search, by name, in declaration order.
///
/// It serialises as a JSON object whose keys keep the declaration order when the object is read from JSON text; a [`serde_json::Value`] sorts its keys, so a space must not pass through one when the order matters.
///
/// ```
/// use motes::search::parameter::{ParameterSpace, ParameterSpec};
/// let space = ParameterSpace::new()
///     .with("rate", ParameterSpec::real(2.0, 6.0))
///     .with("count", ParameterSpec::integer(3.0, 7.0));
/// assert_eq!(space.names().collect::<Vec<_>>(), ["rate", "count"]);
/// let text = serde_json::to_string(&space)?;
/// assert_eq!(text, r#"{"rate":{"kind":"real","min":2.0,"max":6.0},"count":{"kind":"integer","min":3.0,"max":7.0}}"#);
/// assert_eq!(serde_json::from_str::<ParameterSpace>(&text)?, space);
/// # Ok::<(), serde_json::Error>(())
/// ```
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct ParameterSpace(Ordered<ParameterSpec>);

impl Default for ParameterSpace {
    fn default() -> Self {
        Self::new()
    }
}

impl ParameterSpace {
    /// An empty space, which [`validate_space`] rejects until a parameter is added.
    #[must_use]
    pub const fn new() -> Self {
        Self(Ordered::new())
    }

    /// The space with one more parameter, or with a new specification for a name already declared (which keeps its position).
    #[must_use]
    pub fn with(mut self, name: impl Into<String>, spec: ParameterSpec) -> Self {
        self.insert(name, spec);
        self
    }

    /// Adds a parameter, or replaces the specification of a name already declared in its position.
    pub fn insert(&mut self, name: impl Into<String>, spec: ParameterSpec) {
        self.0.insert(name.into(), spec);
    }

    /// The specification of a parameter.
    #[must_use]
    pub fn get(&self, name: &str) -> Option<&ParameterSpec> {
        self.0.get(name)
    }

    /// The parameter names in declaration order.
    pub fn names(&self) -> impl Iterator<Item = &str> {
        self.0.entries.iter().map(|(name, _)| name.as_str())
    }

    /// The parameters in declaration order.
    pub fn iter(&self) -> impl Iterator<Item = (&str, &ParameterSpec)> {
        self.0.entries.iter().map(|(name, spec)| (name.as_str(), spec))
    }

    /// The number of parameters.
    #[must_use]
    pub const fn len(&self) -> usize {
        self.0.entries.len()
    }

    /// Whether the space has no parameters.
    #[must_use]
    pub const fn is_empty(&self) -> bool {
        self.0.entries.is_empty()
    }
}

/// Parameter values by name, in order: the values of a candidate (in the space's declaration order) or a partial choice of values for a model.
///
/// It serialises as a JSON object that keeps its key order through JSON text, like [`ParameterSpace`].
///
/// ```
/// use motes::search::parameter::Values;
/// let values = Values::new().with("rate", 3.5).with("mode", "b");
/// assert_eq!(values.number("rate")?, 3.5);
/// assert_eq!(serde_json::to_string(&values).ok().as_deref(), Some(r#"{"rate":3.5,"mode":"b"}"#));
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Values(Ordered<ParameterValue>);

impl Default for Values {
    fn default() -> Self {
        Self::new()
    }
}

impl Values {
    /// No values.
    #[must_use]
    pub const fn new() -> Self {
        Self(Ordered::new())
    }

    /// The values with one more, or with a new value for a name already present (which keeps its position).
    #[must_use]
    pub fn with(mut self, name: impl Into<String>, value: impl Into<ParameterValue>) -> Self {
        self.insert(name, value);
        self
    }

    /// Sets a value, keeping the position of a name already present.
    pub fn insert(&mut self, name: impl Into<String>, value: impl Into<ParameterValue>) {
        self.0.insert(name.into(), value.into());
    }

    /// The value of a parameter.
    #[must_use]
    pub fn get(&self, name: &str) -> Option<&ParameterValue> {
        self.0.get(name)
    }

    /// The numeric value of a parameter.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when the parameter is absent or its value is a text.
    pub fn number(&self, name: &str) -> Result<f64> {
        self.get(name)
            .and_then(ParameterValue::as_number)
            .ok_or_else(|| Error::Range(format!("parameter {name} has no numeric value")))
    }

    /// The text value of a parameter.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when the parameter is absent or its value is a number.
    pub fn text(&self, name: &str) -> Result<&str> {
        self.get(name)
            .and_then(ParameterValue::as_text)
            .ok_or_else(|| Error::Range(format!("parameter {name} has no text value")))
    }

    /// The names in order.
    pub fn names(&self) -> impl Iterator<Item = &str> {
        self.0.entries.iter().map(|(name, _)| name.as_str())
    }

    /// The values in order.
    pub fn iter(&self) -> impl Iterator<Item = (&str, &ParameterValue)> {
        self.0.entries.iter().map(|(name, value)| (name.as_str(), value))
    }

    /// The number of values.
    #[must_use]
    pub const fn len(&self) -> usize {
        self.0.entries.len()
    }

    /// Whether there are no values.
    #[must_use]
    pub const fn is_empty(&self) -> bool {
        self.0.entries.is_empty()
    }
}

/// One point of the search space, with an id that is unique and increasing within a search.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Candidate {
    /// Unique within a search; searchers number their candidates consecutively from zero.
    pub id: u64,
    /// One value per parameter, in the space's declaration order.
    pub values: Values,
}

/// Whether a name has the form of an array index, `0` or a digit string without a leading zero: JavaScript engines enumerate such keys first, whatever their declaration order.
fn looks_like_array_index(name: &str) -> bool {
    let bytes = name.as_bytes();
    match bytes {
        [b'0'] => true,
        [] | [b'0', ..] => false,
        _ => bytes.iter().all(u8::is_ascii_digit),
    }
}

fn validate_spec(name: &str, spec: &ParameterSpec) -> Result<()> {
    let (min, max) = match spec {
        ParameterSpec::Choice { choices } => {
            if choices.is_empty() {
                return Err(Error::Range(format!("parameter {name} has no choices")));
            }
            let repeated = choices.iter().enumerate().any(|(index, choice)| {
                choices.iter().take(index).any(|earlier| earlier.same_value_zero(choice))
            });
            if repeated {
                return Err(Error::Range(format!("parameter {name} has repeated choices")));
            }
            return Ok(());
        }
        ParameterSpec::Real { min, max, .. } | ParameterSpec::Integer { min, max, .. } => {
            (*min, *max)
        }
    };
    if !min.is_finite() || !max.is_finite() || min > max {
        return Err(Error::Range(format!("parameter {name} needs finite bounds with min <= max")));
    }
    match spec {
        ParameterSpec::Integer { .. } if !js::is_integer(min) || !js::is_integer(max) => {
            Err(Error::Range(format!("parameter {name} needs integer bounds")))
        }
        ParameterSpec::Real { scale: Some(Scale::Log), .. } if min <= 0.0 => Err(Error::Range(
            format!("parameter {name} is on a log scale, so min must be positive"),
        )),
        _ => Ok(()),
    }
}

/// Checks a parameter space.
///
/// # Errors
///
/// [`Error::Range`] when the space is empty, a name looks like an array index, or a parameter has invalid bounds or choices.
///
/// ```
/// use motes::search::parameter::{ParameterSpace, ParameterSpec, validate_space};
/// assert!(validate_space(&ParameterSpace::new().with("x", ParameterSpec::real(0.0, 1.0))).is_ok());
/// assert!(validate_space(&ParameterSpace::new().with("12", ParameterSpec::real(0.0, 1.0))).is_err());
/// assert!(validate_space(&ParameterSpace::new().with("x", ParameterSpec::log(0.0, 1.0))).is_err());
/// ```
pub fn validate_space(space: &ParameterSpace) -> Result<()> {
    if space.is_empty() {
        return Err(Error::Range("a parameter space needs at least one parameter".to_owned()));
    }
    for (name, spec) in space.iter() {
        if looks_like_array_index(name) {
            return Err(Error::Range(format!(
                "parameter name {name} looks like an array index, which engines reorder"
            )));
        }
        validate_spec(name, spec)?;
    }
    Ok(())
}

fn check_unit(name: &str, unit: f64) -> Result<()> {
    if !unit.is_finite() || !(0.0..=1.0).contains(&unit) {
        return Err(Error::Range(format!(
            "unit coordinate of {name} must be in [0, 1], received {unit}"
        )));
    }
    Ok(())
}

fn decode_one(name: &str, spec: &ParameterSpec, unit: f64) -> Result<ParameterValue> {
    check_unit(name, unit)?;
    match spec {
        ParameterSpec::Choice { choices } => {
            let count = js::usize_to_f64(choices.len());
            let index = js::min((unit * count).floor(), count - 1.0);
            js::exact_usize(index)
                .and_then(|slot| choices.get(slot))
                .cloned()
                .ok_or_else(|| Error::Range(format!("parameter {name} has no choices")))
        }
        ParameterSpec::Integer { min, max, .. } => Ok(ParameterValue::Number(js::min(
            *max,
            js::max(*min, js::round(min + unit * (max - min))),
        ))),
        ParameterSpec::Real { min, max, scale, .. } => {
            let value = match scale {
                Some(Scale::Log) => {
                    let low = math::log(*min);
                    let offset = unit * (math::log(*max) - low);
                    math::exp(low + offset)
                }
                Some(Scale::Linear) | None => min + unit * (max - min),
            };
            Ok(ParameterValue::Number(js::min(*max, js::max(*min, value))))
        }
    }
}

/// Maps a point of the unit cube to parameter values: a real is linear or logarithmic in the coordinate, an integer is rounded (halves up, as `Math.round`), and a choice owns an equal slice of `[0, 1)`.
///
/// # Errors
///
/// [`Error::Range`] when the point does not have one coordinate per parameter or a coordinate lies outside `[0, 1]`.
///
/// ```
/// use motes::search::parameter::{ParameterSpace, ParameterSpec, ParameterValue, decode_unit};
/// let space = ParameterSpace::new()
///     .with("rate", ParameterSpec::real(2.0, 6.0))
///     .with("mode", ParameterSpec::choice(["a", "b"]));
/// let values = decode_unit(&space, &[0.5, 0.75])?;
/// assert_eq!(values.number("rate")?, 4.0);
/// assert_eq!(values.get("mode"), Some(&ParameterValue::from("b")));
/// # Ok::<(), motes::Error>(())
/// ```
pub fn decode_unit(space: &ParameterSpace, unit_point: &[f64]) -> Result<Values> {
    if unit_point.len() != space.len() {
        return Err(Error::Range(format!(
            "expected {} coordinates, received {}",
            space.len(),
            unit_point.len()
        )));
    }
    let mut values = Values::new();
    for ((name, spec), unit) in space.iter().zip(unit_point) {
        values.insert(name, decode_one(name, spec, *unit)?);
    }
    Ok(values)
}

fn encode_one(name: &str, spec: &ParameterSpec, value: Option<&ParameterValue>) -> Result<f64> {
    let Some(value) = value else {
        return Err(Error::Range(format!("no value for parameter {name}")));
    };
    let (min, max, integer) = match spec {
        ParameterSpec::Choice { choices } => {
            let index = choices
                .iter()
                .position(|choice| choice.strictly_equals(value))
                .ok_or_else(|| Error::Range(format!("{value} is not a choice of {name}")))?;
            return Ok((js::usize_to_f64(index) + MIDDLE) / js::usize_to_f64(choices.len()));
        }
        ParameterSpec::Integer { min, max, .. } => (*min, *max, true),
        ParameterSpec::Real { min, max, .. } => (*min, *max, false),
    };
    let number = value
        .as_number()
        .filter(|number| number.is_finite() && *number >= min && *number <= max)
        .ok_or_else(|| Error::Range(format!("{value} is outside the range of {name}")))?;
    if integer && !js::is_integer(number) {
        return Err(Error::Range(format!("{value} is not an integer, as {name} requires")));
    }
    if js::equal(min, max) {
        return Ok(MIDDLE);
    }
    if matches!(spec, ParameterSpec::Real { scale: Some(Scale::Log), .. }) {
        let low = math::log(min);
        return Ok((math::log(number) - low) / (math::log(max) - low));
    }
    Ok((number - min) / (max - min))
}

/// The inverse of [`decode_unit`]: a choice maps to the middle of its slice, and a parameter with a single value to 0.5.
///
/// # Errors
///
/// [`Error::Range`] when a value is missing, outside its parameter's range, fractional for an integer parameter or not one of a choice's values.
///
/// ```
/// use motes::search::parameter::{ParameterSpace, ParameterSpec, Values, encode_unit};
/// let space = ParameterSpace::new().with("rate", ParameterSpec::real(2.0, 6.0));
/// assert_eq!(encode_unit(&space, &Values::new().with("rate", 3.0))?, [0.25]);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn encode_unit(space: &ParameterSpace, values: &Values) -> Result<Vec<f64>> {
    space.iter().map(|(name, spec)| encode_one(name, spec, values.get(name))).collect()
}
