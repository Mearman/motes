//! Parameter search over the inputs of a model.
//!
//! The parts are spaces of parameters, objectives and constraints, replicated evaluation with common random numbers, Pareto ranking, the [`Searcher`](searcher::Searcher) contract every search strategy implements, and the driver [`run_search`](run::run_search) that ties them to a model.
//!
//! Every searcher works on the unit cube: [`decode_unit`](parameter::decode_unit) maps a point of it to parameter values and [`encode_unit`](parameter::encode_unit) maps values back. A search is a deterministic function of its options, so the same options give the same log, byte for byte, and a search interrupted at any point resumes from its log to the same result.
//!
//! ```
//! use std::sync::Arc;
//! use motes::search::objective::{Direction, ObjectiveSpec};
//! use motes::search::parameter::{ParameterSpace, ParameterSpec};
//! use motes::search::run::{Metrics, SearchOptions, run_search};
//! use motes::search::searchers::random::RandomSearcher;
//!
//! let space = ParameterSpace::new().with("x", ParameterSpec::real(-1.0, 1.0));
//! let options = SearchOptions::new(
//!     space,
//!     vec![ObjectiveSpec::new("square", Direction::Minimise)],
//!     Arc::new(|context| Ok(Box::new(RandomSearcher::new(context.clone())?))),
//!     Arc::new(|values, _seed| {
//!         let x = values.number("x")?;
//!         Ok(Metrics::from([("square".to_owned(), x * x)]))
//!     }),
//!     20,
//!     1,
//!     7,
//! );
//! let result = run_search(&options)?;
//! assert_eq!(result.evaluations.len(), 20);
//! # Ok::<(), motes::Error>(())
//! ```

pub mod analyse;
pub mod check;
pub mod gaussian_process;
pub mod generation;
pub mod linear_algebra;
pub mod objective;
pub mod observe;
pub mod parameter;
pub mod pareto;
pub mod replicates;
pub mod run;
pub mod searcher;
pub mod searchers;
pub mod seeds;
pub mod sensitivity;
pub mod state;
pub mod tables;
pub mod threaded;
pub mod variation;
