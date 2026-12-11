//! The shared test worlds and golden files of the `motes` crate.
//!
//! [`worlds`] holds the models the tests run, [`digest`] the hashes that summarise bytes, and [`golden`] builds the canonical JSON the committed golden files hold, so the files and the test that checks them come from one definition.
#![forbid(unsafe_code)]

pub mod digest;
pub mod golden;
pub mod worlds;
