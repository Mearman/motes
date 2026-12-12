//! The registered models as plain data, and a model's world as a binding holds it: stepped, measured, saved and read out layer by layer for a renderer.

use motes::model::{
    AgentData, AgentLayerSpec, LayerSpec, ModelCategory, ModelDefinition, ModelInstance,
    instantiate, model_by_id, models, resolve_values,
};
use motes::search::parameter::{ParameterSpace, Values};
use motes::search::run::Metrics;
use motes::{Error, Result, Space};
use serde::Serialize;

/// The seed a model is built with to read the layers it offers: a model's layers do not depend on the seed.
const DESCRIPTION_SEED: u32 = 1;

/// A registered model as plain data: everything a gallery, a form of sliders or a search needs.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelDescription {
    /// The stable identifier.
    pub id: String,
    /// The title.
    pub title: String,
    /// What the model shows.
    pub summary: String,
    /// The family it belongs to.
    pub category: ModelCategory,
    /// The parameters in display order, each with its kind, range or choices, scale and unit.
    pub parameters: ParameterSpace,
    /// The value of every parameter when none is chosen.
    pub defaults: Values,
    /// The ticks of the stored baseline.
    pub baseline_ticks: u64,
    /// The layers a renderer offers at the defaults, first the one shown by default.
    pub layers: Vec<LayerSpec>,
    /// The layers of free motes a renderer draws over the cell layer, in drawing order.
    pub agent_layers: Vec<AgentLayerSpec>,
}

/// Describes one model.
///
/// # Errors
///
/// Whatever building the model at its defaults returns.
pub fn describe(model: &ModelDefinition) -> Result<ModelDescription> {
    let instance = instantiate(model, &Values::new(), DESCRIPTION_SEED)?;
    Ok(ModelDescription {
        id: model.id.clone(),
        title: model.title.clone(),
        summary: model.summary.clone(),
        category: model.category,
        parameters: model.parameters.clone(),
        defaults: model.defaults.clone(),
        baseline_ticks: model.baseline_ticks,
        layers: instance.layers,
        agent_layers: instance.agents,
    })
}

/// Describes the registered model with an id, building only that model.
///
/// # Errors
///
/// [`Error::Range`] for an unknown id; as [`describe`].
pub fn describe_model(id: &str) -> Result<ModelDescription> {
    describe(&model_by_id(id)?)
}

/// Runs a registered model with values over its defaults for `ticks` ticks, its baseline ticks when `None`, and reads its metrics.
///
/// # Errors
///
/// As [`ModelWorld::new`], and whatever a tick or the measure returns.
pub fn evaluate(id: &str, chosen: &Values, seed: u32, ticks: Option<u64>) -> Result<Metrics> {
    let mut world = ModelWorld::new(id, chosen, seed)?;
    let count = match ticks {
        Some(count) => count,
        None => model_by_id(id)?.baseline_ticks,
    };
    world.run(count)?;
    world.metrics()
}

/// Every registered model, in the registry's order.
///
/// # Errors
///
/// As [`describe`].
pub fn list_models() -> Result<Vec<ModelDescription>> {
    models()?.iter().map(describe).collect()
}

/// The space of a world as a renderer needs it: the number of coordinates of a point, the number of cells, the centre of every cell and the axis sizes of a lattice.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceDescription {
    /// Coordinates per point.
    pub dimensions: usize,
    /// The number of cells.
    pub cell_count: usize,
    /// The centre of each cell in cell order, `dimensions` coordinates each.
    pub centres: Vec<f64>,
    /// The cells along each axis of a cubic lattice, as [`Space::axis_sizes`] gives them.
    pub axis_sizes: Vec<usize>,
}

/// Describes a space.
///
/// # Errors
///
/// Whatever the space returns for a centre, which a valid space never does.
pub fn describe_space(space: &dyn Space) -> Result<SpaceDescription> {
    let mut centres = Vec::with_capacity(space.cell_count() * space.dimensions());
    for cell in 0..space.cell_count() {
        centres.extend(space.centre_of(cell)?);
    }
    Ok(SpaceDescription {
        dimensions: space.dimensions(),
        cell_count: space.cell_count(),
        centres,
        axis_sizes: space.axis_sizes(),
    })
}

/// One field of the living motes of a kind, for drawing.
#[derive(Debug, Clone, PartialEq)]
pub struct LayerData {
    /// Whether the kind is anchored: then `slots` holds every cell in order and the positions are the cells' centres.
    pub anchored: bool,
    /// The slot of each living mote, ascending.
    pub slots: Vec<u32>,
    /// The field's value for each, aligned with `slots`.
    pub values: Vec<f64>,
    /// The position of each free mote, `dimensions` coordinates each; empty for an anchored kind.
    pub positions: Vec<f64>,
}

/// A model built with chosen values and a seed, as a binding holds it.
#[derive(Debug)]
pub struct ModelWorld {
    id: String,
    values: Values,
    seed: u32,
    instance: ModelInstance,
}

impl ModelWorld {
    /// The model's world at tick 0, with `chosen` over the model's defaults.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] for an unknown model or a value it refuses; whatever building it returns.
    pub fn new(id: &str, chosen: &Values, seed: u32) -> Result<Self> {
        let model = model_by_id(id)?;
        let values = resolve_values(&model, chosen)?;
        let instance = instantiate(&model, &values, seed)?;
        Ok(Self { id: model.id, values, seed, instance })
    }

    /// The model's id.
    #[must_use]
    pub fn id(&self) -> &str {
        &self.id
    }

    /// The value of every parameter, the defaults included.
    #[must_use]
    pub const fn values(&self) -> &Values {
        &self.values
    }

    /// The seed the world was built with.
    #[must_use]
    pub const fn seed(&self) -> u32 {
        self.seed
    }

    /// The layers a renderer offers, first the one shown by default.
    #[must_use]
    pub fn layers(&self) -> &[LayerSpec] {
        &self.instance.layers
    }

    /// The layers of free motes a renderer draws over the cell layer, in drawing order.
    #[must_use]
    pub fn agent_layers(&self) -> &[AgentLayerSpec] {
        &self.instance.agents
    }

    /// The ticks computed so far.
    #[must_use]
    pub const fn tick(&self) -> u64 {
        self.instance.world.tick()
    }

    /// Computes `ticks` ticks.
    ///
    /// # Errors
    ///
    /// Whatever a tick returns.
    pub fn run(&mut self, ticks: u64) -> Result<()> {
        self.instance.world.run(ticks)
    }

    /// The model's metrics now.
    ///
    /// # Errors
    ///
    /// Whatever the model's measure returns.
    pub fn metrics(&mut self) -> Result<Metrics> {
        self.instance.metrics()
    }

    /// The state as bytes.
    ///
    /// # Errors
    ///
    /// As [`motes::World::serialise`].
    pub fn serialise(&self) -> Result<Vec<u8>> {
        self.instance.world.serialise()
    }

    /// Replaces the state with bytes `serialise` gave for a world of the same model, values and seed.
    ///
    /// # Errors
    ///
    /// [`Error::Snapshot`] when the bytes are not a snapshot of this world's specification.
    pub fn restore(&mut self, bytes: &[u8]) -> Result<()> {
        self.instance.world.load(bytes)
    }

    /// Describes the world's space.
    ///
    /// # Errors
    ///
    /// As [`describe_space`].
    pub fn space(&self) -> Result<SpaceDescription> {
        describe_space(self.instance.space.as_ref())
    }

    /// The cell of the world's space containing a point, as [`Space::cell_containing`]: on a cubic lattice a cell's centre is its integer coordinates, so this also finds the cell at coordinates.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidArgument`] when the point does not have the space's number of coordinates.
    pub fn cell_containing(&self, point: &[f64]) -> Result<Option<usize>> {
        self.instance.space.cell_containing(point)
    }

    /// Reads one field of every living mote of a kind.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`] or [`Error::UnknownField`]; [`Error::OutOfRange`] when a slot does not fit 32 bits.
    pub fn layer(&mut self, kind: &str, field: &str) -> Result<LayerData> {
        let world = &mut self.instance.world;
        let anchored = world.is_anchored(kind)?;
        let living = world.living_slots(kind)?;
        let mut slots = Vec::with_capacity(living.len());
        let mut values = Vec::with_capacity(living.len());
        let mut positions = Vec::new();
        for slot in living {
            slots.push(
                u32::try_from(slot)
                    .map_err(|_| Error::OutOfRange(format!("slot {slot} exceeds 32 bits")))?,
            );
            values.push(world.read(kind, slot, field)?);
            if !anchored {
                positions.extend(world.position_of(kind, slot)?);
            }
        }
        Ok(LayerData { anchored, slots, values, positions })
    }

    /// Reads the living motes of an agent layer: their slots, positions and the fields the layer draws.
    ///
    /// # Errors
    ///
    /// As [`ModelInstance::agent_data`].
    pub fn agents(&mut self, index: usize) -> Result<AgentData> {
        self.instance.agent_data(index)
    }
}
