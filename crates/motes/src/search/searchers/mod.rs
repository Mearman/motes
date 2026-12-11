//! The search strategies. Each implements [`Searcher`](crate::search::searcher::Searcher) and follows its constructor convention.

pub mod annealing;
pub mod grid;
pub mod latin_hypercube;
pub mod random;
pub mod sobol;
