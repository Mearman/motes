//! Multi-scale coupled simulation (`Atlas`): couples coarse macro tiers with sparse fine tiers via conserved ledgers and deterministic coupling hooks.

use crate::behaviour::{Signal, spawn_init};
use crate::errors::{ValidCellId, lock_mutex, py_result, python_raised, to_python};
use crate::world::{FocusRegion, Pen, Stroke, WorldSpec, engine_spec};
use motes::hierarchy::CouplingFn;
use motes::{
    Atlas as EngineAtlas, AtlasSpec as EngineAtlasSpec, CellId, Error,
    LedgerBinding as EngineLedgerBinding, SpawnInit, TierCoupling as EngineTierCoupling,
    World as EngineWorld,
};
use pyo3::exceptions::PyRuntimeError;
use pyo3::prelude::*;
use pyo3::types::PyBytes;
use scoped_tls_hkt::scoped_thread_local;
use std::cell::Cell;
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, mpsc};

const BUSY_ATLAS: &str = "the atlas is busy: a coupling or another thread is running it";
const OUTSIDE_COUPLING: &str =
    "coupling handles are valid only during the TierCoupling callback they were passed to";

/// Binds a conserved quantity between a parent tier and a child tier.
#[pyclass(frozen, module = "motes", eq, from_py_object)]
#[derive(Debug, Clone, PartialEq)]
pub struct LedgerBinding {
    /// Kind name in the parent tier.
    #[pyo3(get)]
    parent_kind: String,
    /// Field name in the parent tier.
    #[pyo3(get)]
    parent_field: String,
    /// Kind name in the child tier.
    #[pyo3(get)]
    child_kind: String,
    /// Field name in the child tier.
    #[pyo3(get)]
    child_field: String,
    /// Conservation quantum shared across the boundary.
    #[pyo3(get)]
    quantum: f64,
}

impl LedgerBinding {
    fn to_engine(&self) -> EngineLedgerBinding {
        EngineLedgerBinding {
            parent_kind: self.parent_kind.clone(),
            parent_field: self.parent_field.clone(),
            child_kind: self.child_kind.clone(),
            child_field: self.child_field.clone(),
            quantum: self.quantum,
        }
    }
}

#[pymethods]
impl LedgerBinding {
    #[new]
    const fn new(
        parent_kind: String,
        parent_field: String,
        child_kind: String,
        child_field: String,
        quantum: f64,
    ) -> Self {
        Self { parent_kind, parent_field, child_kind, child_field, quantum }
    }
}

/// Deterministic coupling rule between two tiers of an `Atlas`.
#[pyclass(frozen, module = "motes")]
#[derive(Debug)]
pub struct TierCoupling {
    /// Human-readable coupling name.
    #[pyo3(get)]
    name: String,
    /// Index of the coarser parent tier.
    #[pyo3(get)]
    parent_tier: usize,
    /// Index of the finer child tier.
    #[pyo3(get)]
    child_tier: usize,
    /// How many child ticks correspond to one parent tick (`>= 1`).
    #[pyo3(get)]
    period_ratio: u64,
    /// Conserved ledgers tracked across this tier boundary.
    #[pyo3(get)]
    ledgers: Vec<Py<LedgerBinding>>,
    /// Hook run before child ticks step: `sync_down(tiers, watermarks, tick)`.
    #[pyo3(get)]
    sync_down: Option<Py<PyAny>>,
    /// Hook run after child ticks step: `sync_up(tiers, watermarks, tick)`.
    #[pyo3(get)]
    sync_up: Option<Py<PyAny>>,
}

#[pymethods]
impl TierCoupling {
    #[new]
    #[pyo3(signature = (
        name,
        parent_tier,
        child_tier,
        period_ratio = 1,
        ledgers = None,
        sync_down = None,
        sync_up = None,
    ))]
    fn new(
        name: String,
        parent_tier: usize,
        child_tier: usize,
        period_ratio: u64,
        ledgers: Option<Vec<Py<LedgerBinding>>>,
        sync_down: Option<Py<PyAny>>,
        sync_up: Option<Py<PyAny>>,
    ) -> Self {
        Self {
            name,
            parent_tier,
            child_tier,
            period_ratio,
            ledgers: vec_or_empty(ledgers),
            sync_down,
            sync_up,
        }
    }
}

fn vec_or_empty<T>(opt: Option<Vec<T>>) -> Vec<T> {
    if let Some(items) = opt {
        return items;
    }
    Vec::new()
}

/// Specification of a multi-scale `Atlas`.
#[pyclass(frozen, module = "motes")]
#[derive(Debug)]
pub struct AtlasSpec {
    /// World specifications ordered from coarsest (`0`) to finest.
    #[pyo3(get)]
    tiers: Vec<Py<WorldSpec>>,
    /// Deterministic couplings between tiers.
    #[pyo3(get)]
    couplings: Vec<Py<TierCoupling>>,
}

#[pymethods]
impl AtlasSpec {
    #[new]
    #[pyo3(signature = (tiers, couplings = None))]
    fn new(tiers: Vec<Py<WorldSpec>>, couplings: Option<Vec<Py<TierCoupling>>>) -> Self {
        Self { tiers, couplings: vec_or_empty(couplings) }
    }
}

enum CouplingCmd {
    Tick {
        tier: usize,
        reply: mpsc::Sender<Result<u64, Error>>,
    },
    Read {
        tier: usize,
        kind: String,
        slot: CellId,
        field: String,
        reply: mpsc::Sender<Result<f64, Error>>,
    },
    Write {
        tier: usize,
        kind: String,
        slot: CellId,
        field: String,
        value: f64,
        reply: mpsc::Sender<Result<(), Error>>,
    },
    Total {
        tier: usize,
        kind: String,
        field: String,
        reply: mpsc::Sender<Result<f64, Error>>,
    },
    MaterialisedTotal {
        tier: usize,
        kind: String,
        field: String,
        reply: mpsc::Sender<Result<f64, Error>>,
    },
    Count {
        tier: usize,
        kind: String,
        reply: mpsc::Sender<Result<u64, Error>>,
    },
    WakeCell {
        tier: usize,
        cell: CellId,
        reply: mpsc::Sender<Result<(), Error>>,
    },
    AddFocus {
        tier: usize,
        id: u32,
        center: CellId,
        radius: u32,
        reply: mpsc::Sender<Result<(), Error>>,
    },
    RemoveFocus {
        tier: usize,
        id: u32,
        reply: mpsc::Sender<Result<bool, Error>>,
    },
    Emit {
        tier: usize,
        signal: motes::Signal,
        reply: mpsc::Sender<Result<(), Error>>,
    },
    Spawn {
        tier: usize,
        kind: String,
        init: SpawnInit,
        reply: mpsc::Sender<Result<u64, Error>>,
    },
    GetWatermark {
        key: (u32, CellId),
        reply: mpsc::Sender<Option<u64>>,
    },
    SetWatermark {
        key: (u32, CellId),
        tick: u64,
        reply: mpsc::Sender<()>,
    },
    DelWatermark {
        key: (u32, CellId),
        reply: mpsc::Sender<bool>,
    },
    AllWatermarks {
        reply: mpsc::Sender<Vec<((u32, CellId), u64)>>,
    },
}

fn tier_ref(tiers: &[EngineWorld], idx: usize) -> Result<&EngineWorld, Error> {
    tiers.get(idx).ok_or_else(|| Error::OutOfRange(format!("no atlas tier {idx}")))
}

fn tier_mut_ref(tiers: &mut [EngineWorld], idx: usize) -> Result<&mut EngineWorld, Error> {
    tiers.get_mut(idx).ok_or_else(|| Error::OutOfRange(format!("no atlas tier {idx}")))
}

fn dispatch_coupling_cmd(
    cmd: CouplingCmd,
    tiers: &mut [EngineWorld],
    watermarks: &mut BTreeMap<(u32, CellId), u64>,
) {
    match cmd {
        CouplingCmd::Tick { tier, reply } => {
            let _ = reply.send(tier_ref(tiers, tier).map(EngineWorld::tick));
        }
        CouplingCmd::Read { tier, kind, slot, field, reply } => {
            let _ = reply.send(tier_ref(tiers, tier).and_then(|w| w.read(&kind, slot, &field)));
        }
        CouplingCmd::Write { tier, kind, slot, field, value, reply } => {
            let _ = reply
                .send(tier_mut_ref(tiers, tier).and_then(|w| w.write(&kind, slot, &field, value)));
        }
        CouplingCmd::Total { tier, kind, field, reply } => {
            let _ = reply.send(tier_ref(tiers, tier).and_then(|w| w.total(&kind, &field)));
        }
        CouplingCmd::MaterialisedTotal { tier, kind, field, reply } => {
            let _ =
                reply.send(tier_ref(tiers, tier).and_then(|w| w.materialised_total(&kind, &field)));
        }
        CouplingCmd::Count { tier, kind, reply } => {
            let _ = reply.send(tier_ref(tiers, tier).and_then(|w| w.count(&kind)));
        }
        CouplingCmd::WakeCell { tier, cell, reply } => {
            let _ = reply.send(tier_mut_ref(tiers, tier).and_then(|w| w.wake_cell(cell)));
        }
        CouplingCmd::AddFocus { tier, id, center, radius, reply } => {
            let _ =
                reply.send(tier_mut_ref(tiers, tier).and_then(|w| w.add_focus(id, center, radius)));
        }
        CouplingCmd::RemoveFocus { tier, id, reply } => {
            let _ = reply.send(tier_mut_ref(tiers, tier).map(|w| w.remove_focus(id)));
        }
        CouplingCmd::Emit { tier, signal, reply } => {
            let _ = reply.send(tier_mut_ref(tiers, tier).and_then(|w| w.emit(signal)));
        }
        CouplingCmd::Spawn { tier, kind, init, reply } => {
            let _ = reply.send(tier_mut_ref(tiers, tier).and_then(|w| w.spawn(&kind, &init)));
        }
        CouplingCmd::GetWatermark { key, reply } => {
            let _ = reply.send(watermarks.get(&key).copied());
        }
        CouplingCmd::SetWatermark { key, tick, reply } => {
            watermarks.insert(key, tick);
            let _ = reply.send(());
        }
        CouplingCmd::DelWatermark { key, reply } => {
            let _ = reply.send(watermarks.remove(&key).is_some());
        }
        CouplingCmd::AllWatermarks { reply } => {
            let _ = reply.send(watermarks.iter().map(|(&k, &v)| (k, v)).collect());
        }
    }
}

/// What is done to the tiers and watermarks of the coupling hook that is running.
type CouplingOperation<'a> =
    &'a mut dyn FnMut(&mut [EngineWorld], &mut BTreeMap<(u32, CellId), u64>);

/// The tiers and watermarks a coupling hook is running over, which the handles it was given reach while it runs.
trait CouplingScope {
    fn visit(&mut self, operation: CouplingOperation<'_>);
}

struct ActiveCoupling<'a> {
    tiers: &'a mut [EngineWorld],
    watermarks: &'a mut BTreeMap<(u32, CellId), u64>,
}

impl CouplingScope for ActiveCoupling<'_> {
    fn visit(&mut self, operation: CouplingOperation<'_>) {
        operation(self.tiers, self.watermarks);
    }
}

scoped_thread_local!(
    static mut COUPLING_FRAME: for<'a> &'a mut (dyn CouplingScope + 'a)
);

thread_local! {
    static IN_COUPLING_ACCESS: Cell<bool> = const { Cell::new(false) };
}

/// Marks a handle's command as running, so that one made from inside it (a generator that reaches back for the tiers) is refused instead of borrowing them twice.
struct AccessGuard;

impl AccessGuard {
    fn acquire() -> PyResult<Self> {
        if IN_COUPLING_ACCESS.with(Cell::get) {
            return Err(PyRuntimeError::new_err("cannot access the atlas re-entrantly"));
        }
        IN_COUPLING_ACCESS.with(|flag| flag.set(true));
        Ok(Self)
    }
}

impl Drop for AccessGuard {
    fn drop(&mut self) {
        IN_COUPLING_ACCESS.with(|flag| flag.set(false));
    }
}

/// Runs a command on the tiers of the coupling hook that is running on this thread.
///
/// The hook runs on the thread that steps the atlas, so a handle reaches the tiers directly, and the interpreter is never waited on by another thread: Pyodide has no threads, and a generated field's Python generator runs under the hook's own hold of the interpreter.
fn run_command(cmd: CouplingCmd) -> PyResult<()> {
    if !COUPLING_FRAME.is_set() {
        return Err(PyRuntimeError::new_err(OUTSIDE_COUPLING));
    }
    let _guard = AccessGuard::acquire()?;
    let mut pending = Some(cmd);
    COUPLING_FRAME.with(|scope| {
        scope.visit(&mut |tiers, watermarks| {
            if let Some(command) = pending.take() {
                dispatch_coupling_cmd(command, tiers, watermarks);
            }
        });
    });
    Ok(())
}

fn invoke_coupling(
    callback: &Py<PyAny>,
    tiers: &mut [EngineWorld],
    watermarks: &mut BTreeMap<(u32, CellId), u64>,
    tick: u64,
) -> Result<(), Error> {
    let tier_count = tiers.len();
    let active = Arc::new(AtomicBool::new(true));
    let mut frame = ActiveCoupling { tiers, watermarks };
    let outcome = COUPLING_FRAME.set(&mut frame, || {
        Python::attach(|py| -> PyResult<()> {
            let mut py_tiers = Vec::with_capacity(tier_count);
            for index in 0..tier_count {
                py_tiers.push(Py::new(py, CouplingTier { index, active: Arc::clone(&active) })?);
            }
            let py_watermarks = Py::new(py, CouplingWatermarks { active: Arc::clone(&active) })?;
            callback.bind(py).call1((py_tiers, py_watermarks, tick)).map(|_| ())
        })
    });
    active.store(false, Ordering::Release);
    outcome.map_err(python_raised)
}

fn build_coupling_hook(py: Python<'_>, callback: Option<&Py<PyAny>>) -> Box<CouplingFn> {
    match callback {
        Some(func) => {
            let cb = func.clone_ref(py);
            Box::new(move |tiers, watermarks, tick| invoke_coupling(&cb, tiers, watermarks, tick))
        }
        None => Box::new(|_, _, _| Ok(())),
    }
}

/// Scoped handle to one tier of an `Atlas` inside a `TierCoupling` callback.
#[pyclass(frozen, module = "motes")]
#[derive(Debug)]
pub struct CouplingTier {
    index: usize,
    active: Arc<AtomicBool>,
}

impl CouplingTier {
    fn send_and_recv<R>(
        &self,
        make: impl FnOnce(mpsc::Sender<Result<R, Error>>) -> CouplingCmd,
    ) -> PyResult<R> {
        if !self.active.load(Ordering::Acquire) {
            return Err(PyRuntimeError::new_err(OUTSIDE_COUPLING));
        }
        let (reply_tx, reply_rx) = mpsc::channel();
        run_command(make(reply_tx))?;
        let Ok(result) = reply_rx.try_recv() else {
            return Err(PyRuntimeError::new_err(OUTSIDE_COUPLING));
        };
        py_result(result)
    }
}

#[pymethods]
impl CouplingTier {
    /// Current tick of this tier.
    #[getter]
    fn tick(&self) -> PyResult<u64> {
        self.send_and_recv(|reply| CouplingCmd::Tick { tier: self.index, reply })
    }

    /// Reads a field of a mote in this tier.
    fn read(&self, kind: &str, slot: ValidCellId, field: &str) -> PyResult<f64> {
        self.send_and_recv(|reply| CouplingCmd::Read {
            tier: self.index,
            kind: kind.to_owned(),
            slot: slot.0,
            field: field.to_owned(),
            reply,
        })
    }

    /// Writes a field of a mote in this tier.
    fn write(&self, kind: &str, slot: ValidCellId, field: &str, value: f64) -> PyResult<()> {
        self.send_and_recv(|reply| CouplingCmd::Write {
            tier: self.index,
            kind: kind.to_owned(),
            slot: slot.0,
            field: field.to_owned(),
            value,
            reply,
        })
    }

    /// Sums a field over the living motes of a kind in this tier.
    fn total(&self, kind: &str, field: &str) -> PyResult<f64> {
        self.send_and_recv(|reply| CouplingCmd::Total {
            tier: self.index,
            kind: kind.to_owned(),
            field: field.to_owned(),
            reply,
        })
    }

    /// Sums a field over currently materialised cells of a sparse kind in this tier.
    fn materialised_total(&self, kind: &str, field: &str) -> PyResult<f64> {
        self.send_and_recv(|reply| CouplingCmd::MaterialisedTotal {
            tier: self.index,
            kind: kind.to_owned(),
            field: field.to_owned(),
            reply,
        })
    }

    /// Living mote count of `kind` in this tier.
    fn count(&self, kind: &str) -> PyResult<u64> {
        self.send_and_recv(|reply| CouplingCmd::Count {
            tier: self.index,
            kind: kind.to_owned(),
            reply,
        })
    }

    /// Wakes `cell` for the next tick in this tier.
    fn wake_cell(&self, cell: ValidCellId) -> PyResult<()> {
        self.send_and_recv(|reply| CouplingCmd::WakeCell { tier: self.index, cell: cell.0, reply })
    }

    /// Adds or updates a `FocusRegion` in this tier.
    fn add_focus(&self, region_id: u32, center: ValidCellId, radius: u32) -> PyResult<()> {
        self.send_and_recv(|reply| CouplingCmd::AddFocus {
            tier: self.index,
            id: region_id,
            center: center.0,
            radius,
            reply,
        })
    }

    /// Removes a `FocusRegion` from this tier.
    fn remove_focus(&self, region_id: u32) -> PyResult<bool> {
        self.send_and_recv(|reply| CouplingCmd::RemoveFocus {
            tier: self.index,
            id: region_id,
            reply,
        })
    }

    /// Queues a delayed `Signal` in this tier.
    fn emit(&self, signal: Signal) -> PyResult<()> {
        self.send_and_recv(|reply| CouplingCmd::Emit {
            tier: self.index,
            signal: signal.to_engine(),
            reply,
        })
    }

    /// Spawns a free mote in this tier.
    #[pyo3(signature = (kind, position, fields = None))]
    fn spawn(
        &self,
        kind: &str,
        position: Vec<f64>,
        fields: Option<BTreeMap<String, f64>>,
    ) -> PyResult<u64> {
        let init = spawn_init(position, fields);
        self.send_and_recv(|reply| CouplingCmd::Spawn {
            tier: self.index,
            kind: kind.to_owned(),
            init,
            reply,
        })
    }
}

/// Scoped handle to an `Atlas`'s `(tier, cell) -> last_tick` watermarks during a `TierCoupling` callback.
#[pyclass(frozen, module = "motes")]
#[derive(Debug)]
pub struct CouplingWatermarks {
    active: Arc<AtomicBool>,
}

impl CouplingWatermarks {
    fn query<R>(&self, make: impl FnOnce(mpsc::Sender<R>) -> CouplingCmd) -> PyResult<R> {
        if !self.active.load(Ordering::Acquire) {
            return Err(PyRuntimeError::new_err(OUTSIDE_COUPLING));
        }
        let (reply_tx, reply_rx) = mpsc::channel();
        run_command(make(reply_tx))?;
        reply_rx.try_recv().map_err(|_| PyRuntimeError::new_err(OUTSIDE_COUPLING))
    }
}

#[pymethods]
impl CouplingWatermarks {
    fn __getitem__(&self, key: (u32, ValidCellId)) -> PyResult<u64> {
        let lookup = (key.0, key.1.0);
        self.query(|reply| CouplingCmd::GetWatermark { key: lookup, reply })?
            .map_or_else(|| Err(pyo3::exceptions::PyKeyError::new_err(format!("{lookup:?}"))), Ok)
    }

    fn __setitem__(&self, key: (u32, ValidCellId), tick: u64) -> PyResult<()> {
        let target = (key.0, key.1.0);
        self.query(|reply| CouplingCmd::SetWatermark { key: target, tick, reply })
    }

    fn __delitem__(&self, key: (u32, ValidCellId)) -> PyResult<()> {
        let target = (key.0, key.1.0);
        if self.query(|reply| CouplingCmd::DelWatermark { key: target, reply })? {
            Ok(())
        } else {
            Err(pyo3::exceptions::PyKeyError::new_err(format!("{target:?}")))
        }
    }

    fn __contains__(&self, key: (u32, ValidCellId)) -> PyResult<bool> {
        let lookup = (key.0, key.1.0);
        Ok(self.query(|reply| CouplingCmd::GetWatermark { key: lookup, reply })?.is_some())
    }

    fn __len__(&self) -> PyResult<usize> {
        Ok(self.query(|reply| CouplingCmd::AllWatermarks { reply })?.len())
    }

    /// Returns the watermark for `(tier, cell)` or `default` if absent.
    #[pyo3(signature = (key, default = None))]
    fn get(&self, key: (u32, ValidCellId), default: Option<u64>) -> PyResult<Option<u64>> {
        let lookup = (key.0, key.1.0);
        self.query(|reply| CouplingCmd::GetWatermark { key: lookup, reply })?
            .map_or_else(|| Ok(default), |val| Ok(Some(val)))
    }

    /// Returns a copy of all watermarks as a dict.
    fn to_dict(&self) -> PyResult<BTreeMap<(u32, CellId), u64>> {
        let entries = self.query(|reply| CouplingCmd::AllWatermarks { reply })?;
        Ok(entries.into_iter().collect())
    }
}

/// Handle to one tier of an `Atlas`, exposing world inspection and initialisation operations.
#[pyclass(frozen, module = "motes")]
#[derive(Debug, Clone)]
pub struct AtlasTier {
    atlas: Arc<Mutex<EngineAtlas>>,
    index: usize,
}

impl AtlasTier {
    fn with<R>(&self, operation: impl FnOnce(&mut EngineWorld) -> Result<R, Error>) -> PyResult<R> {
        let res = lock_mutex(&self.atlas, BUSY_ATLAS)?.tier_mut(self.index).and_then(operation);
        py_result(res)
    }
}

#[pymethods]
impl AtlasTier {
    /// Current tick of this tier.
    #[getter]
    fn tick(&self) -> PyResult<u64> {
        self.with(|w| Ok(w.tick()))
    }

    /// Reads a field of a mote purely.
    fn read(&self, kind: &str, slot: ValidCellId, field: &str) -> PyResult<f64> {
        self.with(|w| w.read(kind, slot.0, field))
    }

    /// Reads a list of cells of one field purely.
    fn read_cells(&self, kind: &str, field: &str, cells: Vec<ValidCellId>) -> PyResult<Vec<f64>> {
        let ids: Vec<CellId> = cells.into_iter().map(|c| c.0).collect();
        self.with(|w| w.read_cells(kind, field, &ids))
    }

    /// Writes a field of a mote outside any system.
    fn write(&self, kind: &str, slot: ValidCellId, field: &str, value: f64) -> PyResult<()> {
        self.with(|w| w.write(kind, slot.0, field, value))
    }

    /// Spawns a free mote outside any system and returns its id.
    #[pyo3(signature = (kind, position, fields = None))]
    fn spawn(
        &self,
        kind: &str,
        position: Vec<f64>,
        fields: Option<BTreeMap<String, f64>>,
    ) -> PyResult<u64> {
        self.with(|w| w.spawn(kind, &spawn_init(position, fields)))
    }

    /// The position of a mote.
    fn position_of(&self, kind: &str, slot: ValidCellId) -> PyResult<Vec<f64>> {
        self.with(|w| w.position_of(kind, slot.0))
    }

    /// The living motes of a free kind in a cell.
    fn occupants(&self, kind: &str, cell: ValidCellId) -> PyResult<Vec<CellId>> {
        self.with(|w| w.occupants(kind, cell.0))
    }

    /// The living motes of a free kind within `radius` of `centre` in this tier's continuous space, boundary included, in ascending slot order.
    fn within_radius(
        &self,
        kind: &str,
        centre: &Bound<'_, PyAny>,
        radius: f64,
    ) -> PyResult<Vec<CellId>> {
        let centre = centre.extract::<Vec<f64>>()?;
        self.with(|w| w.within_radius(kind, &centre, radius))
    }

    /// The pen of a living mote of this tier.
    fn pen(&self, kind: &str, slot: ValidCellId) -> PyResult<Pen> {
        self.with(|w| w.pen(kind, slot.0).map(Pen::from))
    }

    /// Lowers a mote's pen, so its moves draw strokes.
    fn pen_down(&self, kind: &str, slot: ValidCellId) -> PyResult<()> {
        self.with(|w| w.pen_down(kind, slot.0))
    }

    /// Raises a mote's pen, so its moves draw nothing.
    fn pen_up(&self, kind: &str, slot: ValidCellId) -> PyResult<()> {
        self.with(|w| w.pen_up(kind, slot.0))
    }

    /// Sets the colour of a mote's pen, a class of the renderer's categorical palette.
    fn set_pen_colour(&self, kind: &str, slot: ValidCellId, colour: u32) -> PyResult<()> {
        self.with(|w| w.set_pen_colour(kind, slot.0, colour))
    }

    /// Sets the width of a mote's pen, finite and positive.
    fn set_pen_width(&self, kind: &str, slot: ValidCellId, width: f64) -> PyResult<()> {
        self.with(|w| w.set_pen_width(kind, slot.0, width))
    }

    /// Removes every stroke a mote of this tier has drawn, leaving every other mote's.
    fn clear_drawing(&self, kind: &str, slot: ValidCellId) -> PyResult<()> {
        self.with(|w| w.clear_drawing(kind, slot.0))
    }

    /// This tier's drawing: every stroke drawn and not cleared, in the order drawn.
    fn strokes(&self) -> PyResult<Vec<Stroke>> {
        self.with(|w| Ok(w.strokes().iter().map(Stroke::from).collect()))
    }

    /// The slot of the living mote of a kind with an id, or None.
    fn slot_of(&self, kind: &str, mote_id: u64) -> PyResult<Option<CellId>> {
        self.with(|w| w.slot_of(kind, mote_id))
    }

    /// The slots of the living motes of a kind in ascending order.
    fn slots(&self, kind: &str) -> PyResult<Vec<CellId>> {
        self.with(|w| w.living_slots(kind))
    }

    /// Number of living motes of a kind.
    fn count(&self, kind: &str) -> PyResult<u64> {
        self.with(|w| w.count(kind))
    }

    /// Sum of a field over living motes of a kind.
    fn total(&self, kind: &str, field: &str) -> PyResult<f64> {
        self.with(|w| w.total(kind, field))
    }

    /// Registers or updates a `FocusRegion`.
    fn add_focus(&self, region_id: u32, center: ValidCellId, radius: u32) -> PyResult<()> {
        self.with(|w| w.add_focus(region_id, center.0, radius))
    }

    /// Removes a `FocusRegion`.
    fn remove_focus(&self, region_id: u32) -> PyResult<bool> {
        self.with(|w| Ok(w.remove_focus(region_id)))
    }

    /// Registered focus regions.
    fn focus_regions(&self) -> PyResult<Vec<FocusRegion>> {
        self.with(|w| Ok(w.focus_regions().into_iter().map(FocusRegion::from).collect()))
    }

    /// Explicitly marks `cell` active for the next tick.
    fn wake_cell(&self, cell: ValidCellId) -> PyResult<()> {
        self.with(|w| w.wake_cell(cell.0))
    }

    /// Explicitly woken cells scheduled for the next tick.
    fn woken_cells(&self) -> PyResult<Vec<CellId>> {
        self.with(|w| Ok(w.woken_cells()))
    }

    /// Queues a delayed `Signal`.
    fn emit(&self, signal: Signal) -> PyResult<()> {
        self.with(|w| w.emit(signal.to_engine()))
    }

    /// Number of pending signals across future ticks.
    fn pending_signal_count(&self) -> PyResult<usize> {
        self.with(|w| Ok(w.pending_signal_count()))
    }

    /// Pending signals in canonical order.
    fn pending_signals(&self) -> PyResult<Vec<Signal>> {
        self.with(|w| Ok(w.pending_signals().into_iter().map(Signal::from).collect()))
    }

    /// Materialised cells of a sparse anchored kind.
    fn materialised_cells(&self, kind: &str) -> PyResult<Vec<CellId>> {
        self.with(|w| w.materialised_cells(kind))
    }

    /// Number of materialised sparse chunks for `kind`.
    fn materialised_chunk_count(&self, kind: &str) -> PyResult<usize> {
        self.with(|w| w.materialised_chunk_count(kind))
    }

    /// Evicts unchanged sparse chunks of `kind`.
    fn compact_kind(&self, kind: &str) -> PyResult<usize> {
        self.with(|w| w.compact_kind(kind))
    }

    /// Whether `kind` is anchored.
    fn is_anchored(&self, kind: &str) -> PyResult<bool> {
        self.with(|w| w.is_anchored(kind))
    }

    /// Sum over materialised sparse cells.
    fn materialised_total(&self, kind: &str, field: &str) -> PyResult<f64> {
        self.with(|w| w.materialised_total(kind, field))
    }

    /// Canonical `(cell, value)` edits differing from baseline.
    fn edited_cells(&self, kind: &str, field: &str) -> PyResult<Vec<(CellId, f64)>> {
        self.with(|w| w.edited_cells(kind, field))
    }

    /// Serialises this tier's world state (`MOTE` v3 bytes).
    fn serialise<'py>(&self, py: Python<'py>) -> PyResult<Bound<'py, PyBytes>> {
        let bytes = self.with(|w| w.serialise())?;
        Ok(PyBytes::new(py, &bytes))
    }
}

/// A multi-scale coupled simulation across tiers with unified tick progression and `MOTA` v3 snapshots.
#[pyclass(frozen, module = "motes")]
#[derive(Debug)]
pub struct Atlas {
    atlas: Arc<Mutex<EngineAtlas>>,
    spec: Py<AtlasSpec>,
}

impl Atlas {
    fn lock(&self) -> PyResult<MutexGuard<'_, EngineAtlas>> {
        lock_mutex(&self.atlas, BUSY_ATLAS)
    }

    fn with<R>(&self, operation: impl FnOnce(&mut EngineAtlas) -> Result<R, Error>) -> PyResult<R> {
        let mut atlas = self.lock()?;
        py_result(operation(&mut atlas))
    }

    fn detached<R: Send>(
        &self,
        py: Python<'_>,
        operation: impl FnOnce(&mut EngineAtlas) -> Result<R, Error> + Send,
    ) -> PyResult<R> {
        let mut atlas = self.lock()?;
        let engine: &mut EngineAtlas = &mut atlas;
        let outcome = py.detach(move || operation(engine));
        drop(atlas);
        outcome.map_err(|error| to_python(&error))
    }

    fn build_engine_spec(py: Python<'_>, spec: &AtlasSpec) -> PyResult<EngineAtlasSpec> {
        let mut tiers = Vec::with_capacity(spec.tiers.len());
        for tier in &spec.tiers {
            tiers.push(engine_spec(py, tier.get())?);
        }
        let mut couplings = Vec::with_capacity(spec.couplings.len());
        for coupling in &spec.couplings {
            let coupling = coupling.get();
            let ledgers = coupling.ledgers.iter().map(|l| l.get().to_engine()).collect();
            couplings.push(EngineTierCoupling {
                name: coupling.name.clone(),
                parent_tier: coupling.parent_tier,
                child_tier: coupling.child_tier,
                period_ratio: coupling.period_ratio,
                ledgers,
                sync_down: build_coupling_hook(py, coupling.sync_down.as_ref()),
                sync_up: build_coupling_hook(py, coupling.sync_up.as_ref()),
            });
        }
        Ok(EngineAtlasSpec { tiers, couplings })
    }

    fn build(py: Python<'_>, spec: Py<AtlasSpec>, snapshot: Option<&[u8]>) -> PyResult<Self> {
        let engine = Self::build_engine_spec(py, spec.get())?;
        let atlas = py_result(match snapshot {
            Some(bytes) => EngineAtlas::restore(engine, bytes),
            None => EngineAtlas::new(engine),
        })?;
        Ok(Self { atlas: Arc::new(Mutex::new(atlas)), spec })
    }
}

#[pymethods]
impl Atlas {
    #[new]
    fn new(py: Python<'_>, spec: Py<AtlasSpec>) -> PyResult<Self> {
        Self::build(py, spec, None)
    }

    /// Restores an `Atlas` from `MOTA` v3 snapshot bytes.
    #[staticmethod]
    fn restore(py: Python<'_>, spec: Py<AtlasSpec>, snapshot: &[u8]) -> PyResult<Self> {
        Self::build(py, spec, Some(snapshot))
    }

    /// The specification this atlas was built from.
    #[getter]
    fn spec(&self, py: Python<'_>) -> Py<AtlasSpec> {
        self.spec.clone_ref(py)
    }

    /// Number of coupled tiers.
    #[getter]
    fn tier_count(&self) -> PyResult<usize> {
        self.with(|atlas| Ok(atlas.tier_count()))
    }

    /// Current simulation tick of the atlas.
    #[getter]
    fn tick(&self) -> PyResult<u64> {
        self.with(|atlas| Ok(atlas.tick()))
    }

    /// Returns a handle to tier `index`.
    fn tier(&self, index: usize) -> PyResult<AtlasTier> {
        self.with(|atlas| atlas.tier(index).map(|_| ()))?;
        Ok(AtlasTier { atlas: Arc::clone(&self.atlas), index })
    }

    /// Current lazy catch-up watermarks keyed by `(tier, cell)`.
    fn watermarks(&self) -> PyResult<BTreeMap<(u32, CellId), u64>> {
        self.with(|atlas| Ok(atlas.watermarks().clone()))
    }

    /// Advances the multi-scale system by one tick.
    fn step(&self, py: Python<'_>) -> PyResult<()> {
        self.detached(py, EngineAtlas::step)
    }

    /// Advances `ticks` ticks.
    fn run(&self, py: Python<'_>, ticks: u64) -> PyResult<()> {
        self.detached(py, |atlas| atlas.run(ticks))
    }

    /// Serialises the entire multi-tier state (`MOTA` v3 bytes).
    fn serialise<'py>(&self, py: Python<'py>) -> PyResult<Bound<'py, PyBytes>> {
        let bytes = self.with(|atlas| atlas.serialise())?;
        Ok(PyBytes::new(py, &bytes))
    }

    /// Replaces the entire multi-tier state from `MOTA` v3 bytes atomically on error.
    fn load(&self, snapshot: &[u8]) -> PyResult<()> {
        self.with(|atlas| atlas.load(snapshot))
    }
}
