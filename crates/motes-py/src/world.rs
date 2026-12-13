//! Kinds, fields, systems and world specifications described in Python, and the running worlds built from them.

use crate::behaviour::{Context, Mote, spawn_init};
use crate::errors::{py_result, python_raised, to_python};
use crate::spaces::shared_space;
use motes::kind::FieldType;
use motes::{
    Error, FieldSpec, GeneratorSpec, KindSpec, SystemSpec, UpdateMode, World as EngineWorld,
    WorldSpec as EngineSpec,
};
use motes_host::WorldToken;
use pyo3::exceptions::PyRuntimeError;
use pyo3::prelude::*;
use pyo3::types::{PyBytes, PyDict};
use std::collections::BTreeMap;
use std::sync::{Mutex, MutexGuard, TryLockError};

/// How a field of an anchored kind is generated rather than stored from the start: `generate(cell, space, seed)` must be a pure function, evaluated lazily `chunk_size` cells at a time. Generated values are never stored in a snapshot, only the cells behaviours changed since.
#[pyclass(frozen, module = "motes")]
#[derive(Debug)]
pub struct Generator {
    /// Selects the generated content; passed to `generate`.
    #[pyo3(get)]
    seed: u32,
    /// The number of consecutive cells realised together.
    #[pyo3(get)]
    chunk_size: usize,
    /// The value of the field at a cell.
    #[pyo3(get)]
    generate: Py<PyAny>,
}

#[pymethods]
impl Generator {
    #[new]
    #[pyo3(signature = (seed, chunk_size, generate))]
    const fn new(seed: u32, chunk_size: usize, generate: Py<PyAny>) -> Self {
        Self { seed, chunk_size, generate }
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

/// A kind of mote: a name, whether its motes are anchored one per cell, and its fields in the order given.
#[pyclass(frozen, module = "motes")]
#[derive(Debug)]
pub struct Kind {
    /// A unique name within the world.
    #[pyo3(get)]
    name: String,
    /// Whether the kind has exactly one mote per cell.
    #[pyo3(get)]
    anchored: bool,
    fields: Vec<(String, Py<Field>)>,
}

#[pymethods]
impl Kind {
    #[new]
    #[pyo3(signature = (name, *, anchored = false, fields = None))]
    fn new(name: &str, anchored: bool, fields: Option<&Bound<'_, PyDict>>) -> PyResult<Self> {
        let mut declared = Vec::new();
        if let Some(fields) = fields {
            for (field_name, field) in fields.iter() {
                declared.push((field_name.extract::<String>()?, field.extract::<Py<Field>>()?));
            }
        }
        Ok(Self { name: name.to_owned(), anchored, fields: declared })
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

/// A rule applied to every living mote of one kind: `run(mote, context)` is called once per mote, `"sequential"` in a shuffled order where each sees the writes before it, or `"synchronous"` where every mote reads the state from the start of the pass. It runs on ticks that are a multiple of `period`.
#[pyclass(frozen, module = "motes")]
#[derive(Debug)]
pub struct System {
    /// A name, for reports.
    #[pyo3(get)]
    name: String,
    /// The kind whose motes the rule visits.
    #[pyo3(get)]
    kind: String,
    /// `"sequential"` or `"synchronous"`.
    #[pyo3(get)]
    mode: String,
    /// The rule.
    #[pyo3(get)]
    run: Py<PyAny>,
    /// The system runs on ticks that are a multiple of this.
    #[pyo3(get)]
    period: u64,
}

#[pymethods]
impl System {
    #[new]
    #[pyo3(signature = (name, kind, mode, run, *, period = 1))]
    fn new(name: &str, kind: &str, mode: &str, run: Py<PyAny>, period: u64) -> PyResult<Self> {
        update_mode(mode)?;
        Ok(Self {
            name: name.to_owned(),
            kind: kind.to_owned(),
            mode: mode.to_owned(),
            run,
            period,
        })
    }
}

fn update_mode(mode: &str) -> PyResult<UpdateMode> {
    match mode {
        "sequential" => Ok(UpdateMode::Sequential),
        "synchronous" => Ok(UpdateMode::Synchronous),
        other => py_result(Err(Error::InvalidSpec(format!(
            "a system is sequential or synchronous, not {other}"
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
fn engine_spec(py: Python<'_>, spec: &WorldSpec) -> PyResult<EngineSpec> {
    let space = shared_space(spec.space.bind(py))?;
    let mut kinds = Vec::with_capacity(spec.kinds.len());
    for kind in &spec.kinds {
        let kind = kind.get();
        let mut built =
            if kind.anchored { KindSpec::anchored(&kind.name) } else { KindSpec::free(&kind.name) };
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
        let run = system.run.clone_ref(py);
        let mote = mote.clone_ref(py);
        let context = context.clone_ref(py);
        systems.push(
            SystemSpec::new(&system.name, &system.kind, update_mode(&system.mode)?, move |pass| {
                motes_host::visit(pass, token, || {
                    Python::attach(|py| {
                        run.bind(py)
                            .call1((mote.bind(py), context.bind(py)))
                            .map(|_| ())
                            .map_err(python_raised)
                    })
                })
            })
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
        match self.world.try_lock() {
            Ok(world) => Ok(world),
            Err(TryLockError::WouldBlock) => Err(PyRuntimeError::new_err(
                "the world is busy: a behaviour or another thread is running it",
            )),
            Err(TryLockError::Poisoned(_)) => {
                Err(PyRuntimeError::new_err("a panic left the world in an unknown state"))
            }
        }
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

    /// Reads a field of a mote.
    fn read(&self, kind: &str, slot: usize, field: &str) -> PyResult<f64> {
        self.with(|world| world.read(kind, slot, field))
    }

    /// Writes a field of a mote outside any system, conserved fields included.
    fn write(&self, kind: &str, slot: usize, field: &str, value: f64) -> PyResult<()> {
        self.with(|world| world.write(kind, slot, field, value))
    }

    /// The position of a mote: the centre of its cell for an anchored kind.
    fn position_of(&self, kind: &str, slot: usize) -> PyResult<Vec<f64>> {
        self.with(|world| world.position_of(kind, slot))
    }

    /// The living motes of a free kind in a cell, in ascending slot order.
    fn occupants(&self, kind: &str, cell: usize) -> PyResult<Vec<usize>> {
        self.with(|world| world.occupants(kind, cell))
    }

    /// The slot of the living mote of a kind with an id, or None.
    fn slot_of(&self, kind: &str, mote_id: u64) -> PyResult<Option<usize>> {
        self.with(|world| world.slot_of(kind, mote_id))
    }

    /// The slots of the living motes of a kind in ascending order: every cell for an anchored kind.
    fn slots(&self, kind: &str) -> PyResult<Vec<usize>> {
        self.with(|world| world.living_slots(kind))
    }

    /// The number of living motes of a kind.
    fn count(&self, kind: &str) -> PyResult<usize> {
        self.with(|world| world.count(kind))
    }

    /// The sum of a field over the living motes of a kind, added in slot order.
    fn total(&self, kind: &str, field: &str) -> PyResult<f64> {
        self.with(|world| world.total(kind, field))
    }

    /// The whole evolving state as bytes.
    fn serialise<'py>(&self, py: Python<'py>) -> PyResult<Bound<'py, PyBytes>> {
        let bytes = self.with(|world| world.serialise())?;
        Ok(PyBytes::new(py, &bytes))
    }

    /// Replaces the evolving state with a snapshot of the same specification; on an error the world is left as it was.
    fn load(&self, snapshot: &[u8]) -> PyResult<()> {
        self.with(|world| world.load(snapshot))
    }
}
