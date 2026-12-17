//! What the water models share: a square of land inside a ring of sink cells, a terrain generated from fractal noise, and the rain and flow rules that move conserved water over it.
//!
//! The lattice is bounded and `size + 2` cells a side. The land is the inner `size` by `size` cells and the ring around it is the world outside: water that flows onto an edge cell of the ring has drained away and stays there. The four corners of the ring touch no land, so they are free to serve as ledgers that hold water out of the land's reach, such as the rain still to fall.
//!
//! Terrain height is a generated field, so a snapshot holds only the cells a behaviour has changed. Heights are multiples of a power of two, so edits to them add up exactly.

use crate::cubic::{Axis, CubicLattice, Neighbourhood};
use crate::error::Result;
use crate::js;
use crate::kind::{FieldSpec, GeneratorSpec};
use crate::math::exact_power_of_two;
use crate::model::LayerRange;
use crate::model::shared::plane;
use crate::noise::{FractalOptions, fractal_noise};
use crate::topology::CellId;
use crate::world::{SystemSpec, World};
use std::sync::Arc;

/// The kind every cell of the lattice belongs to.
pub const CELL: &str = "cell";
/// The height of the terrain at a cell.
pub const HEIGHT: &str = "height";
/// The depth of water standing on a cell, a conserved quantity.
pub const DEPTH: &str = "depth";
/// The ring corner that holds the water still to fall as rain: the top left.
pub const RESERVOIR_CELL: CellId = 0;
/// The exponent of the water the reservoir starts with: a power of two, so every balance stays exact.
const RESERVOIR_EXPONENT: i32 = 30;
const WATER_QUANTUM_EXPONENT: i32 = -16;
const HEIGHT_QUANTUM_EXPONENT: i32 = -8;
const OCTAVES: u32 = 4;
/// How many wavelengths of the coarsest noise fit across the land.
const WAVES: f64 = 3.0;
const MIN_WAVELENGTH: f64 = 4.0;
/// The share of the terrain that is noise; the rest is a tilt from the top left down to the bottom right, which gives the water somewhere to go.
const NOISE_SHARE: f64 = 0.7;
const CHUNK_CELLS: u64 = 64;
/// Water at least this deep makes a cell wet.
pub const WET_DEPTH: f64 = 0.05;
/// Share of terrain relief used as the upper bound of the water depth palette.
const DEPTH_RELIEF_SCALE: f64 = 0.5;
/// Floor on the water depth palette's upper bound so flat terrain (`relief == 0`) keeps a valid non-empty range.
const DEPTH_RANGE_MIN: f64 = 1.0;

/// The smallest amount of water a transfer moves.
#[must_use]
pub fn water_quantum() -> f64 {
    exact_power_of_two(WATER_QUANTUM_EXPONENT)
}

/// The step terrain heights are rounded to.
#[must_use]
pub fn height_quantum() -> f64 {
    exact_power_of_two(HEIGHT_QUANTUM_EXPONENT)
}

/// The water the reservoir holds at the start.
#[must_use]
pub fn reservoir_water() -> f64 {
    exact_power_of_two(RESERVOIR_EXPONENT)
}

/// Rounds a height to a multiple of [`height_quantum`].
#[must_use]
pub fn quantise_height(height: f64) -> f64 {
    let step = height_quantum();
    js::round(height / step) * step
}

/// The palette range for a `terrain` water-depth layer: `[0, max(relief * 0.5, 1)]`, clamping the `2^30` reservoir ledger and accumulated drain ring while fitting land pools across the relief parameter range.
#[must_use]
pub fn water_depth_range(relief: f64) -> LayerRange {
    LayerRange::Fixed([0.0, js::max(relief * DEPTH_RELIEF_SCALE, DEPTH_RANGE_MIN)])
}

/// The lattice of a land of `size` cells a side inside its ring.
///
/// # Errors
///
/// As [`CubicLattice::new`].
pub fn ring_space(size: usize) -> Result<Arc<CubicLattice>> {
    let width = js::usize_to_cell(size + 2)?;
    Ok(Arc::new(CubicLattice::new(
        &[Axis::bounded(width), Axis::bounded(width)],
        Neighbourhood::VonNeumann,
    )?))
}

/// Whether a cell is land rather than ring.
#[must_use]
pub fn is_land(cell: CellId, size: usize) -> bool {
    let Ok(size_u64) = u64::try_from(size) else {
        return false;
    };
    let width = size_u64 + 2;
    let x = cell % width;
    let y = cell / width;
    x >= 1 && x <= size_u64 && y >= 1 && y <= size_u64
}

/// Whether a cell is on the ring but not a corner: the cells water drains into.
#[must_use]
pub fn is_edge(cell: CellId, size: usize) -> bool {
    let Ok(size_u64) = u64::try_from(size) else {
        return false;
    };
    let width = size_u64 + 2;
    let x = cell % width;
    let y = cell / width;
    if is_land(cell, size) {
        return false;
    }
    let corner_x = x == 0 || x == size_u64 + 1;
    let corner_y = y == 0 || y == size_u64 + 1;
    !(corner_x && corner_y)
}

/// The cell at a position of the land, from 0 at its left and top edges.
#[must_use]
pub fn land_cell(size: usize, x: usize, y: usize) -> CellId {
    let (Ok(sx), Ok(sy), Ok(ss)) = (u64::try_from(x), u64::try_from(y), u64::try_from(size)) else {
        return 0;
    };
    sx + 1 + (sy + 1) * (ss + 2)
}

/// The ring corner that touches no land, by number clockwise from the reservoir: 0 the top left, 1 the top right, 2 the bottom right, 3 the bottom left. Corners other than the reservoir are free to serve as ledgers.
#[must_use]
pub fn corner(size: usize, number: usize) -> CellId {
    let Ok(ss) = u64::try_from(size) else {
        return 0;
    };
    let last = ss + 1;
    let width = ss + 2;
    match number {
        0 => 0,
        1 => last,
        2 => last + last * width,
        _ => last * width,
    }
}

/// The terrain: a fractal noise plus a tilt, scaled to `relief`, generated from `seed` and rounded to [`height_quantum`]. Ring cells are 0.
pub fn height_field(size: usize, relief: f64, seed: u32) -> FieldSpec {
    let width = js::usize_to_f64(size);
    let wavelength = js::max(width / WAVES, MIN_WAVELENGTH);
    FieldSpec::f64(0.0).generated(GeneratorSpec::new(
        seed,
        CHUNK_CELLS,
        move |cell, space, seed| {
            if !is_land(cell, size) {
                return Ok(0.0);
            }
            let (x, y) = plane(&space.centre_of(cell)?)?;
            let noise = fractal_noise(
                seed,
                &[x / wavelength, y / wavelength],
                FractalOptions::new(OCTAVES),
            )?;
            let tilt = 1.0 - (x + y) / (2.0 * (width + 1.0));
            let rough = NOISE_SHARE * noise;
            let slope = (1.0 - NOISE_SHARE) * tilt;
            Ok(quantise_height(relief * (rough + slope)))
        },
    ))
}

/// The field of water depth: conserved, in multiples of [`water_quantum`].
#[must_use]
pub fn depth_field() -> FieldSpec {
    FieldSpec::f64(0.0).conserved(water_quantum())
}

/// Every land cell asks the reservoir for `amount` of water each tick.
pub fn rain_system(size: usize, amount: f64) -> SystemSpec {
    SystemSpec::synchronous("rain", CELL, move |mote| {
        if is_land(mote.slot(), size) {
            mote.transfer(DEPTH, RESERVOIR_CELL, mote.slot(), amount)?;
        }
        Ok(())
    })
}

/// Water runs downhill: each wet land cell offers `spread` of the drop in water surface to each lower neighbour, never more than the water it has. A neighbour on the ring takes `spread` of the depth, because the ring is a sink. With `spread` at most 0.25 a cell never offers more than it holds.
pub fn flow_system(size: usize, spread: f64) -> SystemSpec {
    SystemSpec::synchronous("flow", CELL, move |mote| {
        let slot = mote.slot();
        if !is_land(slot, size) {
            return Ok(());
        }
        let depth = mote.get(DEPTH)?;
        if depth <= 0.0 {
            return Ok(());
        }
        let surface = mote.get(HEIGHT)? + depth;
        for neighbour in mote.space().neighbours(slot)? {
            let drop = if is_land(neighbour, size) {
                surface
                    - (mote.read(CELL, neighbour, HEIGHT)? + mote.read(CELL, neighbour, DEPTH)?)
            } else {
                depth
            };
            if drop > 0.0 {
                mote.transfer(DEPTH, slot, neighbour, spread * js::min(depth, drop))?;
            }
        }
        Ok(())
    })
}

/// Where the water of a world is, by account.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Ledger {
    /// On the land.
    pub stored: f64,
    /// On the edge of the ring: gone from the land.
    pub drained: f64,
    /// Still in the reservoir.
    pub reservoir: f64,
}

/// The water on the land, drained and in the reservoir.
///
/// # Errors
///
/// Whatever reading a cell returns.
pub fn ledger(world: &World, size: usize) -> Result<Ledger> {
    let mut stored = 0.0;
    let mut drained = 0.0;
    for cell in 0..world.count(CELL)? {
        let depth = world.read(CELL, cell, DEPTH)?;
        if is_land(cell, size) {
            stored += depth;
        } else if is_edge(cell, size) {
            drained += depth;
        }
    }
    Ok(Ledger { stored, drained, reservoir: world.read(CELL, RESERVOIR_CELL, DEPTH)? })
}

/// A field of every land cell in raster order.
///
/// # Errors
///
/// Whatever reading a cell returns.
pub fn land_values(world: &World, size: usize, field: &str) -> Result<Vec<f64>> {
    let mut values = Vec::with_capacity(size * size);
    for y in 0..size {
        for x in 0..size {
            values.push(world.read(CELL, land_cell(size, x, y), field)?);
        }
    }
    Ok(values)
}
