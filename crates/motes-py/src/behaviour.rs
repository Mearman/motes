//! The `mote`, `context` and `Signal` objects a behaviour uses. `Mote` and `Context` hold no state of their own: each call acts on the pass of the behaviour running on this thread, so one pair serves every mote of a world, and an object kept after its call raises instead of reaching into the engine.

use crate::errors::{ValidCellId, outside, py_result};
use crate::spaces::Link;
use crate::world::Pen;
use motes::{CellId, Error, Pass, Signal as EngineSignal, SpawnInit};
use motes_host::WorldToken;
use pyo3::prelude::*;
use std::collections::BTreeMap;

/// A deterministic delayed signal queued for delivery at `deliver_tick`.
#[pyclass(frozen, module = "motes", eq, from_py_object)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Signal {
    /// Tick at which the signal becomes visible at `target`.
    #[pyo3(get)]
    deliver_tick: u64,
    /// Originating cell.
    #[pyo3(get)]
    source: CellId,
    /// Destination cell.
    #[pyo3(get)]
    target: CellId,
    /// Channel identifier.
    #[pyo3(get)]
    channel: u16,
    /// Domain-specific signal kind discriminant.
    #[pyo3(get)]
    kind: u16,
    payload: [f64; 4],
}

impl Signal {
    /// Converts to the engine's `Signal`.
    pub(crate) const fn to_engine(self) -> EngineSignal {
        EngineSignal {
            deliver_tick: self.deliver_tick,
            source: self.source,
            target: self.target,
            channel: self.channel,
            kind: self.kind,
            payload: self.payload,
        }
    }
}

impl From<EngineSignal> for Signal {
    fn from(sig: EngineSignal) -> Self {
        Self {
            deliver_tick: sig.deliver_tick,
            source: sig.source,
            target: sig.target,
            channel: sig.channel,
            kind: sig.kind,
            payload: sig.payload,
        }
    }
}

#[pymethods]
impl Signal {
    #[new]
    #[pyo3(signature = (deliver_tick, source, target, channel = 0, kind = 0, payload = None))]
    fn new(
        deliver_tick: u64,
        source: ValidCellId,
        target: ValidCellId,
        channel: u16,
        kind: u16,
        payload: Option<Vec<f64>>,
    ) -> PyResult<Self> {
        let payload = match payload {
            Some(values) => <[f64; 4]>::try_from(values.as_slice()).map_err(|_| {
                crate::errors::InvalidArgumentError::new_err(format!(
                    "signal payload must have 4 floats, received {}",
                    values.len()
                ))
            })?,
            None => [0.0; 4],
        };
        Ok(Self { deliver_tick, source: source.0, target: target.0, channel, kind, payload })
    }

    /// Fixed-size 4-float numeric payload.
    #[getter]
    const fn payload(&self) -> [f64; 4] {
        self.payload
    }

    fn __repr__(&self) -> String {
        format!(
            "Signal(deliver_tick={}, source={}, target={}, channel={}, kind={}, payload={:?})",
            self.deliver_tick, self.source, self.target, self.channel, self.kind, self.payload
        )
    }
}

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

/// Lowers the visited mote's pen; a function for the reason `kill` is one.
fn pen_down(pass: &mut Pass<'_>) -> Result<(), Error> {
    pass.pen_down()
}

/// Raises the visited mote's pen; a function for the reason `kill` is one.
fn pen_up(pass: &mut Pass<'_>) -> Result<(), Error> {
    pass.pen_up()
}

/// Clears the visited mote's strokes; a function for the reason `kill` is one.
fn clear_drawing(pass: &mut Pass<'_>) -> Result<(), Error> {
    pass.clear_drawing()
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
    fn slot(&self) -> PyResult<CellId> {
        in_pass(self.world, |pass| Ok(pass.slot()))
    }

    /// The cell the mote is in, or None when a free mote has left a bounded space.
    #[getter]
    fn cell(&self) -> PyResult<Option<CellId>> {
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

    /// The mote's pen. Pen changes take effect at once, in either kind of pass.
    #[getter]
    fn pen(&self) -> PyResult<Pen> {
        in_pass(self.world, |pass| pass.pen().map(Pen::from))
    }

    /// Lowers the mote's pen, so its moves draw strokes. In a synchronous pass a mote's last move of the pass is drawn, from where it was when the pass began.
    fn pen_down(&self) -> PyResult<()> {
        in_pass(self.world, pen_down)
    }

    /// Raises the mote's pen, so its moves draw nothing.
    fn pen_up(&self) -> PyResult<()> {
        in_pass(self.world, pen_up)
    }

    /// Sets the colour of the mote's pen, a class of the renderer's categorical palette.
    fn set_pen_colour(&self, colour: u32) -> PyResult<()> {
        in_pass(self.world, move |pass| pass.set_pen_colour(colour))
    }

    /// Sets the width of the mote's pen, finite and positive.
    fn set_pen_width(&self, width: f64) -> PyResult<()> {
        in_pass(self.world, move |pass| pass.set_pen_width(width))
    }

    /// Removes every stroke the mote has drawn. In a synchronous pass this happens as the pass ends, so the stroke of the mote's move in the same pass stays.
    fn clear_drawing(&self) -> PyResult<()> {
        in_pass(self.world, clear_drawing)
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

/// What a behaviour may use besides its mote: the tick, the generator, the space, signals and the other motes. Valid only during the call it was passed to.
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
    fn read(&self, kind: &str, slot: ValidCellId, field: &str) -> PyResult<f64> {
        in_pass(self.world, |pass| pass.read(kind, slot.0, field))
    }

    /// The living motes of a free kind in a cell, in ascending slot order.
    fn occupants(&self, kind: &str, cell: ValidCellId) -> PyResult<Vec<CellId>> {
        in_pass(self.world, |pass| pass.occupants(kind, cell.0))
    }

    /// The position of any mote: the centre of its cell for an anchored kind, and in a synchronous pass where a mote of the system's own kind was when the pass began.
    fn position_of(&self, kind: &str, slot: ValidCellId) -> PyResult<Vec<f64>> {
        in_pass(self.world, |pass| pass.position_of(kind, slot.0))
    }

    /// The living motes of a free kind within `radius` of `centre` in a continuous space, boundary included, in ascending slot order, measured the shorter way round each wrapped axis; in a synchronous pass, where the motes were when the pass began.
    fn within_radius(
        &self,
        kind: &str,
        centre: &Bound<'_, PyAny>,
        radius: f64,
    ) -> PyResult<Vec<CellId>> {
        let centre = centre.extract::<Vec<f64>>()?;
        in_pass(self.world, |pass| pass.within_radius(kind, &centre, radius))
    }

    /// Writes a field of any mote at once. Only a sequential pass may do this, and never a conserved field.
    fn write(&self, kind: &str, slot: ValidCellId, field: &str, value: f64) -> PyResult<()> {
        in_pass(self.world, |pass| pass.write(kind, slot.0, field, value))
    }

    /// Removes a living mote of a free kind. Only a sequential pass may do this.
    fn kill(&self, kind: &str, slot: ValidCellId) -> PyResult<()> {
        in_pass(self.world, |pass| pass.kill_mote(kind, slot.0))
    }

    /// Asks to move some of a conserved field of the system's kind from one mote to another; requests settle together when the pass ends, exactly conserving the total.
    #[pyo3(name = "transfer")]
    fn transfer_amount(
        &self,
        field: &str,
        source: ValidCellId,
        target: ValidCellId,
        amount: f64,
    ) -> PyResult<()> {
        in_pass(self.world, |pass| pass.transfer(field, source.0, target.0, amount))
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

    /// Multi-channel links leaving the current cell (or the cell containing the current free mote).
    #[pyo3(signature = (channel = None))]
    fn links(&self, channel: Option<u16>) -> PyResult<Vec<Link>> {
        in_pass(self.world, |pass| {
            pass.links(channel).map(|items| items.into_iter().map(Link::from).collect())
        })
    }

    /// Queues a delayed `Signal` for delivery at `signal.deliver_tick` (strictly greater than current tick).
    fn emit(&self, signal: Signal) -> PyResult<()> {
        in_pass(self.world, |pass| pass.emit(signal.to_engine()))
    }

    /// Signals delivered to `cell` on the current tick, in canonical order.
    fn signals_at(&self, cell: ValidCellId) -> PyResult<Vec<Signal>> {
        in_pass(self.world, |pass| {
            Ok(pass.signals_at(cell.0).iter().copied().map(Signal::from).collect())
        })
    }

    /// Signals delivered to the visited mote's current cell on this tick.
    fn signals_here(&self) -> PyResult<Vec<Signal>> {
        in_pass(self.world, |pass| {
            pass.signals_here().map(|list| list.iter().copied().map(Signal::from).collect())
        })
    }

    /// Explicitly wakes `cell` into the active set.
    fn wake(&self, cell: ValidCellId) -> PyResult<()> {
        in_pass(self.world, |pass| pass.wake(cell.0))
    }
}
