//! The `mote` and `context` objects a behaviour receives. They hold no state of their own: each call acts on the pass of the behaviour running on this thread, so one pair serves every mote of a world, and an object kept after its call raises instead of reaching into the engine.

use crate::errors::{outside, py_result};
use motes::{Error, Pass, SpawnInit};
use motes_host::WorldToken;
use pyo3::prelude::*;
use std::collections::BTreeMap;

/// Applies `operation` to the pass of the running behaviour of a world.
fn in_pass<R>(
    world: WorldToken,
    operation: impl FnOnce(&mut Pass<'_>) -> Result<R, Error>,
) -> PyResult<R> {
    py_result(motes_host::with_pass(world, operation).map_err(outside)?)
}

/// Removes the visited mote; a function rather than `Pass::kill` so it accepts a pass of any lifetime.
fn kill(pass: &mut Pass<'_>) -> Result<(), Error> {
    pass.kill()
}

/// The mote a behaviour is visiting. Valid only during the call it was passed to.
#[pyclass(frozen, module = "motes")]
#[derive(Debug)]
pub struct Mote {
    world: WorldToken,
}

impl Mote {
    /// The mote object of a world.
    pub const fn new(world: WorldToken) -> Self {
        Self { world }
    }
}

#[pymethods]
impl Mote {
    /// The mote's id, unique in the world and never reused.
    #[getter]
    fn id(&self) -> PyResult<u64> {
        in_pass(self.world, |pass| pass.id())
    }

    /// The mote's slot in its kind's storage: the cell for an anchored kind.
    #[getter]
    fn slot(&self) -> PyResult<usize> {
        in_pass(self.world, |pass| Ok(pass.slot()))
    }

    /// The cell the mote is in, or None when a free mote has left a bounded space.
    #[getter]
    fn cell(&self) -> PyResult<Option<usize>> {
        in_pass(self.world, |pass| pass.cell())
    }

    /// The mote's position: the centre of its cell for an anchored kind. In a synchronous pass, where it was when the pass began.
    #[getter]
    fn position(&self) -> PyResult<Vec<f64>> {
        in_pass(self.world, |pass| pass.position())
    }

    /// Reads a field. In a synchronous pass this is the value from the start of the pass.
    fn get(&self, field: &str) -> PyResult<f64> {
        in_pass(self.world, |pass| pass.get(field))
    }

    /// Writes a field. In a synchronous pass the value takes effect when the pass ends; a conserved field moves only by `context.transfer`.
    fn set(&self, field: &str, value: f64) -> PyResult<()> {
        in_pass(self.world, |pass| pass.set(field, value))
    }

    /// Moves a free mote to a point with one coordinate per dimension.
    fn move_to(&self, point: Vec<f64>) -> PyResult<()> {
        in_pass(self.world, move |pass| pass.move_to(&point))
    }

    /// Removes a free mote: at once in a sequential pass, when the pass ends in a synchronous one.
    fn kill(&self) -> PyResult<()> {
        in_pass(self.world, kill)
    }
}

/// The world's random generator as a behaviour sees it: the only source of randomness a behaviour may use.
#[pyclass(frozen, module = "motes")]
#[derive(Debug)]
pub struct WorldRng {
    world: WorldToken,
}

#[pymethods]
impl WorldRng {
    /// The next 32 bits as an integer.
    fn next_u32(&self) -> PyResult<u32> {
        in_pass(self.world, |pass| Ok(pass.rng().next_u32()))
    }

    /// The next float in [0, 1).
    fn next_float(&self) -> PyResult<f64> {
        in_pass(self.world, |pass| Ok(pass.rng().next_float()))
    }

    /// The next integer in [0, bound).
    fn next_int(&self, bound: u32) -> PyResult<u32> {
        in_pass(self.world, |pass| pass.rng().next_int(bound))
    }

    /// The generator's four-word state.
    fn state(&self) -> PyResult<[u32; 4]> {
        in_pass(self.world, |pass| Ok(pass.rng().state()))
    }
}

/// What a behaviour may use besides its mote: the tick, the generator, the space and the other motes. Valid only during the call it was passed to.
#[pyclass(frozen, module = "motes")]
#[derive(Debug)]
pub struct Context {
    world: WorldToken,
    space: Py<PyAny>,
    rng: Py<WorldRng>,
}

impl Context {
    /// A context for a world in a space.
    pub fn new(py: Python<'_>, world: WorldToken, space: Py<PyAny>) -> PyResult<Self> {
        Ok(Self { world, space, rng: Py::new(py, WorldRng { world })? })
    }
}

/// A spawn init from a position and optional field values.
pub fn spawn_init(position: Vec<f64>, fields: Option<BTreeMap<String, f64>>) -> SpawnInit {
    fields
        .into_iter()
        .flatten()
        .fold(SpawnInit::at(position), |init, (field, value)| init.with(field, value))
}

#[pymethods]
impl Context {
    /// The tick being computed.
    #[getter]
    fn tick(&self) -> PyResult<u64> {
        in_pass(self.world, |pass| Ok(pass.tick()))
    }

    /// The world's random generator.
    #[getter]
    fn rng(&self, py: Python<'_>) -> Py<WorldRng> {
        self.rng.clone_ref(py)
    }

    /// The space the world lives in.
    #[getter]
    fn space(&self, py: Python<'_>) -> Py<PyAny> {
        self.space.clone_ref(py)
    }

    /// Reads a field of any mote, with the same visibility rule as `mote.get`.
    fn read(&self, kind: &str, slot: usize, field: &str) -> PyResult<f64> {
        in_pass(self.world, |pass| pass.read(kind, slot, field))
    }

    /// The living motes of a free kind in a cell, in ascending slot order.
    fn occupants(&self, kind: &str, cell: usize) -> PyResult<Vec<usize>> {
        in_pass(self.world, |pass| pass.occupants(kind, cell))
    }

    /// Writes a field of any mote at once. Only a sequential pass may do this, and never a conserved field.
    fn write(&self, kind: &str, slot: usize, field: &str, value: f64) -> PyResult<()> {
        in_pass(self.world, |pass| pass.write(kind, slot, field, value))
    }

    /// Removes a living mote of a free kind. Only a sequential pass may do this.
    fn kill(&self, kind: &str, slot: usize) -> PyResult<()> {
        in_pass(self.world, |pass| pass.kill_mote(kind, slot))
    }

    /// Asks to move some of a conserved field of the system's kind from one mote to another; requests settle together when the pass ends, exactly conserving the total.
    #[pyo3(name = "transfer")]
    fn transfer_amount(
        &self,
        field: &str,
        source: usize,
        target: usize,
        amount: f64,
    ) -> PyResult<()> {
        in_pass(self.world, |pass| pass.transfer(field, source, target, amount))
    }

    /// Creates a free mote at a position with optional field values.
    #[pyo3(signature = (kind, position, fields = None))]
    fn spawn(
        &self,
        kind: &str,
        position: Vec<f64>,
        fields: Option<BTreeMap<String, f64>>,
    ) -> PyResult<()> {
        in_pass(self.world, |pass| pass.spawn(kind, spawn_init(position, fields)))
    }
}
