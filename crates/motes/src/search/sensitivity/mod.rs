//! Global sensitivity analysis on the unit cube: which parameters a model's output depends on.
//!
//! [`morris`] screens cheaply by elementary effects and [`sobol_indices`] apportions the output variance by the Saltelli scheme with bootstrap intervals. Both work on functions of a point of the unit cube.

pub mod morris;
pub mod sobol_indices;
