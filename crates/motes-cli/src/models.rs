//! `motes models list` and `motes models show`: what the library ships.

use crate::error::{CliError, Result};
use crate::output;
use crate::params::{lookup_model, metric_names};
use motes::model::{LayerRange, LayerSpec, ModelDefinition, instantiate, models};
use motes::search::parameter::{ParameterSpace, ParameterSpec, Values};
use serde::Serialize;
use std::fmt::Write;

#[derive(Serialize)]
struct Listing {
    id: String,
    title: String,
    category: motes::model::ModelCategory,
    summary: String,
}

#[derive(Serialize)]
struct Detail<'a> {
    id: &'a str,
    title: &'a str,
    category: motes::model::ModelCategory,
    summary: &'a str,
    parameters: &'a ParameterSpace,
    defaults: &'a Values,
    layers: &'a [LayerSpec],
    metrics: &'a [String],
    #[serde(rename = "baselineTicks")]
    baseline_ticks: u64,
    tiers: usize,
}

/// The greatest of some widths; nothing to measure is a width of zero.
fn widest(widths: impl Iterator<Item = usize>) -> usize {
    widths.fold(0, usize::max)
}

fn category_name(model: &ModelDefinition) -> Result<String> {
    let value = serde_json::to_value(model.category)?;
    let name = value
        .as_str()
        .ok_or_else(|| CliError::failure(format!("the category of {} is not a name", model.id)))?;
    Ok(name.to_owned())
}

/// Prints every model of the library: as aligned text, or as a JSON array with `json`.
///
/// # Errors
///
/// [`crate::error::CliError::Failure`] when the library cannot list its models or output fails.
pub fn list(json: bool) -> Result<()> {
    let all = models()?;
    if json {
        let listing: Vec<Listing> = all
            .iter()
            .map(|model| Listing {
                id: model.id.clone(),
                title: model.title.clone(),
                category: model.category,
                summary: model.summary.clone(),
            })
            .collect();
        return output::json_line(&listing);
    }
    let categories = all.iter().map(category_name).collect::<Result<Vec<_>>>()?;
    let id_width = widest(all.iter().map(|model| model.id.len()));
    let category_width = widest(categories.iter().map(String::len));
    let mut text = String::new();
    for (model, category) in all.iter().zip(&categories) {
        let _ = writeln!(
            text,
            "{:id_width$}  {category:category_width$}  {}: {}",
            model.id, model.title, model.summary
        );
    }
    output::text(&text)
}

fn describe(spec: &ParameterSpec) -> String {
    match spec {
        ParameterSpec::Real { min, max, scale, unit } => {
            let scale = scale.map_or("", |_| ", logarithmic");
            format!("real {min} to {max}{}{scale}", unit_suffix(unit.as_deref()))
        }
        ParameterSpec::Integer { min, max, unit } => {
            format!("integer {min} to {max}{}", unit_suffix(unit.as_deref()))
        }
        ParameterSpec::Choice { choices } => format!(
            "one of {}",
            choices.iter().map(ToString::to_string).collect::<Vec<_>>().join(", ")
        ),
    }
}

fn unit_suffix(unit: Option<&str>) -> String {
    unit.map_or_else(String::new, |unit| format!(" {unit}"))
}

fn describe_layer(layer: &LayerSpec) -> Result<String> {
    let palette = serde_json::to_value(layer.palette)?;
    let palette = palette.as_str().ok_or_else(|| {
        CliError::failure(format!("the palette of {} is not a name", layer.label))
    })?;
    let range = match layer.range {
        LayerRange::Fixed([low, high]) => format!("{low} to {high}"),
        LayerRange::Auto => "fitted to the view".to_owned(),
    };
    Ok(format!("{} ({}.{}, {} palette, {range})", layer.label, layer.kind, layer.field, palette))
}

/// Prints one model: its parameters with ranges and defaults, its layers, its metrics and its baseline length.
///
/// # Errors
///
/// [`crate::error::CliError::Usage`] for an unknown model; [`crate::error::CliError::Failure`] when the model cannot be built at its defaults or output fails.
pub fn show(id: &str, json: bool) -> Result<()> {
    let model = lookup_model(id)?;
    let instance = instantiate(&model, &Values::new(), 1)?;
    let metrics = metric_names(&model, &Values::new(), None)?;
    let tiers = instance.tier_count();
    if json {
        return output::json_line(&Detail {
            id: &model.id,
            title: &model.title,
            category: model.category,
            summary: &model.summary,
            parameters: &model.parameters,
            defaults: &model.defaults,
            layers: &instance.layers,
            metrics: &metrics,
            baseline_ticks: model.baseline_ticks,
            tiers,
        });
    }
    let mut text = format!(
        "{}: {} ({})\n{}\n\nParameters\n",
        model.id,
        model.title,
        category_name(&model)?,
        model.summary
    );
    let width = widest(model.parameters.names().map(str::len));
    for (name, spec) in model.parameters.iter() {
        let default = model.defaults.get(name).map_or_else(String::new, ToString::to_string);
        let _ = writeln!(text, "  {name:width$}  {}, default {default}", describe(spec));
    }
    text.push_str("\nLayers\n");
    for layer in &instance.layers {
        let _ = writeln!(text, "  {}", describe_layer(layer)?);
    }
    let _ = write!(
        text,
        "\nMetrics\n  {}\n\nThe baseline runs {} ticks.\n",
        metrics.join(", "),
        model.baseline_ticks
    );
    if tiers > 1 {
        let _ = writeln!(text, "The world has {tiers} coupled tiers.");
    }
    output::text(&text)
}
