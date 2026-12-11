//! Parameter search over the inputs of a model.
//!
//! Every searcher works on the unit cube: [`decode_unit`](parameter::decode_unit) maps a point of it to parameter values and [`encode_unit`](parameter::encode_unit) maps values back.

pub mod generation;
pub mod objective;
pub mod parameter;
pub mod pareto;
pub mod replicates;
pub mod searcher;
pub mod searchers;
pub mod seeds;
pub mod state;
pub mod tables;
pub mod variation;
