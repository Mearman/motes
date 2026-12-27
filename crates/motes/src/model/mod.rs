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
//! A model is a function returning its [`ModelDefinition`] through [`define_model`], which checks the defaults. Where the model's world needs nothing beyond its [`WorldSpec`](crate::WorldSpec), it also exposes a `..._spec(values, seed)` function, so a saved world can be rebuilt with [`World::restore`](crate::World::restore); initial state that is written after the world is built takes its randomness from a stream separate from the world's own. Its [`ModelInstance`] lists the cell layers a renderer offers and an [`AgentLayerSpec`] for every free kind, saying how its motes are drawn over the cells (the model tests fail for a free kind without one). See [`life`] for the template, and add the model to [`models`].

pub mod ant_foraging;
pub mod canal_builders;
pub mod checks;
pub mod droplets;
pub mod erosion;
pub mod evolution;
pub mod fire_succession;
pub mod flocking;
pub mod forest_fire;
pub mod heat_diffusion;
pub mod heat_seekers;
pub mod heavens_river;
pub mod hex_trails;
pub mod life;
pub mod life_3d;
pub mod life_4d;
pub mod light_competition;
pub mod link;
pub mod particles;
pub mod percolation;
pub mod planet;
pub mod predator_prey;
pub mod projection;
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
pub mod trails;
pub mod virus;
pub mod voting;
pub mod watershed;

mod shared;
mod terrain;
#[cfg(test)]
mod testing;
pub mod torus;

use crate::error::{Error, Result};
use crate::hierarchy::Atlas;
use crate::js;
use crate::orbital::OrbitalBodyKind;
use crate::search::observe::{Observation, observed_metrics};
use crate::search::parameter::{ParameterSpace, ParameterSpec, ParameterValue, Values};
use crate::search::run::Metrics;
use crate::topology::{CellId, Space};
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

/// How the marks of an agent layer are coloured.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "by", rename_all = "camelCase")]
pub enum AgentColour {
    /// A field of the kind mapped through a palette over a range, as a cell layer maps its field.
    #[serde(rename_all = "camelCase")]
    Field {
        /// The field.
        field: String,
        /// How values become colours.
        palette: PaletteName,
        /// The values mapped to the ends of the palette.
        range: LayerRange,
    },
    /// One colour for every mote of the kind: a class of the categorical palette, counted from 0, so the kinds of one model can be told apart.
    Class {
        /// The class.
        class: u32,
    },
}

/// How the marks of an agent layer are sized: a field over a range, its low end drawn at the smallest mark and its high end at the largest.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AgentSize {
    /// The field.
    pub field: String,
    /// The values drawn smallest and largest; values beyond are clamped.
    pub range: LayerRange,
}

/// One drawable layer of free motes: each living mote of a kind drawn as a mark at its position, coloured, optionally sized by a field and optionally pointed along a heading.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AgentLayerSpec {
    /// The free kind whose motes are drawn.
    pub kind: String,
    /// What the layer is called in an interface.
    pub label: String,
    /// How each mark is coloured.
    pub colour: AgentColour,
    /// How each mark is sized; every mark is the same size when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<AgentSize>,
    /// The fields holding the components of each mote's heading, one per coordinate of the space, drawn as an arrow; a mark without a heading is a dot.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub heading: Option<Vec<String>>,
}

impl AgentLayerSpec {
    /// A layer drawing every mote of a kind in one categorical class, the same size and without a heading.
    #[must_use]
    pub fn class(kind: &str, label: &str, class: u32) -> Self {
        Self {
            kind: kind.to_owned(),
            label: label.to_owned(),
            colour: AgentColour::Class { class },
            size: None,
            heading: None,
        }
    }

    /// A layer colouring every mote of a kind by a field.
    #[must_use]
    pub fn field(
        kind: &str,
        label: &str,
        field: &str,
        palette: PaletteName,
        range: LayerRange,
    ) -> Self {
        Self {
            kind: kind.to_owned(),
            label: label.to_owned(),
            colour: AgentColour::Field { field: field.to_owned(), palette, range },
            size: None,
            heading: None,
        }
    }

    /// The layer with its marks sized by a field.
    #[must_use]
    pub fn sized_by(mut self, field: &str, range: LayerRange) -> Self {
        self.size = Some(AgentSize { field: field.to_owned(), range });
        self
    }

    /// The layer with its marks pointed along the heading the fields give, one per coordinate of the space.
    #[must_use]
    pub fn heading(mut self, fields: &[&str]) -> Self {
        self.heading = Some(fields.iter().map(|field| (*field).to_owned()).collect());
        self
    }

    /// Every field the layer reads: the colour's, the size's and the heading's.
    #[must_use]
    pub fn fields(&self) -> Vec<&str> {
        let mut fields = Vec::new();
        if let AgentColour::Field { field, .. } = &self.colour {
            fields.push(field.as_str());
        }
        if let Some(size) = &self.size {
            fields.push(size.field.as_str());
        }
        for field in self.heading.iter().flatten() {
            fields.push(field.as_str());
        }
        fields
    }
}

/// The living motes of an agent layer's kind, for drawing, as one array per quantity aligned by mote.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct AgentData {
    /// The slot of each living mote, ascending.
    pub slots: Vec<CellId>,
    /// The position of each, `dimensions` coordinates each: the embedding of the space, so a lattice coordinate is in cells and a point of a sphere is on the unit sphere.
    pub positions: Vec<f64>,
    /// The value of the colour field of each; empty when the layer draws one class.
    pub colour: Vec<f64>,
    /// The value of the size field of each; empty when the layer has none.
    pub size: Vec<f64>,
    /// The heading of each, `dimensions` components each; empty when the layer has none.
    pub heading: Vec<f64>,
}

/// Snapshot of one orbiting body or macro node for pure viewer rendering.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrbitalBodySnapshot {
    /// Cell ID in the orbital space.
    pub id: CellId,
    /// Human-readable body name.
    pub name: String,
    /// Body classification (star, planet, space dock, or macro sector).
    pub kind: OrbitalBodyKind,
    /// 3D coordinates in astronomical units (`[x, y, z]`).
    pub pos_au: [f64; 3],
    /// Visual radius scale.
    pub radius_vis: f64,
    /// Surface or equilibrium temperature in Kelvin, absent when the model keeps none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub temp_k: Option<f64>,
    /// Surveillance or alert intensity in `[0, 1]`, absent when the model keeps none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alert: Option<f64>,
    /// Estimated population rollup, absent when the model keeps none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub population: Option<f64>,
}

/// One in-flight or active light-speed signal arc between 3D AU endpoints.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrbitalSignalSnapshot {
    /// 3D source position in AU.
    pub from_au: [f64; 3],
    /// 3D destination position in AU.
    pub to_au: [f64; 3],
    /// Signal intensity in `[0, 1]`.
    pub intensity: f64,
    /// Channel identifier.
    pub channel: u16,
}

/// Pure `&self` projection of a multi-scale orbital megastructure system at a tick.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrbitalFrame {
    /// Current simulation tick.
    pub tick: u64,
    /// Orbiting star, planets, docks, and macro sectors.
    pub bodies: Vec<OrbitalBodySnapshot>,
    /// Sampled 3D `(p, q)` torus-knot centerline coordinates in AU.
    pub knot_centerline: Vec<[f64; 3]>,
    /// The segment simulated in detail, the middle one of the simulated window, absent when no part of the ring is simulated in more detail than the rest.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub focus_segment: Option<u64>,
    /// The parameter that chooses the focus segment, absent when none does.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub focus_parameter: Option<String>,
    /// The focus segment, when there is one, then the segments awake in the macro tier, ascending.
    pub active_segments: Vec<u64>,
    /// Segment indices hosting the 9 outer-shell space docks.
    pub dock_segments: Vec<u64>,
    /// Light-speed signal arcs currently in transit.
    pub light_signals: Vec<OrbitalSignalSnapshot>,
    /// The motes of each of the model's agent layers that live among the bodies, at positions in astronomical units: none for a layer whose motes live on another tier.
    pub agents: Vec<AgentData>,
}

/// Pure `&self` projection of one topopolis segment (`0..segments-1`) for 3D cylinder or slice views.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SegmentFrame {
    /// Current simulation tick.
    pub tick: u64,
    /// Segment index around the torus knot.
    pub segment: u64,
    /// Strand index (`0..strands-1`).
    pub strand: u32,
    /// Segment template index, absent when the model has no templates.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub template_id: Option<u32>,
    /// Climate zone index, absent when the model has no climates.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub climate_zone: Option<u32>,
    /// Day/night illumination phase (`0.0` night .. `1.0` day), absent when the model has no day.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub day_phase: Option<f64>,
    /// Axial resolution of the segment grid.
    pub axial_cells: u32,
    /// Circumferential resolution (4 river quadrants).
    pub circ_cells: u32,
    /// Radial shell count.
    pub radial_shells: u32,
    /// Cell field values ordered `(axial * circ_cells + circ) * radial_shells + shell`.
    pub values: Vec<f64>,
    /// Minimum scale value for the selected layer.
    pub min: f64,
    /// Maximum scale value for the selected layer.
    pub max: f64,
    /// The motes of each of the model's agent layers that are inside this segment: none unless the segment is simulated in detail and the layer's motes live there.
    pub agents: Vec<AgentData>,
    /// Whether this segment is the active simulated interior tier.
    pub is_focused: bool,
}

/// Side-effect-free multi-scale inspector for [`Atlas`] models (`&self` only — never mutates [`World`] or snapshots).
pub trait ViewProjector: Send + Sync {
    /// Projects the macro orbital frame (Tier 0) if this model supports orbital viewing.
    ///
    /// # Errors
    ///
    /// Whatever pure reads return.
    fn orbital_frame(&self, atlas: &Atlas) -> Result<Option<OrbitalFrame>>;

    /// Projects one topopolis segment (`0..segments-1`) for the field `layer` without mutating any chunk or state: the field of `kind`, or of the finest kind that has it when no kind is named.
    ///
    /// # Errors
    ///
    /// Whatever pure reads return, or [`Error::OutOfRange`] when `segment` is out of bounds.
    fn segment_frame(
        &self,
        atlas: &Atlas,
        segment: u64,
        layer: &str,
        kind: Option<&str>,
    ) -> Result<Option<SegmentFrame>>;

    /// Reads one cell value inside a projected segment cleanly.
    ///
    /// # Errors
    ///
    /// As [`Self::segment_frame`].
    fn segment_cell_value(
        &self,
        atlas: &Atlas,
        segment: u64,
        layer: &str,
        cell: CellId,
        kind: Option<&str>,
    ) -> Result<f64>;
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

/// Reads a single-tier model's metrics from its world.
pub type Measure = dyn Fn(&mut World) -> Result<Metrics> + Send + Sync;

/// Reads a multi-tier atlas model's metrics purely across all tiers.
pub type AtlasMeasure = dyn Fn(&Atlas) -> Result<Metrics> + Send + Sync;

enum ModelBacking {
    Single { world: World, measure: Arc<Measure> },
    Atlas { atlas: Atlas, measure: Arc<AtlasMeasure>, projector: Arc<dyn ViewProjector> },
}

/// A model brought to life with chosen parameter values and a seed.
pub struct ModelInstance {
    backing: ModelBacking,
    /// The space the model's primary view lives in.
    pub space: Arc<dyn Space>,
    /// The layers a renderer should offer, first the one shown by default.
    pub layers: Vec<LayerSpec>,
    /// The layers of free motes a renderer draws over the cell layer, in drawing order.
    pub agents: Vec<AgentLayerSpec>,
}

impl core::fmt::Debug for ModelInstance {
    fn fmt(&self, formatter: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        formatter
            .debug_struct("ModelInstance")
            .field("tick", &self.tick())
            .field("tiers", &self.tier_count())
            .field("layers", &self.layers)
            .field("agents", &self.agents)
            .finish_non_exhaustive()
    }
}

impl ModelInstance {
    /// A single-tier model instance from its world, space, cell layers, agent layers and measure.
    pub fn new(
        world: World,
        space: Arc<dyn Space>,
        layers: Vec<LayerSpec>,
        agents: Vec<AgentLayerSpec>,
        measure: impl Fn(&mut World) -> Result<Metrics> + Send + Sync + 'static,
    ) -> Self {
        Self {
            backing: ModelBacking::Single { world, measure: Arc::new(measure) },
            space,
            layers,
            agents,
        }
    }

    /// A multi-tier coupled [`Atlas`] model instance with pure `&self` multi-scale projection.
    pub fn new_atlas(
        atlas: Atlas,
        space: Arc<dyn Space>,
        layers: Vec<LayerSpec>,
        agents: Vec<AgentLayerSpec>,
        measure: impl Fn(&Atlas) -> Result<Metrics> + Send + Sync + 'static,
        projector: Arc<dyn ViewProjector>,
    ) -> Self {
        Self {
            backing: ModelBacking::Atlas { atlas, measure: Arc::new(measure), projector },
            space,
            layers,
            agents,
        }
    }

    /// Current simulation tick.
    #[must_use]
    pub const fn tick(&self) -> u64 {
        match &self.backing {
            ModelBacking::Single { world, .. } => world.tick(),
            ModelBacking::Atlas { atlas, .. } => atlas.tick(),
        }
    }

    /// Advances the simulation by one tick.
    ///
    /// # Errors
    ///
    /// Whatever stepping the underlying world or atlas returns.
    pub fn step(&mut self) -> Result<()> {
        match &mut self.backing {
            ModelBacking::Single { world, .. } => world.step(),
            ModelBacking::Atlas { atlas, .. } => atlas.step(),
        }
    }

    /// Advances the simulation by `ticks` ticks.
    ///
    /// # Errors
    ///
    /// As [`Self::step`].
    pub fn run(&mut self, ticks: u64) -> Result<()> {
        match &mut self.backing {
            ModelBacking::Single { world, .. } => world.run(ticks),
            ModelBacking::Atlas { atlas, .. } => atlas.run(ticks),
        }
    }

    /// Observation-invariant v3 snapshot bytes (`MOTE` for single-tier, `MOTA` for multi-tier atlas).
    ///
    /// # Errors
    ///
    /// Whatever serialising the world or atlas returns.
    pub fn serialise(&self) -> Result<Vec<u8>> {
        match &self.backing {
            ModelBacking::Single { world, .. } => world.serialise(),
            ModelBacking::Atlas { atlas, .. } => atlas.serialise(),
        }
    }

    /// Restores state atomically from v3 snapshot bytes.
    ///
    /// # Errors
    ///
    /// Whatever loading into the world or atlas returns.
    pub fn load(&mut self, bytes: &[u8]) -> Result<()> {
        match &mut self.backing {
            ModelBacking::Single { world, .. } => world.load(bytes),
            ModelBacking::Atlas { atlas, .. } => atlas.load(bytes),
        }
    }

    /// The primary [`World`] (tier 0 for multi-tier atlas models).
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] if an atlas unexpectedly has no tier 0.
    pub fn world(&self) -> Result<&World> {
        match &self.backing {
            ModelBacking::Single { world, .. } => Ok(world),
            ModelBacking::Atlas { atlas, .. } => atlas.tier(0),
        }
    }

    /// Mutable access to the primary [`World`] (tier 0 for multi-tier atlas models).
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] if an atlas unexpectedly has no tier 0.
    pub fn world_mut(&mut self) -> Result<&mut World> {
        match &mut self.backing {
            ModelBacking::Single { world, .. } => Ok(world),
            ModelBacking::Atlas { atlas, .. } => atlas.tier_mut(0),
        }
    }

    /// Underlying [`Atlas`] if this model is multi-tier.
    #[must_use]
    pub const fn atlas(&self) -> Option<&Atlas> {
        match &self.backing {
            ModelBacking::Single { .. } => None,
            ModelBacking::Atlas { atlas, .. } => Some(atlas),
        }
    }

    /// Mutable reference to the underlying [`Atlas`] if this model is multi-tier.
    pub const fn atlas_mut(&mut self) -> Option<&mut Atlas> {
        match &mut self.backing {
            ModelBacking::Single { .. } => None,
            ModelBacking::Atlas { atlas, .. } => Some(atlas),
        }
    }

    /// Number of coupled simulation tiers (`1` for single-tier models).
    #[must_use]
    pub const fn tier_count(&self) -> usize {
        match &self.backing {
            ModelBacking::Single { .. } => 1,
            ModelBacking::Atlas { atlas, .. } => atlas.tier_count(),
        }
    }

    /// Reference to tier `index`.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when `index >= tier_count()`.
    pub fn tier(&self, index: usize) -> Result<&World> {
        match &self.backing {
            ModelBacking::Single { world, .. } => {
                if index == 0 {
                    Ok(world)
                } else {
                    Err(Error::OutOfRange(format!("no tier {index} in single-tier model")))
                }
            }
            ModelBacking::Atlas { atlas, .. } => atlas.tier(index),
        }
    }

    /// Mutable reference to tier `index`.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when `index >= tier_count()`.
    pub fn tier_mut(&mut self, index: usize) -> Result<&mut World> {
        match &mut self.backing {
            ModelBacking::Single { world, .. } => {
                if index == 0 {
                    Ok(world)
                } else {
                    Err(Error::OutOfRange(format!("no tier {index} in single-tier model")))
                }
            }
            ModelBacking::Atlas { atlas, .. } => atlas.tier_mut(index),
        }
    }

    /// Reads the living motes of an agent layer purely (`&self`), searching tiers cleanly.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] or [`Error::UnknownKind`] / [`Error::UnknownField`].
    pub fn agent_data(&self, index: usize) -> Result<AgentData> {
        let layer = self.agents.get(index).cloned().ok_or_else(|| {
            Error::OutOfRange(format!("no agent layer {index} of {}", self.agents.len()))
        })?;
        let world = self.find_world_for_kind(&layer.kind)?;
        read_world_agents(world, &layer)
    }

    fn find_world_for_kind(&self, kind: &str) -> Result<&World> {
        match &self.backing {
            ModelBacking::Single { world, .. } => Ok(world),
            ModelBacking::Atlas { atlas, .. } => {
                for tier_idx in (0..atlas.tier_count()).rev() {
                    let w = atlas.tier(tier_idx)?;
                    if w.is_anchored(kind).is_ok() {
                        return Ok(w);
                    }
                }
                atlas.tier(0)
            }
        }
    }

    /// Named metrics summarising the current simulation state.
    ///
    /// # Errors
    ///
    /// Whatever the model's measure returns.
    pub fn metrics(&mut self) -> Result<Metrics> {
        match &mut self.backing {
            ModelBacking::Single { world, measure } => measure(world),
            ModelBacking::Atlas { atlas, measure, .. } => measure(atlas),
        }
    }

    /// Pure `&self` multi-scale orbital frame if supported by this model.
    ///
    /// # Errors
    ///
    /// Whatever the projector returns.
    pub fn orbital_frame(&self) -> Result<Option<OrbitalFrame>> {
        match &self.backing {
            ModelBacking::Single { .. } => Ok(None),
            ModelBacking::Atlas { atlas, projector, .. } => projector.orbital_frame(atlas),
        }
    }

    /// Pure `&self` inspection frame of segment `segment` for the field `layer`, of `kind` or of the finest kind that has it, leaving simulation state & snapshots unchanged.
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
        match &self.backing {
            ModelBacking::Single { .. } => Ok(None),
            ModelBacking::Atlas { atlas, projector, .. } => {
                projector.segment_frame(atlas, segment, layer, kind)
            }
        }
    }

    /// Pure `&self` single-cell read inside any projected segment, of the field [`Self::segment_frame`] draws.
    ///
    /// # Errors
    ///
    /// [`Error::NotAllowed`] when this model has no topopolis projector, or whatever the projector returns.
    pub fn segment_cell_value(
        &self,
        segment: u64,
        layer: &str,
        cell: CellId,
        kind: Option<&str>,
    ) -> Result<f64> {
        match &self.backing {
            ModelBacking::Single { .. } => {
                Err(Error::NotAllowed("model does not support segment inspection".to_owned()))
            }
            ModelBacking::Atlas { atlas, projector, .. } => {
                projector.segment_cell_value(atlas, segment, layer, cell, kind)
            }
        }
    }
}

/// Reads living motes of `layer` purely (`&World`) into [`AgentData`].
///
/// # Errors
///
/// [`Error::UnknownKind`], [`Error::UnknownField`], or [`Error::OutOfRange`].
pub fn read_world_agents(world: &World, layer: &AgentLayerSpec) -> Result<AgentData> {
    read_world_agents_where(world, layer, |_| Ok(true))
}

/// Reads the living motes of `layer` whose position `keep` accepts, as [`read_world_agents`] reads them all.
///
/// # Errors
///
/// As [`read_world_agents`], and whatever `keep` returns.
pub fn read_world_agents_where(
    world: &World,
    layer: &AgentLayerSpec,
    keep: impl Fn(&[f64]) -> Result<bool>,
) -> Result<AgentData> {
    let mut data = AgentData::default();
    for slot in world.living_slots(&layer.kind)? {
        let position = world.position_of(&layer.kind, slot)?;
        if !keep(&position)? {
            continue;
        }
        data.slots.push(slot);
        data.positions.extend(position);
        if let AgentColour::Field { field, .. } = &layer.colour {
            data.colour.push(world.read(&layer.kind, slot, field)?);
        }
        if let Some(size) = &layer.size {
            data.size.push(world.read(&layer.kind, slot, &size.field)?);
        }
        for field in layer.heading.iter().flatten() {
            data.heading.push(world.read(&layer.kind, slot, field)?);
        }
    }
    Ok(data)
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
    instance.run(ticks)?;
    instance.metrics()
}

/// Runs a model for some ticks as [`evaluate_model`] does and also reads its metrics on the way, when `observation` says: the metrics at the end with the statistics of [`observed_metrics`] over the samples.
///
/// Reading the metrics changes nothing a rule reads and draws nothing at random, so the metrics at the end are those of the unobserved run.
///
/// # Errors
///
/// As [`evaluate_model`], and [`Error::Range`] for an observation the run cannot make.
///
/// ```
/// use motes::model::{model_by_id, observe_model};
/// use motes::search::observe::Observation;
/// use motes::search::parameter::Values;
///
/// let life = model_by_id("life")?;
/// let window = Observation { from: 10, every: 5 };
/// let metrics = observe_model(&life, &Values::new(), 1, 30, Some(window))?;
/// assert!(metrics["alive.min"] <= metrics["alive"]);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn observe_model(
    model: &ModelDefinition,
    chosen: &Values,
    seed: u32,
    ticks: u64,
    observation: Option<Observation>,
) -> Result<Metrics> {
    let Some(observation) = observation else {
        return evaluate_model(model, chosen, seed, ticks);
    };
    let Observation { from, every } = observation.validate(ticks)?;
    let mut instance = instantiate(model, chosen, seed)?;
    instance.run(from)?;
    let mut samples = vec![instance.metrics()?];
    while ticks - instance.tick() >= every {
        instance.run(every)?;
        samples.push(instance.metrics()?);
    }
    instance.run(ticks - instance.tick())?;
    observed_metrics(&samples, &instance.metrics()?)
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
        heavens_river::heavens_river()?,
        hex_trails::hex_trails()?,
        life::life()?,
        life_3d::life_3d()?,
        life_4d::life_4d()?,
        light_competition::light_competition()?,
        particles::particles()?,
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
        trails::trails()?,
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
