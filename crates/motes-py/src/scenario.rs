//! The registered models, their worlds, and searches and analyses over them, as plain Python data.
//!
//! Requests are Python dicts and lists written to JSON text by the standard library's `json.dumps` (which keeps `-0.0` and every double's digits) and read by the engine; results are the engine's JSON text read back by `json.loads`, so every float keeps its bits and the data matches the other bindings key for key. The work is [`motes_host`]'s, shared with the WebAssembly package. Model runs release the interpreter lock.

use crate::errors::{ValidCellId, lock_mutex, py_result};
use crate::world::Stroke;
use motes::search::observe::observed_metrics;
use motes::search::parameter::Values;
use motes::search::run::{EvaluationRecord, Metrics};
use motes::{CellId, Error};
use motes_host::analysis::{
    AnalysisRequest, merge_analysis_logs, run_model_analysis as analyse, run_model_analysis_shard,
};
use motes_host::link::{self, LinkSubject};
use motes_host::request::{SearchRequest, parse, write};
use motes_host::scenario::{
    ModelWorld as EngineModelWorld, describe_model as describe, evaluate,
    list_models as describe_models,
};
use motes_host::stepped::{
    RunRequest, SteppedSearch, evaluate_run, merge_logs as merge, run_model_search as search,
};
use motes_host::summary::summarise_log;
use pyo3::prelude::*;
use pyo3::types::{PyBytes, PyDict};
use std::sync::{Mutex, MutexGuard};

/// Python data as JSON text, by `json.dumps`.
fn dumps(data: &Bound<'_, PyAny>) -> PyResult<String> {
    let py = data.py();
    py.import("json")?.call_method1("dumps", (data,))?.extract()
}

/// An engine result as Python data: its JSON text read by `json.loads`.
pub fn loads<T: serde::Serialize>(py: Python<'_>, result: Result<T, Error>) -> PyResult<Py<PyAny>> {
    let text = py_result(result.and_then(|value| write(&value)))?;
    Ok(py.import("json")?.call_method1("loads", (text,))?.unbind())
}

/// Reads Python data into a request type.
pub fn read<T: for<'de> serde::Deserialize<'de>>(data: &Bound<'_, PyAny>) -> PyResult<T> {
    py_result(parse(&dumps(data)?))
}

fn locked<T>(mutex: &Mutex<T>) -> PyResult<MutexGuard<'_, T>> {
    lock_mutex(mutex, "busy: another thread is using it")
}

/// Every registered model as a list of dicts, in the registry's order.
#[pyfunction]
pub fn list_models(py: Python<'_>) -> PyResult<Py<PyAny>> {
    loads(py, describe_models())
}

/// The registered model with an id, as a dict, building only that model.
#[pyfunction]
pub fn describe_model(py: Python<'_>, model_id: &str) -> PyResult<Py<PyAny>> {
    loads(py, describe(model_id))
}

/// Builds a model with values over its defaults, runs it `ticks` ticks (its baseline ticks when `None`) from `seed` and returns its metrics, with the interpreter lock released.
#[pyfunction]
#[pyo3(signature = (model_id, values, seed, ticks = None))]
pub fn evaluate_model(
    py: Python<'_>,
    model_id: &str,
    values: &Bound<'_, PyAny>,
    seed: u32,
    ticks: Option<u64>,
) -> PyResult<Py<PyAny>> {
    let chosen: Values = read(values)?;
    let metrics = py.detach(|| evaluate(model_id, &chosen, seed, ticks));
    loads(py, metrics)
}

/// A registered model's world.
#[pyclass(frozen, module = "motes")]
#[derive(Debug)]
pub struct ModelWorld {
    world: Mutex<EngineModelWorld>,
}

impl ModelWorld {
    fn with<R>(
        &self,
        operation: impl FnOnce(&mut EngineModelWorld) -> Result<R, Error>,
    ) -> PyResult<R> {
        let mut world = locked(&self.world)?;
        py_result(operation(&mut world))
    }
}

#[pymethods]
impl ModelWorld {
    #[new]
    fn new(model_id: &str, values: &Bound<'_, PyAny>, seed: u32) -> PyResult<Self> {
        let chosen: Values = read(values)?;
        Ok(Self { world: Mutex::new(py_result(EngineModelWorld::new(model_id, &chosen, seed))?) })
    }

    /// The model's id.
    #[getter]
    fn id(&self) -> PyResult<String> {
        self.with(|world| Ok(world.id().to_owned()))
    }

    /// The seed.
    #[getter]
    fn seed(&self) -> PyResult<u32> {
        self.with(|world| Ok(world.seed()))
    }

    /// Every parameter's value, the defaults included.
    #[getter]
    fn values(&self, py: Python<'_>) -> PyResult<Py<PyAny>> {
        let values = self.with(|world| Ok(world.values().clone()))?;
        loads(py, Ok(values))
    }

    /// The layers a renderer offers.
    #[getter]
    fn layers(&self, py: Python<'_>) -> PyResult<Py<PyAny>> {
        let layers = self.with(|world| Ok(world.layers().to_vec()))?;
        loads(py, Ok(layers))
    }

    /// The layers of free motes a renderer draws over the cell layer, in drawing order.
    #[getter]
    fn agent_layers(&self, py: Python<'_>) -> PyResult<Py<PyAny>> {
        let layers = self.with(|world| Ok(world.agent_layers().to_vec()))?;
        loads(py, Ok(layers))
    }

    /// Number of coupled simulation tiers (`1` for single-tier models).
    #[getter]
    fn tier_count(&self) -> PyResult<usize> {
        self.with(|world| Ok(world.tier_count()))
    }

    /// The ticks computed so far.
    #[getter]
    fn tick(&self) -> PyResult<u64> {
        self.with(|world| Ok(world.tick()))
    }

    /// Computes `ticks` ticks, one by default, with the interpreter lock released.
    #[pyo3(signature = (ticks = 1))]
    fn step(&self, py: Python<'_>, ticks: u64) -> PyResult<()> {
        self.run(py, ticks)
    }

    /// Computes `ticks` ticks with the interpreter lock released.
    fn run(&self, py: Python<'_>, ticks: u64) -> PyResult<()> {
        let mut world = locked(&self.world)?;
        let engine: &mut EngineModelWorld = &mut world;
        let outcome = py.detach(move || engine.run(ticks));
        drop(world);
        py_result(outcome)
    }

    /// The model's metrics now.
    fn metrics(&self, py: Python<'_>) -> PyResult<Py<PyAny>> {
        let metrics = self.with(EngineModelWorld::metrics)?;
        loads(py, Ok(metrics))
    }

    /// The state as bytes.
    fn serialise<'py>(&self, py: Python<'py>) -> PyResult<Bound<'py, PyBytes>> {
        let bytes = self.with(|world| world.serialise())?;
        Ok(PyBytes::new(py, &bytes))
    }

    /// Replaces the state with bytes `serialise` gave for a world of the same model, values and seed.
    fn restore(&self, snapshot: &[u8]) -> PyResult<()> {
        self.with(|world| world.restore(snapshot))
    }

    /// The primary space: `dimensions`, `cellCount`, `centres` (populated when `<= 65,536` cells), `axisSizes` and `spaceKind`.
    fn space(&self, py: Python<'_>) -> PyResult<Py<PyAny>> {
        let space = self.with(|world| world.space())?;
        loads(py, Ok(space))
    }

    /// Describes the space of tier `tier`.
    fn tier_space(&self, py: Python<'_>, tier: usize) -> PyResult<Py<PyAny>> {
        let space = self.with(|world| world.tier_space(tier))?;
        loads(py, Ok(space))
    }

    /// Pure multi-scale orbital frame if supported by this model, or None.
    fn orbital_frame(&self, py: Python<'_>) -> PyResult<Py<PyAny>> {
        let frame = self.with(|world| world.orbital_frame())?;
        loads(py, Ok(frame))
    }

    /// Pure window over any segment of a topopolis model without mutating state, drawing the field `layer` of `kind`, or of the finest kind that has it, or None.
    #[pyo3(signature = (segment, layer, kind=None))]
    fn segment_frame(
        &self,
        py: Python<'_>,
        segment: ValidCellId,
        layer: &str,
        kind: Option<&str>,
    ) -> PyResult<Py<PyAny>> {
        let frame = self.with(|world| world.segment_frame(segment.0, layer, kind))?;
        loads(py, Ok(frame))
    }

    /// Pure single-cell read inside any segment of a multi-scale model, of the field `segment_frame` draws.
    #[pyo3(signature = (segment, layer, cell, kind=None))]
    fn inspect_segment_cell(
        &self,
        segment: ValidCellId,
        layer: &str,
        cell: ValidCellId,
        kind: Option<&str>,
    ) -> PyResult<f64> {
        self.with(|world| world.inspect_segment_cell(segment.0, layer, cell.0, kind))
    }

    /// The cell of the space containing a point, or `None` outside a bounded space.
    fn cell_containing(&self, point: &Bound<'_, PyAny>) -> PyResult<Option<CellId>> {
        let point = point.extract::<Vec<f64>>()?;
        self.with(|world| world.cell_containing(&point))
    }

    /// The centre of a cell of the space.
    fn centre_of(&self, cell: ValidCellId) -> PyResult<Vec<f64>> {
        self.with(|world| world.centre_of(cell.0))
    }

    /// One field of the living motes of a kind: `anchored`, `slots`, `values` and the free motes' flattened `positions`.
    fn layer<'py>(&self, py: Python<'py>, kind: &str, field: &str) -> PyResult<Bound<'py, PyDict>> {
        let layer = self.with(|world| world.layer(kind, field))?;
        let data = PyDict::new(py);
        data.set_item("anchored", layer.anchored)?;
        data.set_item("slots", layer.slots)?;
        data.set_item("values", layer.values)?;
        data.set_item("positions", layer.positions)?;
        Ok(data)
    }

    /// The living motes of the agent layer at `index`: `slots`, flattened `positions`, and the `colour`, `size` and flattened `heading` fields the layer draws (each empty when the layer has none).
    /// The drawing of the primary world (tier 0 of an atlas): every stroke drawn and not cleared, in the order drawn.
    fn strokes(&self) -> PyResult<Vec<Stroke>> {
        self.with(|world| Ok(world.strokes()?.iter().map(Stroke::from).collect()))
    }

    fn agents<'py>(&self, py: Python<'py>, index: usize) -> PyResult<Bound<'py, PyDict>> {
        let agents = self.with(|world| world.agents(index))?;
        let data = PyDict::new(py);
        data.set_item("slots", agents.slots)?;
        data.set_item("positions", agents.positions)?;
        data.set_item("colour", agents.colour)?;
        data.set_item("size", agents.size)?;
        data.set_item("heading", agents.heading)?;
        Ok(data)
    }
}

/// A search whose runs the caller performs, a step at a time.
#[pyclass(frozen, module = "motes")]
#[derive(Debug)]
pub struct Search {
    search: Mutex<SteppedSearch>,
}

impl Search {
    fn with<R>(
        &self,
        operation: impl FnOnce(&mut SteppedSearch) -> Result<R, Error>,
    ) -> PyResult<R> {
        let mut search = locked(&self.search)?;
        py_result(operation(&mut search))
    }
}

#[pymethods]
impl Search {
    #[new]
    fn new(options: &Bound<'_, PyAny>) -> PyResult<Self> {
        let request: SearchRequest = read(options)?;
        Ok(Self { search: Mutex::new(py_result(SteppedSearch::new(request))?) })
    }

    /// Whether every run has been told.
    #[getter]
    fn done(&self) -> PyResult<bool> {
        self.with(|search| Ok(search.is_done()))
    }

    /// Hands out up to `count` runs not yet handed out, every available one by default.
    #[pyo3(signature = (count = None))]
    fn ask(&self, py: Python<'_>, count: Option<usize>) -> PyResult<Py<PyAny>> {
        let runs = self.with(|search| search.ask(count.unwrap_or(usize::MAX)))?;
        loads(py, Ok(runs))
    }

    /// Takes back records of runs handed out, in any order.
    fn tell(&self, records: &Bound<'_, PyAny>) -> PyResult<()> {
        let records: Vec<EvaluationRecord> = read(records)?;
        self.with(|search| search.tell(records))
    }

    /// Performs and tells every available run of a search over a registered model, with the interpreter lock released, and returns the records.
    fn run_batch(&self, py: Python<'_>) -> PyResult<Py<PyAny>> {
        let mut search = locked(&self.search)?;
        let engine: &mut SteppedSearch = &mut search;
        let records = py.detach(move || engine.run_batch());
        drop(search);
        loads(py, records)
    }

    /// The outcome once done: the `log` and, unsharded, the `evaluations`.
    fn outcome(&self, py: Python<'_>) -> PyResult<Py<PyAny>> {
        let outcome = self.with(|search| search.outcome())?;
        loads(py, Ok(outcome))
    }

    /// The log as the engine writes it as JSON text, the bytes a digest of the log is taken over.
    fn log_json(&self) -> PyResult<String> {
        self.with(|search| search.outcome().and_then(|outcome| write(&outcome.log)))
    }
}

/// Runs a search over a registered model to the end, with the interpreter lock released.
#[pyfunction]
pub fn run_model_search(py: Python<'_>, options: &Bound<'_, PyAny>) -> PyResult<Py<PyAny>> {
    let request: SearchRequest = read(options)?;
    let outcome = py.detach(move || search(request));
    loads(py, outcome)
}

/// Performs one run of a search over a registered model.
#[pyfunction]
#[pyo3(name = "evaluate_run")]
pub fn evaluate_search_run(
    py: Python<'_>,
    options: &Bound<'_, PyAny>,
    run: &Bound<'_, PyAny>,
) -> PyResult<Py<PyAny>> {
    let request: SearchRequest = read(options)?;
    let run: RunRequest = read(run)?;
    let record = py.detach(move || evaluate_run(&request, &run));
    loads(py, record)
}

/// The share link of a run of a registered model with values over its defaults, from `seed`, opened at `tick`, prefixed with `base_url` when one is given: what `motes link` prints.
#[pyfunction]
#[pyo3(signature = (model_id, values, seed, tick, base_url = None))]
pub fn share_link(
    model_id: &str,
    values: &Bound<'_, PyAny>,
    seed: u32,
    tick: u64,
    base_url: Option<&str>,
) -> PyResult<String> {
    let chosen: Values = read(values)?;
    py_result(link::share_link(model_id, &chosen, seed, tick, base_url))
}

/// The share link of one record of a search or analysis over a registered model, as `motes search` writes it in the record's row, with the interpreter lock released.
#[pyfunction]
#[pyo3(signature = (options, record, base_url = None))]
pub fn record_link(
    py: Python<'_>,
    options: &Bound<'_, PyAny>,
    record: &Bound<'_, PyAny>,
    base_url: Option<&str>,
) -> PyResult<String> {
    let subject: LinkSubject = read(options)?;
    let record: EvaluationRecord = read(record)?;
    py_result(py.detach(|| link::record_link(&subject, &record, base_url)))
}

/// The share link of every record of a search or analysis over a registered model, in order, as `motes search` writes it in each row, with the interpreter lock released.
#[pyfunction]
#[pyo3(signature = (options, records, base_url = None))]
pub fn record_links(
    py: Python<'_>,
    options: &Bound<'_, PyAny>,
    records: &Bound<'_, PyAny>,
    base_url: Option<&str>,
) -> PyResult<Vec<String>> {
    let subject: LinkSubject = read(options)?;
    let records: Vec<EvaluationRecord> = read(records)?;
    py_result(py.detach(|| link::record_links(&subject, &records, base_url)))
}

/// Merges the logs of every shard of one search into the unsharded log.
#[pyfunction]
pub fn merge_logs(py: Python<'_>, logs: &Bound<'_, PyAny>) -> PyResult<Py<PyAny>> {
    let logs: Vec<Vec<EvaluationRecord>> = read(logs)?;
    loads(py, merge(logs))
}

/// The statistics of the complete candidates of a search's log, which may still be growing.
#[pyfunction]
pub fn summarise_search_log(
    py: Python<'_>,
    options: &Bound<'_, PyAny>,
    records: &Bound<'_, PyAny>,
) -> PyResult<Py<PyAny>> {
    let request: SearchRequest = read(options)?;
    let records: Vec<EvaluationRecord> = read(records)?;
    loads(py, summarise_log(&request, &records))
}

/// The metrics of an observed run a host performed itself: those read at its end with each one's statistics over the samples.
#[pyfunction]
#[pyo3(name = "observed_metrics")]
pub fn observed_run_metrics(
    py: Python<'_>,
    samples: &Bound<'_, PyAny>,
    last: &Bound<'_, PyAny>,
) -> PyResult<Py<PyAny>> {
    let samples: Vec<Metrics> = read(samples)?;
    let last: Metrics = read(last)?;
    loads(py, observed_metrics(&samples, &last))
}

/// The runs of an analysis's design.
#[pyfunction]
pub fn analysis_runs(py: Python<'_>, options: &Bound<'_, PyAny>) -> PyResult<Py<PyAny>> {
    let request: AnalysisRequest = read(options)?;
    loads(py, request.runs())
}

/// The indices of an analysis from the records of its runs.
#[pyfunction]
pub fn analysis_finish(
    py: Python<'_>,
    options: &Bound<'_, PyAny>,
    records: &Bound<'_, PyAny>,
) -> PyResult<Py<PyAny>> {
    let request: AnalysisRequest = read(options)?;
    let records: Vec<EvaluationRecord> = read(records)?;
    loads(py, request.finish(records))
}

/// Runs an analysis of a registered model to the end, with the interpreter lock released.
#[pyfunction]
pub fn run_model_analysis(py: Python<'_>, options: &Bound<'_, PyAny>) -> PyResult<Py<PyAny>> {
    let request: AnalysisRequest = read(options)?;
    let outcome = py.detach(move || analyse(&request));
    loads(py, outcome)
}

/// Runs the runs of the options' shard of an analysis of a registered model, with the interpreter lock released, and returns their records.
#[pyfunction]
pub fn run_model_analysis_log(py: Python<'_>, options: &Bound<'_, PyAny>) -> PyResult<Py<PyAny>> {
    let request: AnalysisRequest = read(options)?;
    let records = py.detach(move || run_model_analysis_shard(&request));
    loads(py, records)
}

/// Merges the logs of the shards of one analysis into its indices.
#[pyfunction]
pub fn merge_analysis(
    py: Python<'_>,
    options: &Bound<'_, PyAny>,
    logs: &Bound<'_, PyAny>,
) -> PyResult<Py<PyAny>> {
    let request: AnalysisRequest = read(options)?;
    let logs: Vec<Vec<EvaluationRecord>> = read(logs)?;
    loads(py, merge_analysis_logs(&request, logs))
}

/// Adds the registered models' world, the search and every function over models, searches, analyses and their share links to the module.
///
/// # Errors
///
/// Whatever adding a class or function to the module returns.
pub fn register(module: &Bound<'_, PyModule>) -> PyResult<()> {
    module.add_class::<ModelWorld>()?;
    module.add_class::<Search>()?;
    module.add_function(wrap_pyfunction!(list_models, module)?)?;
    module.add_function(wrap_pyfunction!(evaluate_model, module)?)?;
    module.add_function(wrap_pyfunction!(run_model_search, module)?)?;
    module.add_function(wrap_pyfunction!(evaluate_search_run, module)?)?;
    module.add_function(wrap_pyfunction!(describe_model, module)?)?;
    module.add_function(wrap_pyfunction!(merge_logs, module)?)?;
    module.add_function(wrap_pyfunction!(share_link, module)?)?;
    module.add_function(wrap_pyfunction!(record_link, module)?)?;
    module.add_function(wrap_pyfunction!(record_links, module)?)?;
    module.add_function(wrap_pyfunction!(summarise_search_log, module)?)?;
    module.add_function(wrap_pyfunction!(observed_run_metrics, module)?)?;
    module.add_function(wrap_pyfunction!(analysis_runs, module)?)?;
    module.add_function(wrap_pyfunction!(analysis_finish, module)?)?;
    module.add_function(wrap_pyfunction!(run_model_analysis, module)?)?;
    module.add_function(wrap_pyfunction!(run_model_analysis_log, module)?)?;
    module.add_function(wrap_pyfunction!(merge_analysis, module)?)?;
    Ok(())
}
