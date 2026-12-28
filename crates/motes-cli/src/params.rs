//! Reading the parameters, ranges and objectives a command is given, against the model they belong to.

use crate::error::{CliError, Result};
use motes::model::{ModelDefinition, instantiate, model_by_id, resolve_values};
use motes::search::objective::{Direction, ObjectiveSpec};
use motes::search::observe::{Observation, missing_metric, observed_names};
use motes::search::parameter::{
    ParameterSpace, ParameterSpec, ParameterValue, Values, validate_space,
};

/// The model with an identifier.
///
/// # Errors
///
/// [`CliError::Usage`] when no model has the identifier.
pub fn lookup_model(id: &str) -> Result<ModelDefinition> {
    model_by_id(id).map_err(|_| {
        CliError::usage(format!("no model has the id {id}; `motes models list` shows them"))
    })
}

fn split_assignment<'a>(flag: &str, text: &'a str) -> Result<(&'a str, &'a str)> {
    text.split_once('=')
        .filter(|(name, value)| !name.is_empty() && !value.is_empty())
        .ok_or_else(|| CliError::usage(format!("{flag} takes NAME=VALUE, not {text:?}")))
}

fn parameter<'a>(model: &'a ModelDefinition, name: &str) -> Result<&'a ParameterSpec> {
    model.parameters.get(name).ok_or_else(|| {
        let known: Vec<&str> = model.parameters.names().collect();
        CliError::usage(format!(
            "{} has no parameter {name}; its parameters are {}",
            model.id,
            known.join(", ")
        ))
    })
}

/// Puts the flag as it was written before a usage error about its value.
fn naming<T>(flag: &str, text: &str, outcome: Result<T>) -> Result<T> {
    outcome.map_err(|error| match error {
        CliError::Usage(message) => CliError::usage(format!("{flag} {text}: {message}")),
        failure @ CliError::Failure(_) => failure,
    })
}

fn parse_number(text: &str) -> Result<f64> {
    text.parse::<f64>()
        .ok()
        .filter(|number| number.is_finite())
        .ok_or_else(|| CliError::usage(format!("{text:?} is not a finite number")))
}

fn parse_value(spec: &ParameterSpec, text: &str) -> Result<ParameterValue> {
    match spec {
        ParameterSpec::Choice { choices } if choices.iter().any(|c| c.as_text() == Some(text)) => {
            Ok(ParameterValue::from(text))
        }
        ParameterSpec::Choice { choices } if choices.iter().all(|c| c.as_text().is_some()) => {
            Err(CliError::usage(format!(
                "{text:?} is not one of the choices {}",
                choices.iter().map(ToString::to_string).collect::<Vec<_>>().join(", ")
            )))
        }
        _ => Ok(ParameterValue::from(parse_number(text)?)),
    }
}

/// Checks that one value is acceptable for one parameter of a model.
fn check_value(model: &ModelDefinition, name: &str, value: &ParameterValue) -> Result<()> {
    let mut chosen = Values::new();
    chosen.insert(name, value.clone());
    resolve_values(model, &chosen).map(|_| ()).map_err(|error| CliError::usage(error.to_string()))
}

/// Reads repeated `--param NAME=VALUE` flags into values over a model's defaults.
///
/// # Errors
///
/// [`CliError::Usage`] when a flag is not `NAME=VALUE`, names no parameter, repeats a parameter, or gives a value the parameter does not accept.
pub fn chosen_values(model: &ModelDefinition, flags: &[String]) -> Result<Values> {
    let mut chosen = Values::new();
    for flag in flags {
        let (name, text) = split_assignment("--param", flag)?;
        if chosen.get(name).is_some() {
            return Err(CliError::usage(format!("--param {name} is given twice")));
        }
        let value = naming(
            "--param",
            flag,
            parameter(model, name)
                .and_then(|spec| parse_value(spec, text))
                .and_then(|value| check_value(model, name, &value).map(|()| value)),
        )?;
        chosen.insert(name, value);
    }
    resolve_values(model, &chosen).map_err(|error| CliError::usage(error.to_string()))?;
    Ok(chosen)
}

fn narrowed(model: &ModelDefinition, name: &str, text: &str) -> Result<ParameterSpec> {
    let base = parameter(model, name)?;
    let range = match base {
        ParameterSpec::Choice { .. } => None,
        _ => text.split_once(':'),
    };
    let spec = match (base, range) {
        (ParameterSpec::Real { scale, unit, .. }, Some((min, max))) => ParameterSpec::Real {
            min: parse_number(min)?,
            max: parse_number(max)?,
            scale: *scale,
            unit: unit.clone(),
        },
        (ParameterSpec::Integer { unit, .. }, Some((min, max))) => ParameterSpec::Integer {
            min: parse_number(min)?,
            max: parse_number(max)?,
            unit: unit.clone(),
        },
        _ => {
            let values =
                text.split(',').map(|item| parse_value(base, item)).collect::<Result<Vec<_>>>()?;
            if matches!(base, ParameterSpec::Real { .. } | ParameterSpec::Integer { .. })
                && values.len() < 2
            {
                return Err(CliError::usage(format!(
                    "{text:?} is neither MIN:MAX nor a list a,b,c"
                )));
            }
            ParameterSpec::Choice { choices: values }
        }
    };
    check_bounds(model, name, &spec)?;
    // Checked alone here, so that a range the library refuses (a minimum above its maximum) is reported with its flag.
    let mut alone = ParameterSpace::new();
    alone.insert(name, spec.clone());
    validate_space(&alone).map_err(|error| CliError::usage(error.to_string()))?;
    Ok(spec)
}

fn check_bounds(model: &ModelDefinition, name: &str, spec: &ParameterSpec) -> Result<()> {
    match spec {
        ParameterSpec::Real { min, max, .. } | ParameterSpec::Integer { min, max, .. } => {
            check_value(model, name, &ParameterValue::from(*min))?;
            check_value(model, name, &ParameterValue::from(*max))
        }
        ParameterSpec::Choice { choices } => {
            choices.iter().try_for_each(|choice| check_value(model, name, choice))
        }
    }
}

/// Reads repeated `--param-range NAME=MIN:MAX` or `NAME=A,B,C` flags into the space a search or analysis explores.
///
/// The parameters come in the model's own order whatever the order of the flags, and a range keeps the scale of the parameter it narrows.
///
/// # Errors
///
/// [`CliError::Usage`] when no range is given, a flag is malformed, names no parameter or one fixed by `--param`, repeats a parameter, or reaches outside what the model accepts.
pub fn search_space(
    model: &ModelDefinition,
    fixed: &Values,
    flags: &[String],
) -> Result<ParameterSpace> {
    if flags.is_empty() {
        return Err(CliError::usage(
            "at least one --param-range NAME=MIN:MAX (or NAME=A,B,C) is required",
        ));
    }
    let mut ranged = Vec::new();
    for flag in flags {
        let (name, text) = split_assignment("--param-range", flag)?;
        if ranged.iter().any(|(existing, _)| existing == name) {
            return Err(CliError::usage(format!("--param-range {name} is given twice")));
        }
        if fixed.get(name).is_some() {
            return Err(CliError::usage(format!("{name} is both fixed by --param and ranged")));
        }
        let spec = naming("--param-range", flag, narrowed(model, name, text))?;
        ranged.push((name.to_owned(), spec));
    }
    let mut space = ParameterSpace::new();
    for name in model.parameters.names() {
        if let Some((_, spec)) = ranged.iter().find(|(ranged_name, _)| ranged_name == name) {
            space.insert(name, spec.clone());
        }
    }
    validate_space(&space).map_err(|error| CliError::usage(error.to_string()))?;
    Ok(space)
}

/// The directions an objective takes, under every spelling [`parse_objective`] reads.
const DIRECTIONS: &str = "min, minimise, max or maximise";

/// Reads a `--bound METRIC=VALUE` flag.
///
/// # Errors
///
/// A message for clap when the flag is not a metric name and a finite number.
pub fn parse_bound(text: &str) -> core::result::Result<(String, f64), String> {
    let malformed = || format!("{text:?} is not METRIC=VALUE with a finite number, as in alive=10");
    let (name, value) = text.split_once('=').ok_or_else(malformed)?;
    let bound: f64 = value.parse().map_err(|_| malformed())?;
    if name.is_empty() || !bound.is_finite() {
        return Err(malformed());
    }
    Ok((name.to_owned(), bound))
}

/// Puts each `--bound` on the objective of its metric.
///
/// # Errors
///
/// [`CliError::Usage`] when a bound names no objective, or two name the same one.
pub fn bounded(
    objectives: &[ObjectiveSpec],
    bounds: &[(String, f64)],
) -> Result<Vec<ObjectiveSpec>> {
    let mut constrained = objectives.to_vec();
    for (name, bound) in bounds {
        let objective =
            constrained.iter_mut().find(|objective| objective.name == *name).ok_or_else(|| {
                CliError::usage(format!("--bound {name}: no --objective names {name}"))
            })?;
        if objective.bound.replace(*bound).is_some() {
            return Err(CliError::usage(format!("--bound {name} is given twice")));
        }
    }
    Ok(constrained)
}

/// Reads an `--observe FROM:EVERY` flag.
///
/// # Errors
///
/// A message for clap when the flag is not two whole numbers, the second at least one.
pub fn parse_observation(text: &str) -> core::result::Result<Observation, String> {
    let malformed =
        || format!("{text:?} is not FROM:EVERY in ticks with EVERY at least 1, as in 100:10");
    let (from, every) = text.split_once(':').ok_or_else(malformed)?;
    let from: u64 = from.parse().map_err(|_| malformed())?;
    let every: u64 = every.parse().map_err(|_| malformed())?;
    if every < 1 {
        return Err(malformed());
    }
    Ok(Observation { from, every })
}

/// Reads a whole number of 0 or more.
///
/// # Errors
///
/// A message for clap when the text is no such number, or the number is beyond the type.
pub fn parse_whole<T: TryFrom<u64>>(text: &str) -> core::result::Result<T, String> {
    const TOO_LARGE: &str = "the number is too large";
    if text.is_empty() || !text.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err("give a whole number, 0 or more".to_owned());
    }
    // Digits alone fail to read only for being too many.
    let number: u64 = text.parse().map_err(|_| TOO_LARGE)?;
    T::try_from(number).map_err(|_| TOO_LARGE.to_owned())
}

/// Reads a `--perturb SHARE` flag.
///
/// # Errors
///
/// A message for clap when the flag is not a finite number of 0 or more.
pub fn parse_share(text: &str) -> core::result::Result<f64, String> {
    text.parse::<f64>()
        .ok()
        .filter(|share| share.is_finite() && *share >= 0.0)
        .ok_or_else(|| "give a share such as 0.1, or 0 for the values alone".to_owned())
}

/// Checks an observation against the length of the runs it samples.
///
/// # Errors
///
/// [`CliError::Usage`] when it starts after the last tick or samples a run once only.
pub fn check_observation(observe: Option<Observation>, ticks: u64) -> Result<()> {
    match observe.map(|observe| observe.validate(ticks)) {
        Some(Err(error)) => Err(CliError::usage(format!("--observe: {error}"))),
        Some(Ok(_)) | None => Ok(()),
    }
}

/// Reads an `--objective METRIC:min` or `METRIC:max` flag.
///
/// # Errors
///
/// A message for clap when the flag is not a metric name and a direction.
pub fn parse_objective(text: &str) -> core::result::Result<ObjectiveSpec, String> {
    let (name, direction) = text.rsplit_once(':').ok_or_else(|| {
        format!(
            "{text:?} has no direction: give METRIC:DIRECTION, where the direction is {DIRECTIONS}"
        )
    })?;
    let direction = match direction {
        "min" | "minimise" => Direction::Minimise,
        "max" | "maximise" => Direction::Maximise,
        other => return Err(format!("{other:?} is not a direction: use {DIRECTIONS}")),
    };
    if name.is_empty() {
        return Err("the metric name is empty".to_owned());
    }
    Ok(ObjectiveSpec::new(name, direction))
}

/// The names of the metrics a model reports, read from its instance at the defaults, with each one's statistics when its runs are observed.
///
/// # Errors
///
/// Whatever building the instance or reading its metrics returns.
pub fn metric_names(
    model: &ModelDefinition,
    fixed: &Values,
    observe: Option<Observation>,
) -> Result<Vec<String>> {
    let mut instance = instantiate(model, fixed, 1)?;
    let metrics = instance.metrics()?;
    Ok(if observe.is_some() {
        observed_names(metrics.keys().map(String::as_str))
    } else {
        metrics.into_keys().collect()
    })
}

/// Checks that a model reports a metric. `observing` says how to observe the runs, for a statistic of runs nobody observes.
///
/// # Errors
///
/// [`CliError::Usage`] naming the metrics the model does report, or ending with `observing`.
pub fn require_metric(known: &[String], model: &str, metric: &str, observing: &str) -> Result<()> {
    if known.iter().any(|name| name == metric) {
        return Ok(());
    }
    let reported = known.iter().map(String::as_str);
    Err(CliError::usage(missing_metric(model, reported, metric, observing)))
}

/// How to observe the runs of a search or an analysis of so many ticks, for [`require_metric`].
#[must_use]
pub fn observing_flag(ticks: u64) -> String {
    let window = Observation::suggested(ticks);
    format!("give --observe FROM:EVERY, as in --observe {}:{}", window.from, window.every)
}
