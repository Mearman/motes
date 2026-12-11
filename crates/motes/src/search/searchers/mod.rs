//! The search strategies. Each implements [`Searcher`](crate::search::searcher::Searcher) and follows its constructor convention.

pub mod annealing;
pub mod bayesian;
pub mod cmaes;
pub mod genetic;
pub mod grid;
pub mod latin_hypercube;
pub mod nsga2;
pub mod random;
pub mod reproduction;
pub mod sobol;
