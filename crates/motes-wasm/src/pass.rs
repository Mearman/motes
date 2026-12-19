//! The operations a behaviour performs on the mote it is visiting and the world around it. They are methods of a world's [`EnginePass`], which acts on the pass of the running behaviour only when that behaviour belongs to its world, so they are valid only while one of the world's behaviours runs. Fields are named by their column (their index among every field of the specification) and kinds by their index.

use crate::cell::{
    cells_to_js, opt_cell_to_js, pack_links, pack_signals, parse_cell_id, unpack_signal,
};
use crate::host::{Host, to_js, with_host};
use motes::{Error, Pass, Pen, SpawnInit, Stroke, js};
use motes_host::WorldToken;
use wasm_bindgen::prelude::*;

/// The running behaviour's pass, as one world's behaviours reach it. Its methods borrow it, since a method taking it by value would free the JavaScript object.
#[wasm_bindgen]
#[derive(Debug, Clone)]
pub struct EnginePass {
    world: WorldToken,
}

impl EnginePass {
    /// The pass of the world with the token.
    pub const fn of(world: WorldToken) -> Self {
        Self { world }
    }

    /// Applies `operation` to the running world's host and the pass of the running behaviour.
    fn act<R>(
        &self,
        operation: impl FnOnce(&Host, &mut Pass<'_>) -> Result<R, Error>,
    ) -> Result<R, JsValue> {
        let token = self.world;
        let outcome =
            motes_host::with_pass(token, |pass| with_host(token, |host| operation(host, pass)))
                .map_err(|outside| Error::NotAllowed(outside.to_string()));
        match outcome {
            Ok(inner) => inner.map_err(|error| to_js(&error)),
            Err(error) => Err(to_js(&error)),
        }
    }
}

#[wasm_bindgen]
impl EnginePass {
    /// The tick being computed.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world.
    pub fn tick(&self) -> Result<f64, JsValue> {
        self.act(|_, pass| Ok(js::u64_to_f64(pass.tick())))
    }

    /// The visited mote's id.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world.
    pub fn id(&self) -> Result<f64, JsValue> {
        self.act(|_, pass| pass.id().map(js::u64_to_f64))
    }

    /// The visited mote's position.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world.
    pub fn position(&self) -> Result<Vec<f64>, JsValue> {
        self.act(|_, pass| pass.position())
    }

    /// The cell the visited mote is in, `undefined` when a free mote has left a bounded space.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world.
    pub fn cell(&self) -> Result<Option<f64>, JsValue> {
        self.act(|_, pass| opt_cell_to_js(pass.cell()?))
    }

    /// Reads a field of the visited mote.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world or for a field of another kind.
    pub fn get(&self, column: usize) -> Result<f64, JsValue> {
        self.act(|host, pass| pass.get(host.column(column)?.1))
    }

    /// Writes a field of the visited mote.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world, for a field of another kind or for a conserved one.
    pub fn set(&self, column: usize, value: f64) -> Result<(), JsValue> {
        self.act(|host, pass| pass.set(host.column(column)?.1, value))
    }

    /// Moves the visited free mote.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world, for an anchored mote or a point of the wrong dimension.
    #[wasm_bindgen(js_name = moveTo)]
    pub fn move_to(&self, point: &[f64]) -> Result<(), JsValue> {
        self.act(|_, pass| pass.move_to(point))
    }

    /// The visited mote's pen as `[down, colour, width]`, `down` 1 or 0.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world.
    pub fn pen(&self) -> Result<Vec<f64>, JsValue> {
        self.act(|_, pass| Ok(pack_pen(pass.pen()?)))
    }

    /// Lowers the visited mote's pen, so its moves draw strokes.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world.
    #[wasm_bindgen(js_name = penDown)]
    pub fn pen_down(&self) -> Result<(), JsValue> {
        self.act(|_, pass| pass.pen_down())
    }

    /// Raises the visited mote's pen, so its moves draw nothing.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world.
    #[wasm_bindgen(js_name = penUp)]
    pub fn pen_up(&self) -> Result<(), JsValue> {
        self.act(|_, pass| pass.pen_up())
    }

    /// Sets the colour of the visited mote's pen, a class of the renderer's categorical palette.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world or for a colour that is not a whole number below 2^32.
    #[wasm_bindgen(js_name = setPenColour)]
    pub fn set_pen_colour(&self, colour: f64) -> Result<(), JsValue> {
        self.act(|_, pass| pass.set_pen_colour(parse_colour(colour)?))
    }

    /// Sets the width of the visited mote's pen.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world or for a width that is not finite and positive.
    #[wasm_bindgen(js_name = setPenWidth)]
    pub fn set_pen_width(&self, width: f64) -> Result<(), JsValue> {
        self.act(|_, pass| pass.set_pen_width(width))
    }

    /// Removes every stroke the visited mote has drawn; in a synchronous pass as it ends, so the stroke of its move in the pass stays.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world.
    #[wasm_bindgen(js_name = clearDrawing)]
    pub fn clear_drawing(&self) -> Result<(), JsValue> {
        self.act(|_, pass| pass.clear_drawing())
    }

    /// Removes the visited free mote.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world or for an anchored mote.
    pub fn kill(&self) -> Result<(), JsValue> {
        self.act(|_, pass| pass.kill())
    }

    /// Reads a field of any mote.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world or for a missing mote.
    pub fn read(&self, column: usize, slot: f64) -> Result<f64, JsValue> {
        self.act(|host, pass| {
            let slot = parse_cell_id(slot, "slot")?;
            let (kind, field) = host.column(column)?;
            pass.read(kind, slot, field)
        })
    }

    /// Writes a field of any mote, at once.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world, in a synchronous pass, for a conserved field or a missing mote.
    pub fn write(&self, column: usize, slot: f64, value: f64) -> Result<(), JsValue> {
        self.act(|host, pass| {
            let slot = parse_cell_id(slot, "slot")?;
            let (kind, field) = host.column(column)?;
            pass.write(kind, slot, field, value)
        })
    }

    /// Removes a living mote of a free kind.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world, in a synchronous pass, for an anchored kind or a dead slot.
    #[wasm_bindgen(js_name = killMote)]
    pub fn kill_mote(&self, kind: usize, slot: f64) -> Result<(), JsValue> {
        self.act(|host, pass| {
            let slot = parse_cell_id(slot, "slot")?;
            pass.kill_mote(host.kind(kind)?, slot)
        })
    }

    /// The living motes of a free kind in a cell, in ascending slot order.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world or for an unknown kind.
    pub fn occupants(&self, kind: usize, cell: f64) -> Result<Vec<f64>, JsValue> {
        self.act(|host, pass| {
            let cell = parse_cell_id(cell, "cell")?;
            cells_to_js(pass.occupants(host.kind(kind)?, cell)?)
        })
    }

    /// The position of any mote of a kind: the centre of its cell for an anchored kind, and in a synchronous pass where a mote of the system's own kind was when the pass began.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world, for an unknown kind or a slot that holds no mote.
    #[wasm_bindgen(js_name = positionOf)]
    pub fn position_of(&self, kind: usize, slot: f64) -> Result<Vec<f64>, JsValue> {
        self.act(|host, pass| {
            let slot = parse_cell_id(slot, "slot")?;
            pass.position_of(host.kind(kind)?, slot)
        })
    }

    /// The living motes of a free kind within `radius` of `centre`, boundary included, in ascending slot order, measured the shorter way round each wrapped axis of a continuous space; in a synchronous pass, where the motes were when the pass began.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world, for an unknown or anchored kind, a space that is not continuous, a radius that is negative or not finite, or a centre the space cannot hold.
    #[wasm_bindgen(js_name = withinRadius)]
    pub fn within_radius(
        &self,
        kind: usize,
        centre: &[f64],
        radius: f64,
    ) -> Result<Vec<f64>, JsValue> {
        self.act(|host, pass| cells_to_js(pass.within_radius(host.kind(kind)?, centre, radius)?))
    }

    /// Asks to move some of a conserved field of the system's kind from the mote in slot `from` to the one in slot `to`.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world or for a field that is not conserved.
    pub fn transfer(&self, column: usize, from: f64, to: f64, amount: f64) -> Result<(), JsValue> {
        self.act(|host, pass| {
            let from = parse_cell_id(from, "from")?;
            let to = parse_cell_id(to, "to")?;
            pass.transfer(host.column(column)?.1, from, to, amount)
        })
    }

    /// Creates a free mote of a kind, with the fields of `columns` set to `values`.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world, for an anchored kind, a conserved field or a position of the wrong dimension.
    pub fn spawn(
        &self,
        kind: usize,
        position: Vec<f64>,
        columns: &[u32],
        values: &[f64],
    ) -> Result<(), JsValue> {
        self.act(|host, pass| {
            let init = spawn_init(host, position, columns, values)?;
            pass.spawn(host.kind(kind)?, init)
        })
    }

    /// Multi-channel links leaving the visited mote's cell, optionally filtered by `channel`, packed as `[target, channel, delay, ...]`.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world or when a target exceeds 53 bits.
    pub fn links(&self, channel: Option<u16>) -> Result<Vec<f64>, JsValue> {
        self.act(|_, pass| pack_links(&pass.links(channel)?))
    }

    /// Queues a delayed [`motes::Signal`] with `[deliverTick, source, target]` header for delivery at `deliverTick`.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world or for an invalid signal.
    pub fn emit(&self, header: &[f64], meta: &[u16], payload: &[f64]) -> Result<(), JsValue> {
        self.act(|_, pass| {
            let signal = unpack_signal(header, meta, payload)?;
            pass.emit(signal)
        })
    }

    /// Signals delivered to `cell` on the current tick, packed as `[deliverTick, source, target, channel, kind, p0, p1, p2, p3, ...]`.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world or for an invalid cell id.
    #[wasm_bindgen(js_name = signalsAt)]
    pub fn signals_at(&self, cell: f64) -> Result<Vec<f64>, JsValue> {
        self.act(|_, pass| {
            let cell = parse_cell_id(cell, "cell")?;
            pack_signals(pass.signals_at(cell))
        })
    }

    /// Signals delivered to the visited mote's current cell on this tick, packed as `[deliverTick, source, target, channel, kind, p0, p1, p2, p3, ...]`.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world.
    #[wasm_bindgen(js_name = signalsHere)]
    pub fn signals_here(&self) -> Result<Vec<f64>, JsValue> {
        self.act(|_, pass| pack_signals(pass.signals_here()?))
    }

    /// Explicitly wakes `cell` into the active set.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world or when `cell` is outside the space.
    pub fn wake(&self, cell: f64) -> Result<(), JsValue> {
        self.act(|_, pass| {
            let cell = parse_cell_id(cell, "cell")?;
            pass.wake(cell)
        })
    }

    /// The next 32 bits of the world's generator, as a number.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world.
    #[wasm_bindgen(js_name = nextU32)]
    pub fn next_u32(&self) -> Result<f64, JsValue> {
        self.act(|_, pass| Ok(f64::from(pass.rng().next_u32())))
    }

    /// The next double in `[0, 1)` of the world's generator.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world.
    #[wasm_bindgen(js_name = nextFloat)]
    pub fn next_float(&self) -> Result<f64, JsValue> {
        self.act(|_, pass| Ok(pass.rng().next_float()))
    }

    /// The next integer in `[0, bound)` of the world's generator.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world or for a zero bound.
    #[wasm_bindgen(js_name = nextInt)]
    pub fn next_int(&self, bound: u32) -> Result<u32, JsValue> {
        self.act(|_, pass| pass.rng().next_int(bound))
    }

    /// The state of the world's generator.
    ///
    /// # Errors
    ///
    /// A `RangeError` outside a behaviour of the world.
    #[wasm_bindgen(js_name = rngState)]
    pub fn rng_state(&self) -> Result<Vec<u32>, JsValue> {
        self.act(|_, pass| Ok(pass.rng().state().to_vec()))
    }
}

/// A column index from JavaScript.
///
/// # Errors
///
/// [`Error::OutOfRange`] when it does not fit the platform's index.
pub fn index(value: u32) -> Result<usize, Error> {
    usize::try_from(value).map_err(|_| Error::OutOfRange(format!("no slot {value}")))
}

/// A spawn init from a position and fields named by column.
///
/// # Errors
///
/// [`Error::InvalidArgument`] for mismatched lists; [`Error::UnknownField`] for a column beyond the specification.
pub fn spawn_init(
    host: &Host,
    position: Vec<f64>,
    columns: &[u32],
    values: &[f64],
) -> Result<SpawnInit, Error> {
    if columns.len() != values.len() {
        return Err(Error::InvalidArgument("every spawned field needs one value".to_owned()));
    }
    let mut init = SpawnInit::at(position);
    for (column, value) in columns.iter().zip(values) {
        init = init.with(host.column(index(*column)?)?.1, *value);
    }
    Ok(init)
}

/// A pen packed for JavaScript as `[down, colour, width]`, `down` 1 or 0.
#[must_use]
pub fn pack_pen(pen: Pen) -> Vec<f64> {
    vec![f64::from(u8::from(pen.down)), f64::from(pen.colour), pen.width]
}

/// A pen colour from JavaScript: a whole number from 0 below 2^32.
///
/// # Errors
///
/// [`Error::InvalidArgument`] otherwise.
pub fn parse_colour(colour: f64) -> Result<u32, Error> {
    js::exact_u64(colour).and_then(|whole| u32::try_from(whole).ok()).ok_or_else(|| {
        Error::InvalidArgument(format!(
            "a pen colour must be a whole number from 0 below 2^32, received {colour}"
        ))
    })
}

/// The strokes of a drawing packed for JavaScript, each as its mote, tick, colour and width followed by its start and end, so each takes `4 + 2 * dimensions` numbers.
#[must_use]
pub fn pack_strokes(strokes: &[Stroke]) -> Vec<f64> {
    let mut out = Vec::new();
    for stroke in strokes {
        out.extend([
            js::u64_to_f64(stroke.mote),
            js::u64_to_f64(stroke.tick),
            f64::from(stroke.colour),
            stroke.width,
        ]);
        out.extend(&stroke.start);
        out.extend(&stroke.end);
    }
    out
}
