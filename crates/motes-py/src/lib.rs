//! The Python bindings of the `motes` engine: the extension module `motes._motes`, which the package `motes` re-exports.
//!
//! Behaviours are Python callables the engine calls once per mote with a `mote` and a `context`; both act on the pass of the behaviour running on the calling thread (see [`motes_host`]), so they hold no reference into the engine between calls. A run releases the interpreter lock and each behaviour call takes it back, so other Python threads progress while a world steps.
#![forbid(unsafe_code)]

mod behaviour;
mod errors;
mod functions;
mod scenario;
mod spaces;
mod world;

use pyo3::prelude::*;

/// The `motes._motes` module.
#[pymodule]
#[pyo3(name = "_motes")]
fn motes_module(module: &Bound<'_, PyModule>) -> PyResult<()> {
    let py = module.py();
    module.add_class::<spaces::Axis>()?;
    module.add_class::<spaces::CubicLattice>()?;
    module.add_class::<spaces::SmallWorld>()?;
    module.add_class::<spaces::HexLattice>()?;
    module.add_class::<spaces::GeodesicSphere>()?;
    module.add_class::<world::Generator>()?;
    module.add_class::<world::Field>()?;
    module.add_class::<world::Kind>()?;
    module.add_class::<world::System>()?;
    module.add_class::<world::WorldSpec>()?;
    module.add_class::<world::World>()?;
    module.add_class::<behaviour::Mote>()?;
    module.add_class::<behaviour::Context>()?;
    module.add_class::<behaviour::WorldRng>()?;
    module.add_class::<functions::Rng>()?;
    module.add_class::<scenario::ModelWorld>()?;
    module.add_class::<scenario::Search>()?;
    module.add_function(wrap_pyfunction!(scenario::list_models, module)?)?;
    module.add_function(wrap_pyfunction!(scenario::evaluate_model, module)?)?;
    module.add_function(wrap_pyfunction!(scenario::run_model_search, module)?)?;
    module.add_function(wrap_pyfunction!(scenario::evaluate_search_run, module)?)?;
    module.add_function(wrap_pyfunction!(scenario::describe_model, module)?)?;
    module.add_function(wrap_pyfunction!(scenario::merge_logs, module)?)?;
    module.add_function(wrap_pyfunction!(scenario::summarise_search_log, module)?)?;
    module.add_function(wrap_pyfunction!(scenario::analysis_runs, module)?)?;
    module.add_function(wrap_pyfunction!(scenario::analysis_finish, module)?)?;
    module.add_function(wrap_pyfunction!(scenario::run_model_analysis, module)?)?;
    module.add("MotesError", py.get_type::<errors::MotesError>())?;
    module.add("InvalidArgumentError", py.get_type::<errors::InvalidArgumentError>())?;
    module.add("InvalidSpecError", py.get_type::<errors::InvalidSpecError>())?;
    module.add("UnknownKindError", py.get_type::<errors::UnknownKindError>())?;
    module.add("UnknownFieldError", py.get_type::<errors::UnknownFieldError>())?;
    module.add("OutOfRangeError", py.get_type::<errors::OutOfRangeError>())?;
    module.add("NotAllowedError", py.get_type::<errors::NotAllowedError>())?;
    module.add("SnapshotError", py.get_type::<errors::SnapshotError>())?;
    module.add("DEFAULT_QUANTUM", motes::transfer::DEFAULT_QUANTUM)?;
    module.add("MAX_TRIG_ARGUMENT", motes::math::MAX_TRIG_ARGUMENT)?;
    module.add_function(wrap_pyfunction!(functions::sin, module)?)?;
    module.add_function(wrap_pyfunction!(functions::cos, module)?)?;
    module.add_function(wrap_pyfunction!(functions::tan, module)?)?;
    module.add_function(wrap_pyfunction!(functions::asin, module)?)?;
    module.add_function(wrap_pyfunction!(functions::acos, module)?)?;
    module.add_function(wrap_pyfunction!(functions::atan, module)?)?;
    module.add_function(wrap_pyfunction!(functions::atan2, module)?)?;
    module.add_function(wrap_pyfunction!(functions::exp, module)?)?;
    module.add_function(wrap_pyfunction!(functions::log, module)?)?;
    module.add_function(wrap_pyfunction!(functions::power, module)?)?;
    module.add_function(wrap_pyfunction!(functions::pow_int, module)?)?;
    module.add_function(wrap_pyfunction!(functions::exact_power_of_two, module)?)?;
    module.add_function(wrap_pyfunction!(functions::hypot, module)?)?;
    module.add_function(wrap_pyfunction!(functions::cbrt, module)?)?;
    module.add_function(wrap_pyfunction!(functions::hash_to_unit, module)?)?;
    module.add_function(wrap_pyfunction!(functions::value_noise, module)?)?;
    module.add_function(wrap_pyfunction!(functions::fractal_noise, module)?)?;
    module.add_function(wrap_pyfunction!(functions::mean_nearest_neighbour, module)?)?;
    module.add_function(wrap_pyfunction!(functions::group_sizes, module)?)?;
    module.add_function(wrap_pyfunction!(functions::seed_state, module)?)?;
    module.add_function(wrap_pyfunction!(functions::settle_transfers, module)?)?;
    Ok(())
}
