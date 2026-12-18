//! # motes
//!
//! Agent-based modelling with one primitive for agents and environment, in any number of dimensions and up to astronomical megastructure scale, deterministic to the last bit on every platform.
//!
//! A mote is the single primitive: a patch, a turtle, a terrain generator, or a megastructure segment are all motes, anchored to a cell of a [`Space`] or free to move through it. A [`World`] holds the motes of each [`KindSpec`] in dense or zero-RAM sparse storage and applies [`SystemSpec`]s to them tick by tick, while [`Atlas`] couples multi-scale tiers deterministically. Every random draw comes from the world's seeded [`Rng`], every elementary function from [`math`], and [`World::serialise`] writes an observation-invariant v3 snapshot from which [`World::restore`] continues the identical run.
//!
//! ```
//! use std::sync::Arc;
//! use motes::cubic::{Axis, CubicLattice, Neighbourhood};
//! use motes::{FieldSpec, KindSpec, SystemSpec, World, WorldSpec};
//!
//! // Heat spreads between the cells of a torus; the total is conserved to the last bit.
//! let space = Arc::new(CubicLattice::new(&[Axis::wrapped(16), Axis::wrapped(16)], Neighbourhood::VonNeumann)?);
//! let cell = KindSpec::anchored("cell").field("heat", FieldSpec::f64(0.0).conserved(1.0 / 1024.0));
//! let spread = SystemSpec::synchronous("spread", "cell", |mote| {
//!     let share = mote.get("heat")? / 8.0;
//!     let slot = mote.slot();
//!     for neighbour in mote.space().neighbours(slot)? {
//!         mote.transfer("heat", slot, neighbour, share)?;
//!     }
//!     Ok(())
//! });
//! let mut world = World::new(WorldSpec { space, seed: 1, kinds: vec![cell], systems: vec![spread] })?;
//! world.write("cell", 0, "heat", 100.0)?;
//! world.run(50)?;
//! assert_eq!(world.total("cell", "heat")?, 100.0);
//! # Ok::<(), motes::Error>(())
//! ```
//!
//! # Features
//!
//! - `search` (on by default): parameter spaces, objectives, replicates, Pareto ranking, the searcher contract and the search driver, in [`search`]. Brings in `serde` and `serde_json`, which the core never uses.
//! - `models` (on by default, implies `search`): the model contract and the library of shipped models, in [`model`].
#![forbid(unsafe_code)]

pub mod cells_within;
pub mod continuous;
pub mod cubic;
pub mod error;
pub mod geodesic;
pub mod hex;
pub mod hierarchy;
pub mod js;
pub mod kind;
pub mod math;
#[cfg(feature = "models")]
pub mod model;
pub mod network;
pub mod noise;
pub mod orbital;
pub mod pen;
pub mod rng;
#[cfg(feature = "search")]
pub mod search;
pub mod snapshot;
mod store;
pub mod topology;
pub mod topopolis;
pub mod transfer;
pub mod world;

pub use cells_within::cells_within;
pub use continuous::{ContinuousAxis, ContinuousSpace};
pub use error::{Error, Result};
pub use hierarchy::{Atlas, AtlasSpec, LedgerBinding, TierCoupling};
pub use kind::{FieldSpec, FieldType, GeneratorSpec, KindSpec, StorageMode};
pub use network::NetworkSpace;
pub use orbital::{OrbitalBodyKind, OrbitalBodySpec, OrbitalSystemSpace};
pub use pen::{MAX_STROKES, Pen, Stroke};
pub use rng::{Rng, RngState};
pub use topology::{
    AxisSummary, CellId, ContinuousAxisSummary, Link, MAX_CELL_ID, OrbitalSystemMeta, Space,
    SpaceKind, Topology, TopopolisMeta,
};
pub use topopolis::{
    CH_COMMS, CH_MONORAIL, CH_RIVER, CH_SPIN_TRANSFER, CH_STAY, CH_SURFACE, TopopolisCoord,
    TopopolisSpace, TopopolisSpec,
};
pub use world::{
    FocusRegion, Pass, Signal, SpawnInit, SystemScope, SystemSpec, TICK_WORK_BUDGET, UpdateMode,
    World, WorldSpec,
};
