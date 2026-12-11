//! # motes
//!
//! Agent-based modelling with one primitive for agents and environment, in any number of dimensions, deterministic to the last bit on every platform.
//!
//! A mote is the single primitive: a patch, a turtle and a terrain generator are all motes, anchored to a cell of a [`Space`] or free to move through it. A [`World`] holds the motes of each [`KindSpec`] in structure-of-arrays storage and applies [`SystemSpec`]s to them tick by tick. Every random draw comes from the world's seeded [`Rng`], every elementary function from [`math`], and [`World::serialise`] writes the whole evolving state as bytes from which [`World::restore`] continues the identical run.
#![forbid(unsafe_code)]

pub mod cells_within;
pub mod cubic;
pub mod error;
pub mod geodesic;
pub mod hex;
pub mod js;
pub mod math;
pub mod noise;
pub mod rng;
pub mod topology;
pub mod transfer;

pub use cells_within::cells_within;
pub use error::{Error, Result};
pub use rng::{Rng, RngState};
pub use topology::{Space, Topology};
