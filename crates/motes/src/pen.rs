//! Pens and the drawing: every mote holds a pen, and a free mote that moves with its pen down leaves a stroke in the world's drawing.

use crate::error::{Error, Result};
use crate::topology::Space;
use std::collections::BTreeMap;

/// The most strokes a world's drawing holds: 2^20, sixteen for each of the 2^16 cells of the largest world a registered model offers, which `world.rs` checks when it compiles.
///
/// A move that would take the drawing past it is refused with [`Error::DrawingFull`] and not made, so a stroke is never dropped silently.
pub const MAX_STROKES: usize = 1 << 20;

/// The strokes [`MAX_STROKES`] allows for each cell of the largest world.
pub(crate) const STROKES_PER_CELL: u64 = 16;

/// The pen a mote holds: whether it is down, and the colour and width of what it draws.
///
/// A mote that has never changed its pen holds [`Pen::default`], up, in colour 0 and of width 1.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Pen {
    /// Whether a move draws a stroke.
    pub down: bool,
    /// The colour, as a class of the renderer's categorical palette counted from 0: the renderer owns the actual colours, so a stroke contrasts with the background in every colour scheme.
    pub colour: u32,
    /// The width of the line, in the units of the space's coordinates. Finite and positive.
    pub width: f64,
}

/// The pen every mote starts with.
const DEFAULT_PEN: Pen = Pen { down: false, colour: 0, width: 1.0 };

impl Default for Pen {
    fn default() -> Self {
        DEFAULT_PEN
    }
}

impl Pen {
    /// Whether this is the pen every mote starts with, compared bit for bit, so a pen set back to the default leaves nothing in a snapshot.
    pub(crate) const fn is_default(&self) -> bool {
        self.down == DEFAULT_PEN.down
            && self.colour == DEFAULT_PEN.colour
            && self.width.to_bits() == DEFAULT_PEN.width.to_bits()
    }
}

/// Checks that a pen width is finite and positive.
///
/// # Errors
///
/// [`Error::InvalidArgument`] otherwise.
pub(crate) fn check_width(width: f64) -> Result<f64> {
    if width.is_finite() && width > 0.0 {
        Ok(width)
    } else {
        Err(Error::InvalidArgument(format!(
            "a pen width must be finite and positive, received {width}"
        )))
    }
}

/// One straight line of the drawing.
#[derive(Debug, Clone, PartialEq)]
pub struct Stroke {
    /// The id of the mote that drew it, which outlives the mote.
    pub mote: u64,
    /// The tick in which it was drawn.
    pub tick: u64,
    /// Where it starts, with as many coordinates as the space has dimensions.
    pub start: Vec<f64>,
    /// Where it ends.
    pub end: Vec<f64>,
    /// The pen's colour when it was drawn.
    pub colour: u32,
    /// The pen's width when it was drawn.
    pub width: f64,
}

/// A world's drawing: the pen of every mote that holds one other than the default, by mote id, and the strokes in the order they were drawn.
///
/// A pen set back to the default is forgotten, so the drawing of a world that never draws is empty whatever its motes did with their pens, and a snapshot of it holds no drawing at all.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct Drawing {
    pub(crate) pens: BTreeMap<u64, Pen>,
    pub(crate) strokes: Vec<Stroke>,
}

impl Drawing {
    /// The pen of a mote.
    pub(crate) fn pen(&self, mote: u64) -> Pen {
        self.pens.get(&mote).map_or(DEFAULT_PEN, |pen| *pen)
    }

    /// Gives a mote a pen, forgetting it when it is the default.
    pub(crate) fn set_pen(&mut self, mote: u64, pen: Pen) {
        if pen.is_default() {
            self.pens.remove(&mote);
        } else {
            self.pens.insert(mote, pen);
        }
    }

    /// Removes every stroke a mote drew.
    pub(crate) fn clear(&mut self, mote: u64) {
        self.strokes.retain(|stroke| stroke.mote != mote);
    }

    /// The number of strokes a mote drew.
    pub(crate) fn count_of(&self, mote: u64) -> usize {
        self.strokes.iter().filter(|stroke| stroke.mote == mote).count()
    }

    /// Whether the drawing holds no pen and no stroke.
    pub(crate) fn is_empty(&self) -> bool {
        self.pens.is_empty() && self.strokes.is_empty()
    }

    /// Refuses a change that would leave the drawing holding `count` strokes, more than [`MAX_STROKES`].
    pub(crate) const fn check_room(count: usize) -> Result<()> {
        if count > MAX_STROKES { Err(Error::DrawingFull { limit: MAX_STROKES }) } else { Ok(()) }
    }

    /// The strokes of a move from `from` to `to` by a mote holding `pen`, in the space's pieces; none when the pen is up.
    pub(crate) fn strokes_of(
        space: &dyn Space,
        mote: u64,
        tick: u64,
        pen: Pen,
        from: &[f64],
        to: &[f64],
    ) -> Result<Vec<Stroke>> {
        if !pen.down {
            return Ok(Vec::new());
        }
        Ok(space
            .stroke_pieces(from, to)?
            .into_iter()
            .map(|(start, end)| Stroke {
                mote,
                tick,
                start,
                end,
                colour: pen.colour,
                width: pen.width,
            })
            .collect())
    }
}

/// One axis of a path that has a seam: a wrapped axis, which repeats every `period` from `lower`.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Seam {
    /// The coordinate the seam lies at; the axis covers `[lower, lower + period)`.
    pub(crate) lower: f64,
    /// The length after which the axis repeats.
    pub(crate) period: f64,
}

/// One cut of a path at a seam.
#[derive(Debug, Clone, Copy)]
struct Cut {
    t: f64,
    axis: usize,
    /// The coordinate the path meets the seam at.
    seam: f64,
    /// What the later pieces are shifted by on this axis.
    shift: f64,
}

/// The straight pieces of a path from `from` to `to`, both inside the space, where `seams` names each axis that wraps.
///
/// On an axis with a seam the path goes the shorter way round: the delta `to - from` is moved by a period when it is more than half a period either way, so exactly half a period goes straight. The path is cut where an axis's unfolded end `from + delta` lies past a seam (below `lower`, or at or above `lower + period`), at `t = (seam - from) / delta` on that axis; every other axis is cut at `from + t * delta`, and the crossing axis at the seam itself. Cuts at the same `t` are made together. Each later piece is shifted back by the periods crossed so far, an axis that has not crossed keeping its bits, and the last piece ends at `to` itself. A piece whose two ends are equal is dropped, so a path that does not move draws nothing. Each operation is one rounding, with no fused multiply-add.
pub(crate) fn split_at_seams(
    from: &[f64],
    to: &[f64],
    seams: &[Option<Seam>],
) -> Vec<(Vec<f64>, Vec<f64>)> {
    let mut deltas = Vec::with_capacity(from.len());
    let mut cuts = Vec::new();
    for (axis, ((&start, &end), seam)) in from.iter().zip(to).zip(seams).enumerate() {
        let mut delta = end - start;
        if let Some(seam) = seam {
            let half = seam.period / 2.0;
            if delta > half {
                delta -= seam.period;
            } else if delta < -half {
                delta += seam.period;
            }
            let unfolded = start + delta;
            let upper = seam.lower + seam.period;
            if unfolded < seam.lower {
                let t = (seam.lower - start) / delta;
                cuts.push(Cut { t, axis, seam: seam.lower, shift: seam.period });
            } else if unfolded >= upper {
                let t = (upper - start) / delta;
                cuts.push(Cut { t, axis, seam: upper, shift: -seam.period });
            }
        }
        deltas.push(delta);
    }
    cuts.sort_by(|a, b| a.t.total_cmp(&b.t));
    let shifted = |point: &[f64], shift: &[f64]| -> Vec<f64> {
        point
            .iter()
            .zip(shift)
            .map(|(&value, &by)| if by == 0.0 { value } else { value + by })
            .collect()
    };
    let mut pieces = Vec::with_capacity(cuts.len() + 1);
    let mut shift = vec![0.0; from.len()];
    let mut start = from.to_vec();
    let mut rest = cuts.as_slice();
    while let Some(first) = rest.first() {
        let together = rest.iter().take_while(|cut| cut.t.to_bits() == first.t.to_bits()).count();
        let (group, later) = rest.split_at(together);
        // Multiplied and added in two roundings, never fused.
        let mut cut: Vec<f64> = from
            .iter()
            .zip(&deltas)
            .map(|(&value, &delta)| {
                let along = first.t * delta;
                value + along
            })
            .collect();
        for crossing in group {
            if let Some(coordinate) = cut.get_mut(crossing.axis) {
                *coordinate = crossing.seam;
            }
        }
        pieces.push((shifted(&start, &shift), shifted(&cut, &shift)));
        for crossing in group {
            if let Some(by) = shift.get_mut(crossing.axis) {
                *by += crossing.shift;
            }
        }
        start = cut;
        rest = later;
    }
    pieces.push((shifted(&start, &shift), to.to_vec()));
    pieces.retain(|(a, b)| !same_bits(a, b));
    pieces
}

/// Whether two points have the same bits in every coordinate.
pub(crate) fn same_bits(a: &[f64], b: &[f64]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(x, y)| x.to_bits() == y.to_bits())
}
