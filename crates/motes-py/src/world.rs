//! Kinds, fields, systems, focus regions and world specifications described in Python, and the running worlds built from them.

use crate::behaviour::{Context, Mote, Signal, spawn_init};
use crate::errors::{ValidCellId, lock_mutex, py_result, python_raised, to_python};
use crate::spaces::shared_space;
use motes::kind::FieldType;
use motes::{
    CellId, Error, FieldSpec, FocusRegion as EngineFocusRegion, GeneratorSpec, KindSpec,
    Pen as EnginePen, Stroke as EngineStroke, SystemScope, SystemSpec, UpdateMode,
    World as EngineWorld, WorldSpec as EngineSpec,
};
use motes_host::WorldToken;
use pyo3::prelude::*;
use pyo3::types::{PyBytes, PyDict};
use std::collections::BTreeMap;
use std::sync::{Mutex, MutexGuard};

/// How a field of an anchored kind is generated rather than stored from the start: `generate(cell, space, seed)` must be a pure function, evaluated lazily `chunk_size` cells at a time. Generated values are never stored in a snapshot, only the cells behaviours changed since.
#[pyclass(frozen, module = "motes")]
#[derive(Debug)]
pub struct Generator {
    /// Selects the generated content; passed to `generate`.
    #[pyo3(get)]
    seed: u32,
    /// The number of consecutive cells realised together.
    #[pyo3(get)]
    chunk_size: u64,
    /// The value of the field at a cell.
    #[pyo3(get)]
    generate: Py<PyAny>,
}

#[pymethods]
impl Generator {
    #[new]
    #[pyo3(signature = (seed, chunk_size, generate))]
    const fn new(seed: u32, chunk_size: ValidCellId, generate: Py<PyAny>) -> Self {
        Self { seed, chunk_size: chunk_size.0, generate }
    }
}

/// One typed field of a kind: its storage type (`"f64"`, `"i32"` or `"u8"`), the value a new mote starts with, a quantum (a power of two) that makes it conserved, and an optional generator.
#[pyclass(frozen, module = "motes")]
#[derive(Debug)]
pub struct Field {
    /// The storage type.
    #[pyo3(get, name = "type")]
    storage: String,
    /// The value a new mote starts with.
    #[pyo3(get)]
    initial: f64,
    /// The quantum of a conserved field.
    #[pyo3(get)]
    quantum: Option<f64>,
    /// How the field is generated.
    #[pyo3(get)]
    generator: Option<Py<Generator>>,
}

#[pymethods]
impl Field {
    #[new]
    #[pyo3(signature = (field_type = "f64", initial = 0.0, *, quantum = None, generator = None))]
    fn new(
        field_type: &str,
        initial: f64,
        quantum: Option<f64>,
        generator: Option<Py<Generator>>,
    ) -> Self {
        Self { storage: field_type.to_owned(), initial, quantum, generator }
    }
}

/// A kind of mote: a name, whether its motes are anchored one per cell, optional sparse chunk size, and its fields in the order given.
#[pyclass(frozen, module = "motes")]
#[derive(Debug)]
pub struct Kind {
    /// A unique name within the world.
    #[pyo3(get)]
    name: String,
    /// Whether the kind has exactly one mote per cell.
    #[pyo3(get)]
    anchored: bool,
    /// Sparse chunk size when using sparse anchored storage, or None for dense storage.
    #[pyo3(get)]
    chunk_size: Option<u64>,
    fields: Vec<(String, Py<Field>)>,
}

#[pymethods]
impl Kind {
    #[new]
    #[pyo3(signature = (name, *, anchored = false, fields = None, chunk_size = None))]
    fn new(
        name: &str,
        anchored: bool,
        fields: Option<&Bound<'_, PyDict>>,
        chunk_size: Option<ValidCellId>,
    ) -> PyResult<Self> {
        let mut declared = Vec::new();
        if let Some(fields) = fields {
            for (field_name, field) in fields.iter() {
                declared.push((field_name.extract::<String>()?, field.extract::<Py<Field>>()?));
            }
        }
        Ok(Self {
            name: name.to_owned(),
            anchored,
            chunk_size: chunk_size.map(|c| c.0),
            fields: declared,
        })
    }

    /// The fields, by name, in the order given.
    #[getter]
    fn fields<'py>(&self, py: Python<'py>) -> PyResult<Bound<'py, PyDict>> {
        let fields = PyDict::new(py);
        for (name, field) in &self.fields {
            fields.set_item(name, field.clone_ref(py))?;
        }
        Ok(fields)
    }
}

/// The pen a mote holds. Every mote starts with its pen up, in colour 0 and of width 1.
#[pyclass(frozen, module = "motes", eq, from_py_object)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Pen {
    /// Whether the mote's moves draw strokes.
    #[pyo3(get)]
    down: bool,
    /// The colour, a class of the renderer's categorical palette counted from 0.
    #[pyo3(get)]
    colour: u32,
    /// The width of the line, in the units of the space's coordinates.
    #[pyo3(get)]
    width: f64,
}

impl From<EnginePen> for Pen {
    fn from(pen: EnginePen) -> Self {
        Self { down: pen.down, colour: pen.colour, width: pen.width }
    }
}

#[pymethods]
impl Pen {
    fn __repr__(&self) -> String {
        format!(
            "Pen(down={}, colour={}, width={})",
            if self.down { "True" } else { "False" },
            self.colour,
            self.width
        )
    }
}

/// One straight line of a world's drawing, drawn by a free mote that moved with its pen down. A move across a wrapped axis's seam draws one stroke on each side of it.
#[pyclass(frozen, module = "motes", eq, from_py_object)]
#[derive(Debug, Clone, PartialEq)]
pub struct Stroke {
    /// The id of the mote that drew it, which outlives the mote.
    #[pyo3(get)]
    mote: u64,
    /// The tick in which it was drawn.
    #[pyo3(get)]
    tick: u64,
    /// Where it starts: a cell's centre on a lattice, the position itself in a continuous space.
    #[pyo3(get)]
    start: Vec<f64>,
    /// Where it ends.
    #[pyo3(get)]
    end: Vec<f64>,
    /// The pen's colour when it was drawn.
    #[pyo3(get)]
    colour: u32,
    /// The pen's width when it was drawn.
    #[pyo3(get)]
    width: f64,
}

impl From<&EngineStroke> for Stroke {
    fn from(stroke: &EngineStroke) -> Self {
        Self {
            mote: stroke.mote,
            tick: stroke.tick,
            start: stroke.start.clone(),
            end: stroke.end.clone(),
            colour: stroke.colour,
            width: stroke.width,
        }
    }
}

#[pymethods]
impl Stroke {
    fn __repr__(&self) -> String {
        format!(
            "Stroke(mote={}, tick={}, start={:?}, end={:?}, colour={}, width={})",
            self.mote, self.tick, self.start, self.end, self.colour, self.width
        )
    }
}

/// A deterministic region of interest pinned in simulation state that keeps surrounding cells active.
#[pyclass(frozen, module = "motes", eq, ord, from_py_object)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct FocusRegion {
    /// Stable caller-assigned region identifier.
    #[pyo3(get)]
    region_id: u32,
    /// Center cell of the focus region.
    #[pyo3(get)]
    center: CellId,
    /// Number of neighbour rings around `center` kept active.
    #[pyo3(get)]
    radius: u32,
}

impl From<EngineFocusRegion> for FocusRegion {
    fn from(region: EngineFocusRegion) -> Self {
        Self { region_id: region.id, center: region.center, radius: region.radius }
    }
}

#[pymethods]
impl FocusRegion {
    #[new]
    const fn new(region_id: u32, center: ValidCellId, radius: u32) -> Self {
        Self { region_id, center: center.0, radius }
    }

    fn __repr__(&self) -> String {
        format!(
            "FocusRegion(region_id={}, center={}, radius={})",
            self.region_id, self.center, self.radius
        )
    }
}

/// A rule applied to living motes of one kind: `run(mote, context)` is called once per mote, `"sequential"`, `"synchronous"`, or `"active"` (active-set synchronous, or paired with `halo`). It runs on ticks that are a multiple of `period`.
#[pyclass(frozen, module = "motes")]
#[derive(Debug)]
pub struct System {
    /// A name, for reports.
    #[pyo3(get)]
    name: String,
    /// The kind whose motes the rule visits.
    #[pyo3(get)]
    kind: String,
    /// `"sequential"`, `"synchronous"`, or `"active"`.
    #[pyo3(get)]
    mode: String,
    /// The rule.
    #[pyo3(get)]
    run: Py<PyAny>,
    /// The system runs on ticks that are a multiple of this.
    #[pyo3(get)]
    period: u64,
    /// Halo ring count when active-scoped, or None for full-kind scope.
    #[pyo3(get)]
    halo: Option<u32>,
    scope_name: &'static str,
}

#[pymethods]
impl System {
    #[new]
    #[pyo3(signature = (name, kind, mode, run, *, period = 1, halo = None, scope = None))]
    fn new(
        name: &str,
        kind: &str,
        mode: &str,
        run: Py<PyAny>,
        period: u64,
        halo: Option<u32>,
        scope: Option<&str>,
    ) -> PyResult<Self> {
        let (_, resolved_scope) = parse_system_mode_and_scope(mode, halo, scope)?;
        let (scope_name, resolved_halo) = match resolved_scope {
            SystemScope::All => ("all", None),
            SystemScope::Active { halo: h } => ("active", Some(h)),
        };
        Ok(Self {
            name: name.to_owned(),
            kind: kind.to_owned(),
            mode: mode.to_owned(),
            run,
            period,
            halo: resolved_halo,
            scope_name,
        })
    }

    /// Creates an active-scoped system that visits only active seed cells expanded by `halo` rings.
    #[staticmethod]
    #[pyo3(signature = (name, kind, mode, halo, run, *, period = 1))]
    fn active(
        name: &str,
        kind: &str,
        mode: &str,
        halo: u32,
        run: Py<PyAny>,
        period: u64,
    ) -> PyResult<Self> {
        Self::new(name, kind, mode, run, period, Some(halo), Some("active"))
    }

    /// Visit scope: `"all"` or `"active"`.
    #[getter]
    const fn scope(&self) -> &'static str {
        self.scope_name
    }
}

fn parse_system_mode_and_scope(
    mode: &str,
    halo: Option<u32>,
    scope: Option<&str>,
) -> PyResult<(UpdateMode, SystemScope)> {
    let default_halo = halo.unwrap_or(0);
    match mode {
        "active" => {
            if let Some(given) = scope
                && given != "active"
            {
                return py_result(Err(Error::InvalidSpec(format!(
                    "mode 'active' requires active scope, not {given}"
                ))));
            }
            Ok((UpdateMode::Synchronous, SystemScope::Active { halo: default_halo }))
        }
        "sequential" | "synchronous" => {
            let update =
                if mode == "sequential" { UpdateMode::Sequential } else { UpdateMode::Synchronous };
            let system_scope = match (scope, halo) {
                (None | Some("all"), None) => SystemScope::All,
                (Some("all"), Some(_)) => {
                    return py_result(Err(Error::InvalidSpec(
                        "halo is only valid with active scope".to_owned(),
                    )));
                }
                (None | Some("active"), Some(h)) => SystemScope::Active { halo: h },
                (Some("active"), None) => SystemScope::Active { halo: 0 },
                (Some(other), _) => {
                    return py_result(Err(Error::InvalidSpec(format!(
                        "a system scope is all or active, not {other}"
                    ))));
                }
            };
            Ok((update, system_scope))
        }
        other => py_result(Err(Error::InvalidSpec(format!(
            "a system is sequential, synchronous or active, not {other}"
        )))),
    }
}

fn field_type(name: &str) -> PyResult<FieldType> {
    match name {
        "f64" => Ok(FieldType::F64),
        "i32" => Ok(FieldType::I32),
        "u8" => Ok(FieldType::U8),
        other => py_result(Err(Error::InvalidSpec(format!("unknown field type {other}")))),
    }
}

/// Everything that defines a world apart from its evolving state: the space, the seed of its generator, the kinds and the systems in the order they run within a tick.
#[pyclass(frozen, module = "motes")]
#[derive(Debug)]
pub struct WorldSpec {
    /// The space.
    #[pyo3(get)]
    space: Py<PyAny>,
    /// The seed of the world's generator.
    #[pyo3(get)]
    seed: u32,
    /// The kinds of mote.
    #[pyo3(get)]
    kinds: Vec<Py<Kind>>,
    /// The systems.
    #[pyo3(get)]
    systems: Vec<Py<System>>,
}

#[pymethods]
impl WorldSpec {
    #[new]
    #[pyo3(signature = (space, seed, kinds, systems = None))]
    fn new(
        space: &Bound<'_, PyAny>,
        seed: u32,
        kinds: Vec<Py<Kind>>,
        systems: Option<Vec<Py<System>>>,
    ) -> PyResult<Self> {
        shared_space(space)?;
        let all_systems: Vec<Py<System>> = systems.into_iter().flatten().collect();
        Ok(Self { space: space.clone().unbind(), seed, kinds, systems: all_systems })
    }
}

/// The engine's field from a Python field, its generator calling back into Python with the space object.
fn field_spec(py: Python<'_>, field: &Field, space: &Py<PyAny>) -> PyResult<FieldSpec> {
    let mut spec = FieldSpec::new(field_type(&field.storage)?, field.initial);
    if let Some(quantum) = field.quantum {
        spec = spec.conserved(quantum);
    }
    if let Some(generator) = &field.generator {
        let generator = generator.get();
        let generate = generator.generate.clone_ref(py);
        let space = space.clone_ref(py);
        spec = spec.generated(GeneratorSpec::new(
            generator.seed,
            generator.chunk_size,
            move |cell, _, seed| {
                Python::attach(|py| {
                    generate
                        .bind(py)
                        .call1((cell, space.bind(py), seed))
                        .and_then(|value| value.extract::<f64>())
                        .map_err(python_raised)
                })
            },
        ));
    }
    Ok(spec)
}

/// The engine's specification, whose behaviours call the Python functions with one shared mote and context.
pub fn engine_spec(py: Python<'_>, spec: &WorldSpec) -> PyResult<EngineSpec> {
    let space = shared_space(spec.space.bind(py))?;
    let mut kinds = Vec::with_capacity(spec.kinds.len());
    for kind in &spec.kinds {
        let kind = kind.get();
        let mut built = kind.chunk_size.map_or_else(
            || {
                if kind.anchored {
                    KindSpec::anchored(&kind.name)
                } else {
                    KindSpec::free(&kind.name)
                }
            },
            |chunk_size| {
                let mut sparse = KindSpec::anchored_sparse(&kind.name, chunk_size);
                sparse.anchored = kind.anchored;
                sparse
            },
        );
        for (name, field) in &kind.fields {
            built = built.field(name, field_spec(py, field.get(), &spec.space)?);
        }
        kinds.push(built);
    }
    let token = WorldToken::fresh();
    let mote = Py::new(py, Mote::new(token))?;
    let context = Py::new(py, Context::new(py, token, spec.space.clone_ref(py))?)?;
    let mut systems = Vec::with_capacity(spec.systems.len());
    for system in &spec.systems {
        let system = system.get();
        let (update_mode, scope) =
            parse_system_mode_and_scope(&system.mode, system.halo, Some(system.scope_name))?;
        let run = system.run.clone_ref(py);
        let mote = mote.clone_ref(py);
        let context = context.clone_ref(py);
        systems.push(
            SystemSpec::new(&system.name, &system.kind, update_mode, move |pass| {
                motes_host::visit(pass, token, || {
                    Python::attach(|py| {
                        run.bind(py)
                            .call1((mote.bind(py), context.bind(py)))
                            .map(|_| ())
                            .map_err(python_raised)
                    })
                })
            })
            .with_scope(scope)
            .every(system.period),
        );
    }
    Ok(EngineSpec { space, seed: spec.seed, kinds, systems })
}

/// A running simulation. Its methods are safe to call from any thread; a call made while another is running (from a behaviour, or another thread while the interpreter lock is released for a run) raises `RuntimeError`.
#[pyclass(frozen, module = "motes")]
#[derive(Debug)]
pub struct World {
    world: Mutex<EngineWorld>,
    spec: Py<WorldSpec>,
}

impl World {
    fn lock(&self) -> PyResult<MutexGuard<'_, EngineWorld>> {
        lock_mutex(&self.world, "the world is busy: a behaviour or another thread is running it")
    }

    /// Applies `operation` to the world, holding the interpreter lock.
    fn with<R>(&self, operation: impl FnOnce(&mut EngineWorld) -> Result<R, Error>) -> PyResult<R> {
        let mut world = self.lock()?;
        py_result(operation(&mut world))
    }

    /// Applies `operation` to the world with the interpreter lock released, so other Python threads run while the engine works; behaviours take the lock back for each call.
    fn detached<R: Send>(
        &self,
        py: Python<'_>,
        operation: impl FnOnce(&mut EngineWorld) -> Result<R, Error> + Send,
    ) -> PyResult<R> {
        let mut world = self.lock()?;
        let engine: &mut EngineWorld = &mut world;
        let outcome = py.detach(move || operation(engine));
        drop(world);
        outcome.map_err(|error| to_python(&error))
    }

    fn build(py: Python<'_>, spec: Py<WorldSpec>, snapshot: Option<&[u8]>) -> PyResult<Self> {
        let engine = engine_spec(py, spec.get())?;
        let world = py_result(match snapshot {
            Some(bytes) => EngineWorld::restore(engine, bytes),
            None => EngineWorld::new(engine),
        })?;
        Ok(Self { world: Mutex::new(world), spec })
    }
}

#[pymethods]
impl World {
    #[new]
    fn new(py: Python<'_>, spec: Py<WorldSpec>) -> PyResult<Self> {
        Self::build(py, spec, None)
    }

    /// A world rebuilt from the bytes of `serialise`, continuing exactly as the original would have.
    #[staticmethod]
    fn restore(py: Python<'_>, spec: Py<WorldSpec>, snapshot: &[u8]) -> PyResult<Self> {
        Self::build(py, spec, Some(snapshot))
    }

    /// The specification the world was built from.
    #[getter]
    fn spec(&self, py: Python<'_>) -> Py<WorldSpec> {
        self.spec.clone_ref(py)
    }

    /// The number of ticks computed so far.
    #[getter]
    fn tick(&self) -> PyResult<u64> {
        self.with(|world| Ok(world.tick()))
    }

    /// Computes one tick.
    fn step(&self, py: Python<'_>) -> PyResult<()> {
        self.detached(py, EngineWorld::step)
    }

    /// Computes several ticks.
    fn run(&self, py: Python<'_>, ticks: u64) -> PyResult<()> {
        self.detached(py, |world| world.run(ticks))
    }

    /// Creates a free mote outside any system, with any field values (conserved ones included), and returns its id.
    #[pyo3(signature = (kind, position, fields = None))]
    fn spawn(
        &self,
        kind: &str,
        position: Vec<f64>,
        fields: Option<BTreeMap<String, f64>>,
    ) -> PyResult<u64> {
        self.with(|world| world.spawn(kind, &spawn_init(position, fields)))
    }

    /// Reads a field of a mote purely, evaluating untouched sparse/generated cells without altering snapshots.
    fn read(&self, kind: &str, slot: ValidCellId, field: &str) -> PyResult<f64> {
        self.with(|world| world.read(kind, slot.0, field))
    }

    /// Reads a list of cells of one field purely for windowed projection.
    fn read_cells(&self, kind: &str, field: &str, cells: Vec<ValidCellId>) -> PyResult<Vec<f64>> {
        let ids: Vec<CellId> = cells.into_iter().map(|c| c.0).collect();
        self.with(|world| world.read_cells(kind, field, &ids))
    }

    /// Writes a field of a mote outside any system, conserved fields included.
    fn write(&self, kind: &str, slot: ValidCellId, field: &str, value: f64) -> PyResult<()> {
        self.with(|world| world.write(kind, slot.0, field, value))
    }

    /// The position of a mote: the centre of its cell for an anchored kind.
    fn position_of(&self, kind: &str, slot: ValidCellId) -> PyResult<Vec<f64>> {
        self.with(|world| world.position_of(kind, slot.0))
    }

    /// The pen of a living mote.
    fn pen(&self, kind: &str, slot: ValidCellId) -> PyResult<Pen> {
        self.with(|world| world.pen(kind, slot.0).map(Pen::from))
    }

    /// Lowers a mote's pen, so its moves draw strokes.
    fn pen_down(&self, kind: &str, slot: ValidCellId) -> PyResult<()> {
        self.with(|world| world.pen_down(kind, slot.0))
    }

    /// Raises a mote's pen, so its moves draw nothing.
    fn pen_up(&self, kind: &str, slot: ValidCellId) -> PyResult<()> {
        self.with(|world| world.pen_up(kind, slot.0))
    }

    /// Sets the colour of a mote's pen, a class of the renderer's categorical palette.
    fn set_pen_colour(&self, kind: &str, slot: ValidCellId, colour: u32) -> PyResult<()> {
        self.with(|world| world.set_pen_colour(kind, slot.0, colour))
    }

    /// Sets the width of a mote's pen, finite and positive.
    fn set_pen_width(&self, kind: &str, slot: ValidCellId, width: f64) -> PyResult<()> {
        self.with(|world| world.set_pen_width(kind, slot.0, width))
    }

    /// Removes every stroke a mote has drawn, leaving every other mote's.
    fn clear_drawing(&self, kind: &str, slot: ValidCellId) -> PyResult<()> {
        self.with(|world| world.clear_drawing(kind, slot.0))
    }

    /// The drawing: every stroke drawn and not cleared, in the order drawn. A sequential pass draws as its moves are made; a synchronous pass draws as it ends, in ascending order of mote id.
    fn strokes(&self) -> PyResult<Vec<Stroke>> {
        self.with(|world| Ok(world.strokes().iter().map(Stroke::from).collect()))
    }

    /// The living motes of a free kind in a cell, in ascending slot order.
    fn occupants(&self, kind: &str, cell: ValidCellId) -> PyResult<Vec<CellId>> {
        self.with(|world| world.occupants(kind, cell.0))
    }

    /// The living motes of a free kind within `radius` of `centre` in a continuous space, boundary included, in ascending slot order, measured the shorter way round each wrapped axis.
    fn within_radius(
        &self,
        kind: &str,
        centre: &Bound<'_, PyAny>,
        radius: f64,
    ) -> PyResult<Vec<CellId>> {
        let centre = centre.extract::<Vec<f64>>()?;
        self.with(|world| world.within_radius(kind, &centre, radius))
    }

    /// The slot of the living mote of a kind with an id, or None.
    fn slot_of(&self, kind: &str, mote_id: u64) -> PyResult<Option<CellId>> {
        self.with(|world| world.slot_of(kind, mote_id))
    }

    /// The slots of the living motes of a kind in ascending order: every cell for an anchored kind. Refuses large sparse kinds (use `materialised_cells`).
    fn slots(&self, kind: &str) -> PyResult<Vec<CellId>> {
        self.with(|world| world.living_slots(kind))
    }

    /// The number of living motes of a kind.
    fn count(&self, kind: &str) -> PyResult<u64> {
        self.with(|world| world.count(kind))
    }

    /// The sum of a field over the living motes of a kind, added in slot order.
    fn total(&self, kind: &str, field: &str) -> PyResult<f64> {
        self.with(|world| world.total(kind, field))
    }

    /// Registers or updates a deterministic `FocusRegion`.
    fn add_focus(&self, region_id: u32, center: ValidCellId, radius: u32) -> PyResult<()> {
        self.with(|world| world.add_focus(region_id, center.0, radius))
    }

    /// Removes a `FocusRegion`, returning whether it existed.
    fn remove_focus(&self, region_id: u32) -> PyResult<bool> {
        self.with(|world| Ok(world.remove_focus(region_id)))
    }

    /// Current registered focus regions in deterministic `region_id` order.
    fn focus_regions(&self) -> PyResult<Vec<FocusRegion>> {
        self.with(|world| Ok(world.focus_regions().into_iter().map(FocusRegion::from).collect()))
    }

    /// Explicitly marks `cell` active for the next tick.
    fn wake_cell(&self, cell: ValidCellId) -> PyResult<()> {
        self.with(|world| world.wake_cell(cell.0))
    }

    /// Explicitly woken cells scheduled for the next tick, in ascending order.
    fn woken_cells(&self) -> PyResult<Vec<CellId>> {
        self.with(|world| Ok(world.woken_cells()))
    }

    /// Queues a delayed `Signal` outside a system pass.
    fn emit(&self, signal: Signal) -> PyResult<()> {
        self.with(|world| world.emit(signal.to_engine()))
    }

    /// Number of pending signals across all future ticks.
    fn pending_signal_count(&self) -> PyResult<usize> {
        self.with(|world| Ok(world.pending_signal_count()))
    }

    /// Pending signals ordered deterministically.
    fn pending_signals(&self) -> PyResult<Vec<Signal>> {
        self.with(|world| Ok(world.pending_signals().into_iter().map(Signal::from).collect()))
    }

    /// Currently materialised cells of a sparse anchored kind (or all living slots of a dense kind).
    fn materialised_cells(&self, kind: &str) -> PyResult<Vec<CellId>> {
        self.with(|world| world.materialised_cells(kind))
    }

    /// Number of materialised sparse chunks for `kind` (0 for dense kinds).
    fn materialised_chunk_count(&self, kind: &str) -> PyResult<usize> {
        self.with(|world| world.materialised_chunk_count(kind))
    }

    /// Evicts sparse chunk pages of `kind` whose cells all match their baseline.
    fn compact_kind(&self, kind: &str) -> PyResult<usize> {
        self.with(|world| world.compact_kind(kind))
    }

    /// Whether a kind is anchored.
    fn is_anchored(&self, kind: &str) -> PyResult<bool> {
        self.with(|world| world.is_anchored(kind))
    }

    /// Sums a field strictly over currently materialised sparse cells (or all living motes if dense).
    fn materialised_total(&self, kind: &str, field: &str) -> PyResult<f64> {
        self.with(|world| world.materialised_total(kind, field))
    }

    /// Canonical `(cell, value)` edits differing from baseline for a field.
    fn edited_cells(&self, kind: &str, field: &str) -> PyResult<Vec<(CellId, f64)>> {
        self.with(|world| world.edited_cells(kind, field))
    }

    /// The whole evolving state as v3 observation-invariant bytes.
    fn serialise<'py>(&self, py: Python<'py>) -> PyResult<Bound<'py, PyBytes>> {
        let bytes = self.with(|world| world.serialise())?;
        Ok(PyBytes::new(py, &bytes))
    }

    /// Replaces the evolving state with a snapshot of the same specification; on an error the world is left as it was.
    fn load(&self, snapshot: &[u8]) -> PyResult<()> {
        self.with(|world| world.load(snapshot))
    }
}
