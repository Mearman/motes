//! Models: a named set of parameters and a function that builds a world from chosen values, and the library of shipped models.
//!
//! Parameters are declared once in a [`ModelDefinition`] and drive the sliders of an interface, a share link, command-line flags and the search space alike. [`evaluate_model`] is what a search calls as its model and what the stored baselines pin.
//!
//! ```
//! use motes::model::{evaluate_model, model_by_id};
//! use motes::search::parameter::Values;
//!
//! let life = model_by_id("life")?;
//! let metrics = evaluate_model(&life, &Values::new().with("size", 16.0), 1, 10)?;
//! assert!(metrics["density"] <= 1.0);
//! # Ok::<(), motes::Error>(())
//! ```
//!
//! # Writing a model
//!
//! A model is a function returning its [`ModelDefinition`] through [`define_model`], which checks the defaults. Where the model's world needs nothing beyond its [`WorldSpec`](crate::WorldSpec), it also exposes a `..._spec(values, seed)` function, so a saved world can be rebuilt with [`World::restore`](crate::World::restore); initial state that is written after the world is built takes its randomness from a stream separate from the world's own. See [`life`] for the template, and add the model to [`models`].

pub mod ant_foraging;
pub mod canal_builders;
pub mod droplets;
pub mod erosion;
pub mod evolution;
pub mod fire_succession;
pub mod flocking;
pub mod forest_fire;
pub mod heat_diffusion;
pub mod heat_seekers;
pub mod life;
pub mod life_3d;
pub mod life_4d;
pub mod light_competition;
pub mod percolation;
pub mod planet;
pub mod predator_prey;
pub mod rabbits_grass;
pub mod rain_flow;
pub mod reaction_diffusion;
pub mod reservoir_valley;
pub mod sandpile;
pub mod seed_dispersal;
pub mod segregation;
pub mod slime_mould;
pub mod sugarscape;
pub mod termites;
pub mod terrain_dig;
pub mod traffic;
pub mod virus;
pub mod voting;
pub mod watershed;

mod shared;
mod terrain;
#[cfg(test)]
mod testing;
mod torus;

use crate::error::{Error, Result};
use crate::js;
use crate::search::parameter::{ParameterSpace, ParameterSpec, ParameterValue, Values};
use crate::search::run::Metrics;
use crate::topology::Space;
use crate::world::World;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

/// How a field is turned into colour. Names only: the renderer owns the actual colours, so a model says what the numbers mean and every renderer draws it consistently.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PaletteName {
    /// Two colours, for a field that is 0 or 1.
    Binary,
    /// Distinct colours for distinct integer values.
    Categorical,
    /// Two hues either side of a neutral middle.
    Diverging,
    /// One hue from light to dark.
    Sequential,
    /// Land from low to high.
    Terrain,
    /// Water from shallow to deep.
    Water,
}

/// The values mapped to the ends of a palette.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum LayerRange {
    /// A fixed `[low, high]`.
    Fixed([f64; 2]),
    /// Fitted to what is on screen, written `"auto"`.
    #[serde(with = "auto")]
    Auto,
}

mod auto {
    use serde::{Deserialize, Deserializer, Serializer, de};

    pub fn serialize<S: Serializer>(serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str("auto")
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(deserializer: D) -> Result<(), D::Error> {
        let text = String::deserialize(deserializer)?;
        if text == "auto" { Ok(()) } else { Err(de::Error::custom("expected \"auto\"")) }
    }
}

/// One drawable layer of a model: a field of a kind, mapped through a palette over a range.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LayerSpec {
    /// The kind whose motes are drawn.
    pub kind: String,
    /// The field to draw.
    pub field: String,
    /// What the layer is called in an interface.
    pub label: String,
    /// How values become colours.
    pub palette: PaletteName,
    /// The values mapped to the ends of the palette.
    pub range: LayerRange,
}

/// The family a model belongs to, for browsing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ModelCategory {
    /// Many agents acting together.
    Collective,
    /// Populations and their environment.
    Ecology,
    /// Flows and diffusion.
    Fluids,
    /// Cellular automata and lattice processes.
    Lattice,
    /// Growth of plants.
    Plants,
    /// Demonstrations of the engine.
    Showcase,
    /// People and their interactions.
    Social,
}

/// Reads a model's metrics from its world.
pub type Measure = dyn Fn(&mut World) -> Result<Metrics> + Send + Sync;

/// A model brought to life with chosen parameter values and a seed.
pub struct ModelInstance {
    /// The world, at tick 0 with the model's initial state in place.
    pub world: World,
    /// The space the world lives in.
    pub space: Arc<dyn Space>,
    /// The layers a renderer should offer, first the one shown by default.
    pub layers: Vec<LayerSpec>,
    measure: Arc<Measure>,
}

impl core::fmt::Debug for ModelInstance {
    fn fmt(&self, formatter: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        formatter
            .debug_struct("ModelInstance")
            .field("world", &self.world)
            .field("layers", &self.layers)
            .finish_non_exhaustive()
    }
}

impl ModelInstance {
    /// An instance from its world, space, layers and the function that reads its metrics.
    pub fn new(
        world: World,
        space: Arc<dyn Space>,
        layers: Vec<LayerSpec>,
        measure: impl Fn(&mut World) -> Result<Metrics> + Send + Sync + 'static,
    ) -> Self {
        Self { world, space, layers, measure: Arc::new(measure) }
    }

    /// Named numbers that summarise the current state: what a search optimises, what an interface plots and what the stored baselines pin. Reading may realise generated chunks, hence `&mut self`.
    ///
    /// # Errors
    ///
    /// Whatever the model's measure returns.
    pub fn metrics(&mut self) -> Result<Metrics> {
        (self.measure)(&mut self.world)
    }
}

/// Builds a model's instance from a value for every parameter and a seed.
pub type Build = dyn Fn(&Values, u32) -> Result<ModelInstance> + Send + Sync;

/// A model of the library.
#[derive(Clone)]
pub struct ModelDefinition {
    /// A stable identifier, lower-case words joined by hyphens, used in links.
    pub id: String,
    /// The title shown in an interface.
    pub title: String,
    /// One or two sentences on what the model shows.
    pub summary: String,
    /// The family it belongs to.
    pub category: ModelCategory,
    /// The parameters a user or a search may change, in display order.
    pub parameters: ParameterSpace,
    /// The value of every parameter when none is chosen.
    pub defaults: Values,
    /// How many ticks the stored baseline of this model runs.
    pub baseline_ticks: u64,
    /// Builds the instance at tick 0 from a value for every parameter and a seed.
    pub build: Arc<Build>,
}

impl core::fmt::Debug for ModelDefinition {
    fn fmt(&self, formatter: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        formatter
            .debug_struct("ModelDefinition")
            .field("id", &self.id)
            .field("title", &self.title)
            .field("category", &self.category)
            .field("parameters", &self.parameters)
            .field("defaults", &self.defaults)
            .field("baseline_ticks", &self.baseline_ticks)
            .finish_non_exhaustive()
    }
}

/// Checks a model's declaration and returns it.
///
/// # Errors
///
/// [`Error::Range`] when a default is missing, names no parameter or is outside its parameter's range.
pub fn define_model(model: ModelDefinition) -> Result<ModelDefinition> {
    resolve_values(&model, &Values::new())?;
    Ok(model)
}

fn check(
    model: &ModelDefinition,
    name: &str,
    spec: &ParameterSpec,
    value: &ParameterValue,
) -> Result<()> {
    let fail = |reason: String| Error::Range(format!("{}.{name}: {reason}", model.id));
    let (min, max, integer) = match spec {
        ParameterSpec::Choice { choices } => {
            if choices.iter().any(|choice| choice.same_value_zero(value)) {
                return Ok(());
            }
            return Err(fail(format!("{value} is not one of the choices")));
        }
        ParameterSpec::Integer { min, max, .. } => (*min, *max, true),
        ParameterSpec::Real { min, max, .. } => (*min, *max, false),
    };
    let number = value
        .as_number()
        .filter(|number| number.is_finite())
        .ok_or_else(|| fail("a number is required".to_owned()))?;
    if integer && !js::is_integer(number) {
        return Err(fail("an integer is required".to_owned()));
    }
    if number < min || number > max {
        return Err(fail(format!("{number} is outside [{min}, {max}]")));
    }
    Ok(())
}

/// Merges chosen values over a model's defaults and validates every one, giving a value for every parameter in declaration order.
///
/// # Errors
///
/// [`Error::Range`] when a parameter has neither a chosen value nor a default, a chosen name is not a parameter, or a value is outside its parameter's range.
pub fn resolve_values(model: &ModelDefinition, chosen: &Values) -> Result<Values> {
    let mut values = Values::new();
    for (name, spec) in model.parameters.iter() {
        let value = chosen.get(name).or_else(|| model.defaults.get(name)).ok_or_else(|| {
            Error::Range(format!("{}.{name} has no default and no chosen value", model.id))
        })?;
        check(model, name, spec, value)?;
        values.insert(name, value.clone());
    }
    if let Some(unknown) = chosen.names().find(|name| model.parameters.get(name).is_none()) {
        return Err(Error::Range(format!("{} has no parameter {unknown}", model.id)));
    }
    Ok(values)
}

/// Builds a model with chosen values over its defaults: the instance at tick 0.
///
/// # Errors
///
/// As [`resolve_values`], and whatever the model's build returns.
pub fn instantiate(model: &ModelDefinition, chosen: &Values, seed: u32) -> Result<ModelInstance> {
    (model.build)(&resolve_values(model, chosen)?, seed)
}

/// Runs a model for some ticks and reads its metrics: the function a search calls as its model, and the one the baselines pin.
///
/// # Errors
///
/// As [`instantiate`], and whatever a tick or the measure returns.
pub fn evaluate_model(
    model: &ModelDefinition,
    chosen: &Values,
    seed: u32,
    ticks: u64,
) -> Result<Metrics> {
    let mut instance = instantiate(model, chosen, seed)?;
    instance.world.run(ticks)?;
    instance.metrics()
}

/// Every model of the library, in the order a gallery lists them (alphabetical by id).
///
/// # Errors
///
/// [`Error::Range`] when a shipped model's declaration is invalid, which the crate's tests rule out.
pub fn models() -> Result<Vec<ModelDefinition>> {
    Ok(vec![
        ant_foraging::ant_foraging()?,
        canal_builders::canal_builders()?,
        droplets::droplets()?,
        erosion::erosion()?,
        evolution::evolution()?,
        fire_succession::fire_succession()?,
        flocking::flocking()?,
        forest_fire::forest_fire()?,
        heat_diffusion::heat_diffusion()?,
        heat_seekers::heat_seekers()?,
        life::life()?,
        life_3d::life_3d()?,
        life_4d::life_4d()?,
        light_competition::light_competition()?,
        percolation::percolation()?,
        planet::planet()?,
        predator_prey::predator_prey()?,
        rabbits_grass::rabbits_grass()?,
        rain_flow::rain_flow()?,
        reaction_diffusion::reaction_diffusion()?,
        reservoir_valley::reservoir_valley()?,
        sandpile::sandpile()?,
        seed_dispersal::seed_dispersal()?,
        segregation::segregation()?,
        slime_mould::slime_mould()?,
        sugarscape::sugarscape()?,
        termites::termites()?,
        terrain_dig::terrain_dig()?,
        traffic::traffic()?,
        virus::virus()?,
        voting::voting()?,
        watershed::watershed()?,
    ])
}

/// The model with an identifier.
///
/// # Errors
///
/// [`Error::Range`] when no model has the identifier.
pub fn model_by_id(id: &str) -> Result<ModelDefinition> {
    models()?
        .into_iter()
        .find(|model| model.id == id)
        .ok_or_else(|| Error::Range(format!("no model has the id {id}")))
}
