//! The registered models as plain data, and a model's world as a binding holds it: stepped, measured, saved and read out layer by layer for a renderer.

use motes::model::{
    AgentData, AgentLayerSpec, LayerSpec, ModelCategory, ModelDefinition, ModelInstance,
    OrbitalFrame, SegmentFrame, instantiate, model_by_id, models, resolve_values,
};
use motes::search::parameter::{ParameterSpace, Values};
use motes::search::run::Metrics;
use motes::{CellId, Error, Result, Space, SpaceKind, Stroke, js};
use serde::Serialize;

/// The seed a model is built with to read the layers it offers: a model's layers do not depend on the seed.
const DESCRIPTION_SEED: u32 = 1;
/// Maximum number of cells whose coordinates are eagerly expanded into [`SpaceDescription::centres`].
const MAX_EAGER_CENTRES: u64 = 65_536;
/// Maximum number of anchored cells eagerly returned by [`ModelWorld::layer`].
const MAX_EAGER_LAYER_CELLS: u64 = 262_144;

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
    /// Whether this model runs a coupled multi-tier [`motes::hierarchy::Atlas`] rather than a single-tier world.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub multi_tier: bool,
}

/// Describes one model.
///
/// # Errors
///
/// Whatever building the model at its defaults returns.
pub fn describe(model: &ModelDefinition) -> Result<ModelDescription> {
    let instance = instantiate(model, &Values::new(), DESCRIPTION_SEED)?;
    let multi_tier = instance.tier_count() > 1;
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
        multi_tier,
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

/// The space of a world as a renderer needs it: coordinates per point, cell count, optional centres (only populated for `<= 65,536` cells), axis sizes, and structured space kind.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceDescription {
    /// Coordinates per point.
    pub dimensions: usize,
    /// The number of cells (`< 2^53`).
    pub cell_count: u64,
    /// The centre of each cell in cell order for small spaces (`cell_count <= 65_536`); empty for macro/sparse spaces.
    pub centres: Vec<f64>,
    /// The cells along each axis of a cubic lattice, as [`Space::axis_sizes`] gives them.
    pub axis_sizes: Vec<u64>,
    /// Structured space kind & projection metadata (`cubic`, `hex`, `geodesic`, `network`, `topopolis`, `orbital`).
    pub space_kind: SpaceKind,
}

/// Describes a space without eagerly allocating massive macro spaces.
///
/// # Errors
///
/// Whatever the space returns for a centre or cell count conversion.
pub fn describe_space(space: &dyn Space) -> Result<SpaceDescription> {
    let cell_count = space.cell_count();
    let centres = if cell_count <= MAX_EAGER_CENTRES {
        let count_usize = js::cell_to_usize(cell_count)?;
        let mut out = Vec::with_capacity(count_usize * space.dimensions());
        for cell in 0..cell_count {
            out.extend(space.centre_of(cell)?);
        }
        out
    } else {
        Vec::new()
    };
    Ok(SpaceDescription {
        dimensions: space.dimensions(),
        cell_count,
        centres,
        axis_sizes: space.axis_sizes(),
        space_kind: space.kind(),
    })
}

/// One field of the living motes of a kind, for drawing.
#[derive(Debug, Clone, PartialEq)]
pub struct LayerData {
    /// Whether the kind is anchored: then `slots` holds every cell in order and the positions are the cells' centres.
    pub anchored: bool,
    /// The slot of each living mote, ascending.
    pub slots: Vec<CellId>,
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

    /// Number of coupled simulation tiers (`1` for single-tier models).
    #[must_use]
    pub const fn tier_count(&self) -> usize {
        self.instance.tier_count()
    }

    /// The ticks computed so far.
    #[must_use]
    pub const fn tick(&self) -> u64 {
        self.instance.tick()
    }

    /// Computes `ticks` ticks.
    ///
    /// # Errors
    ///
    /// Whatever a tick returns.
    pub fn run(&mut self, ticks: u64) -> Result<()> {
        self.instance.run(ticks)
    }

    /// The model's metrics now.
    ///
    /// # Errors
    ///
    /// Whatever the model's measure returns.
    pub fn metrics(&mut self) -> Result<Metrics> {
        self.instance.metrics()
    }

    /// The state as observation-invariant v3 snapshot bytes (`MOTE` or `MOTA`).
    ///
    /// # Errors
    ///
    /// Whatever serialising the world or atlas returns.
    pub fn serialise(&self) -> Result<Vec<u8>> {
        self.instance.serialise()
    }

    /// Replaces the state with bytes `serialise` gave for a world of the same model, values and seed.
    ///
    /// # Errors
    ///
    /// [`Error::Snapshot`] when the bytes are not a snapshot of this world's specification.
    pub fn restore(&mut self, bytes: &[u8]) -> Result<()> {
        self.instance.load(bytes)
    }

    /// Describes the world's primary space.
    ///
    /// # Errors
    ///
    /// As [`describe_space`].
    pub fn space(&self) -> Result<SpaceDescription> {
        describe_space(self.instance.space.as_ref())
    }

    /// Describes the space of tier `tier`.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when `tier >= tier_count()`, or whatever [`describe_space`] returns.
    pub fn tier_space(&self, tier: usize) -> Result<SpaceDescription> {
        let world = self.instance.tier(tier)?;
        describe_space(world.space())
    }

    /// Pure `&self` multi-scale orbital frame if supported by this model.
    ///
    /// # Errors
    ///
    /// Whatever the projector returns.
    pub fn orbital_frame(&self) -> Result<Option<OrbitalFrame>> {
        self.instance.orbital_frame()
    }

    /// Pure `&self` window over any segment of a topopolis model without mutating state: its field `layer`, of `kind` or of the finest kind that has it.
    ///
    /// # Errors
    ///
    /// Whatever the projector returns.
    pub fn segment_frame(
        &self,
        segment: u64,
        layer: &str,
        kind: Option<&str>,
    ) -> Result<Option<SegmentFrame>> {
        self.instance.segment_frame(segment, layer, kind)
    }

    /// Pure `&self` single-cell read inside any segment of a multi-scale model, of the field [`Self::segment_frame`] draws.
    ///
    /// # Errors
    ///
    /// [`Error::NotAllowed`] when the model has no topopolis projector, or whatever the projector returns.
    pub fn inspect_segment_cell(
        &self,
        segment: u64,
        layer: &str,
        cell: CellId,
        kind: Option<&str>,
    ) -> Result<f64> {
        self.instance.segment_cell_value(segment, layer, cell, kind)
    }

    /// The cell of the world's primary space containing a point, as [`Space::cell_containing`].
    ///
    /// # Errors
    ///
    /// [`Error::InvalidArgument`] when the point does not have the space's number of coordinates.
    pub fn cell_containing(&self, point: &[f64]) -> Result<Option<CellId>> {
        self.instance.space.cell_containing(point)
    }

    /// The centre of a cell of the world's primary space, as [`Space::centre_of`]: for a space of any size, where [`SpaceDescription::centres`] lists only a small one's.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] for a cell the space does not have.
    pub fn centre_of(&self, cell: CellId) -> Result<Vec<f64>> {
        self.instance.space.centre_of(cell)
    }

    /// Reads one field of every living mote of a kind from the owning tier (searching finest-to-coarsest).
    ///
    /// # Errors
    ///
    /// [`Error::UnknownKind`], [`Error::UnknownField`], or [`Error::NotAllowed`] for macro anchored layers exceeding `262_144` cells.
    pub fn layer(&mut self, kind: &str, field: &str) -> Result<LayerData> {
        let mut target_tier = None;
        for tier_idx in (0..self.instance.tier_count()).rev() {
            let world = self.instance.tier(tier_idx)?;
            if world.is_anchored(kind).is_ok() {
                target_tier = Some(tier_idx);
                break;
            }
        }
        let tier_idx = target_tier.ok_or_else(|| Error::UnknownKind(kind.to_owned()))?;
        let world = self.instance.tier(tier_idx)?;
        let anchored = world.is_anchored(kind)?;
        if anchored && world.space().cell_count() > MAX_EAGER_LAYER_CELLS {
            return Err(Error::NotAllowed(format!(
                "kind {kind} spans {} cells; use segment_frame for windowed inspection",
                world.space().cell_count()
            )));
        }
        let slots = world.living_slots(kind)?;
        let mut values = Vec::with_capacity(slots.len());
        let mut positions = Vec::new();
        for &slot in &slots {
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

    /// The drawing of the primary world (tier 0 of an atlas): every stroke drawn and not cleared, in the order drawn.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] if an atlas has no tier 0.
    pub fn strokes(&self) -> Result<&[Stroke]> {
        Ok(self.instance.world()?.strokes())
    }
}
