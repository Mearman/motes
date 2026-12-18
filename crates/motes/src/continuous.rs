//! Continuous spaces: points with exact double coordinates in N dimensions, each axis wrapped or bounded, binned into uniform cells so that neighbours within a radius are found without visiting every mote.

use crate::cubic::{Axis, CubicLattice, Neighbourhood};
use crate::error::{Error, Result};
use crate::js;
use crate::pen::{Seam, split_at_seams};
use crate::topology::{CellId, ContinuousAxisSummary, Space, SpaceKind, check_dimensions};
use std::borrow::Cow;
use std::collections::BTreeSet;

/// The share of an axis's extent plus the radius by which a radius query widens the range of bins it visits, on top of one whole bin. A coordinate whose computed distance passes the exact comparison lies within a few rounding steps of the radius, and 2^-48 of the larger of the extent and the radius is many such steps, so no bin holding a mote within the radius is left out.
const ROUNDING_MARGIN: f64 = 1.0 / 281_474_976_710_656.0;

/// One axis of a continuous space.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ContinuousAxis {
    /// The length of the axis: coordinates lie in `[0, extent)`. Finite and positive.
    pub extent: f64,
    /// Whether the axis wraps around, so a coordinate past one end re-enters at the other.
    pub wrap: bool,
}

impl ContinuousAxis {
    /// An axis of length `extent` that wraps around.
    #[must_use]
    pub const fn wrapped(extent: f64) -> Self {
        Self { extent, wrap: true }
    }

    /// An axis of length `extent` with two ends, outside which no point lies.
    #[must_use]
    pub const fn bounded(extent: f64) -> Self {
        Self { extent, wrap: false }
    }

    /// The coordinate a value is held at on this axis: itself when it lies in `[0, extent)`, the remainder of the division by the extent on a wrapped axis, and `None` when it is not finite or lies outside a bounded axis. A coordinate already in range keeps its bits, so folding is idempotent.
    fn fold(self, value: f64) -> Option<f64> {
        if !value.is_finite() {
            return None;
        }
        if (0.0..self.extent).contains(&value) {
            return Some(value);
        }
        if !self.wrap {
            return None;
        }
        // `%` is the exact IEEE remainder, with the sign of the value.
        let remainder = value % self.extent;
        if remainder >= 0.0 {
            return Some(remainder);
        }
        let shifted = remainder + self.extent;
        // A negative remainder smaller than half a unit in the last place of the extent rounds up to the extent itself, which is the start of the axis.
        Some(if shifted < self.extent { shifted } else { 0.0 })
    }
}

/// An implicit N-dimensional continuous space.
///
/// A point is any finite coordinate per axis in `[0, extent)`, held exactly: a free mote is stored where it was put, folded back into range along a wrapped axis, and refused outside a bounded one. For neighbour queries the space is cut into uniform bins of side `bin`, which are its cells (`ceil(extent / bin)` along each axis, the last one narrower when the bin does not divide the extent), numbered with the first axis varying fastest; two bins are neighbours when they touch, as in a Moore lattice of the bins.
///
/// ```
/// use motes::continuous::{ContinuousAxis, ContinuousSpace};
/// use motes::Space;
/// let space = ContinuousSpace::new(&[ContinuousAxis::wrapped(10.0), ContinuousAxis::bounded(4.5)], 1.0)?;
/// assert_eq!(space.cell_count(), 50);
/// assert_eq!(space.fold_point(&[-0.5, 4.25])?.as_ref(), &[9.5, 4.25]);
/// assert!(space.fold_point(&[0.0, 4.5]).is_err());
/// assert_eq!(space.squared_distance(&[0.5, 1.0], &[9.5, 1.0])?, 1.0);
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone)]
pub struct ContinuousSpace {
    axes: Vec<ContinuousAxis>,
    bin: f64,
    /// The number of bins along each axis, as a double.
    bins: Vec<f64>,
    strides: Vec<u64>,
    lattice: CubicLattice,
}

impl ContinuousSpace {
    /// Creates a space from its axes, in coordinate order, and the side of its bins.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidSpec`] when there is no axis, an extent or the bin is not finite and positive, or the bins number more than the 53-bit cell limit.
    pub fn new(axes: &[ContinuousAxis], bin: f64) -> Result<Self> {
        if axes.is_empty() {
            return Err(Error::InvalidSpec(
                "a continuous space needs at least one axis".to_owned(),
            ));
        }
        if !bin.is_finite() || bin <= 0.0 {
            return Err(Error::InvalidSpec(format!(
                "the bin size must be finite and positive, received {bin}"
            )));
        }
        let mut bins = Vec::with_capacity(axes.len());
        let mut lattice_axes = Vec::with_capacity(axes.len());
        let mut strides = Vec::with_capacity(axes.len());
        let mut stride: u64 = 1;
        for axis in axes {
            if !axis.extent.is_finite() || axis.extent <= 0.0 {
                return Err(Error::InvalidSpec(format!(
                    "an axis extent must be finite and positive, received {}",
                    axis.extent
                )));
            }
            // The bin of the largest coordinate below the extent is the last one, so every bin index a coordinate in range maps to exists, and the last bin is never empty.
            let last = (f64::from_bits(axis.extent.to_bits() - 1) / bin).floor();
            let count = last + 1.0;
            let size = js::exact_u64(count).ok_or_else(|| {
                Error::InvalidSpec(format!(
                    "an axis of extent {} has too many bins of size {bin}",
                    axis.extent
                ))
            })?;
            bins.push(count);
            lattice_axes.push(Axis { size, wrap: axis.wrap });
            strides.push(stride);
            stride = stride.checked_mul(size).ok_or_else(|| {
                Error::InvalidSpec("the continuous space has too many bins".to_owned())
            })?;
        }
        let lattice = CubicLattice::new(&lattice_axes, Neighbourhood::Moore)?;
        Ok(Self { axes: axes.to_vec(), bin, bins, strides, lattice })
    }

    /// The axes, in coordinate order.
    #[must_use]
    pub fn axes(&self) -> &[ContinuousAxis] {
        &self.axes
    }

    /// The number of bins along each axis, in axis order: the bins of a lattice laid over the space, whose product is the number of cells. The last bin of an axis whose extent is not a whole number of bins is the short one that ends at the extent.
    #[must_use]
    pub fn bin_counts(&self) -> Vec<u64> {
        self.lattice.axis_sizes()
    }

    /// The side of a bin along every axis.
    #[must_use]
    pub const fn bin(&self) -> f64 {
        self.bin
    }

    /// The bin a coordinate in range lies in along an axis, as a double. Division and `floor` are monotonic, so a larger coordinate never has a smaller bin; values at or past the extent count as the last bin.
    fn bin_of(&self, axis: usize, value: f64) -> Result<f64> {
        let count = self.bins.get(axis).copied().ok_or_else(|| missing_axis(axis))?;
        Ok(js::min((value / self.bin).floor(), count - 1.0))
    }

    /// The cell of a point already folded into range.
    fn cell_of_folded(&self, point: &[f64]) -> Result<CellId> {
        let mut cell: CellId = 0;
        for (axis, (&value, &stride)) in point.iter().zip(&self.strides).enumerate() {
            let index = js::exact_u64(self.bin_of(axis, value)?).ok_or_else(|| {
                Error::InvalidArgument(format!("coordinate {value} has no bin on axis {axis}"))
            })?;
            cell += index * stride;
        }
        Ok(cell)
    }

    /// The squared distance between two points of the space: per axis the difference of the coordinates, the shorter way round on a wrapped axis, squared and summed in axis order. Exact IEEE arithmetic with no square root, so it is the same on every platform.
    ///
    /// # Errors
    ///
    /// As [`Space::fold_point`], for either point.
    pub fn squared_distance(&self, a: &[f64], b: &[f64]) -> Result<f64> {
        let a = self.fold_point(a)?;
        let b = self.fold_point(b)?;
        Ok(self.folded_squared_distance(&a, &b))
    }

    /// [`ContinuousSpace::squared_distance`] of two points already folded into range.
    pub(crate) fn folded_squared_distance(&self, a: &[f64], b: &[f64]) -> f64 {
        let mut total = 0.0;
        for ((axis, &x), &y) in self.axes.iter().zip(a).zip(b) {
            let direct = (x - y).abs();
            let delta = if axis.wrap { js::min(direct, axis.extent - direct) } else { direct };
            // Squared and added in two roundings, never fused.
            let square = delta * delta;
            total += square;
        }
        total
    }

    /// Every bin that may hold a point within `radius` of `centre`, in ascending order: a superset of the bins the ball overlaps, wrapped along each wrapped axis, which an exact distance comparison then narrows to the points themselves.
    ///
    /// # Errors
    ///
    /// As [`Space::fold_point`] for the centre; [`Error::InvalidArgument`] when the radius is negative or not finite.
    pub fn bins_within(&self, centre: &[f64], radius: f64) -> Result<Vec<CellId>> {
        let centre = self.fold_point(centre)?;
        check_radius(radius)?;
        let mut per_axis = Vec::with_capacity(self.axes.len());
        for (axis, (spec, &value)) in self.axes.iter().zip(centre.iter()).enumerate() {
            per_axis.push(self.axis_bins(axis, *spec, value, radius)?);
        }
        let mut cells = Vec::new();
        let mut digits = vec![0_usize; per_axis.len()];
        'odometer: loop {
            let mut cell: CellId = 0;
            for ((bins, &digit), &stride) in per_axis.iter().zip(&digits).zip(&self.strides) {
                let index = bins.get(digit).copied().ok_or_else(|| {
                    Error::OutOfRange(format!("no bin at position {digit} of an axis"))
                })?;
                cell += index * stride;
            }
            cells.push(cell);
            for (bins, digit) in per_axis.iter().zip(digits.iter_mut()) {
                *digit += 1;
                if *digit < bins.len() {
                    continue 'odometer;
                }
                *digit = 0;
            }
            break;
        }
        cells.sort_unstable();
        Ok(cells)
    }

    /// The distinct bins along one axis that may hold a coordinate within `radius` of `centre`, in ascending order.
    fn axis_bins(
        &self,
        axis: usize,
        spec: ContinuousAxis,
        centre: f64,
        radius: f64,
    ) -> Result<Vec<CellId>> {
        let slack = js::max(spec.extent, radius) * ROUNDING_MARGIN;
        let reach = radius + self.bin + slack;
        let (low, high) = (centre - reach, centre + reach);
        let mut found = BTreeSet::new();
        if spec.wrap && high - low >= spec.extent {
            found.extend(0..=exact_bin(self.bin_of(axis, spec.extent)?)?);
        } else {
            let shifts: &[f64] = if spec.wrap { &[-spec.extent, 0.0, spec.extent] } else { &[0.0] };
            for shift in shifts {
                let (start, end) = (low + shift, high + shift);
                if end < 0.0 || start >= spec.extent {
                    continue;
                }
                let first = exact_bin(self.bin_of(axis, js::max(start, 0.0))?)?;
                let last = exact_bin(self.bin_of(axis, js::min(end, spec.extent))?)?;
                found.extend(first..=last);
            }
        }
        Ok(found.into_iter().collect())
    }
}

/// The bin index a double holds.
fn exact_bin(value: f64) -> Result<CellId> {
    js::exact_u64(value)
        .ok_or_else(|| Error::InvalidArgument(format!("{value} is not a bin index")))
}

fn missing_axis(axis: usize) -> Error {
    Error::OutOfRange(format!("the space has no axis {axis}"))
}

/// Checks that a radius is finite and not negative.
pub(crate) fn check_radius(radius: f64) -> Result<()> {
    if radius.is_finite() && radius >= 0.0 {
        Ok(())
    } else {
        Err(Error::InvalidArgument(format!(
            "a radius must be finite and not negative, received {radius}"
        )))
    }
}

impl Space for ContinuousSpace {
    fn cell_count(&self) -> u64 {
        self.lattice.cell_count()
    }

    fn dimensions(&self) -> usize {
        self.axes.len()
    }

    fn kind(&self) -> SpaceKind {
        SpaceKind::Continuous {
            axes: self
                .axes
                .iter()
                .map(|axis| ContinuousAxisSummary { extent: axis.extent, wrap: axis.wrap })
                .collect(),
            bin: self.bin,
        }
    }

    /// The midpoint of a bin, which for a last bin narrower than the rest lies midway between its start and the end of the axis.
    fn centre_of(&self, cell: CellId) -> Result<Vec<f64>> {
        let coordinates = self.lattice.coordinates_of(cell)?;
        Ok(self
            .axes
            .iter()
            .zip(coordinates)
            .map(|(axis, index)| {
                let start = js::u64_to_f64(index) * self.bin;
                let end = js::min(start + self.bin, axis.extent);
                start + (end - start) / 2.0
            })
            .collect())
    }

    fn cell_containing(&self, point: &[f64]) -> Result<Option<CellId>> {
        check_dimensions(point, self.axes.len())?;
        let mut folded = Vec::with_capacity(point.len());
        for (axis, &value) in self.axes.iter().zip(point) {
            let Some(coordinate) = axis.fold(value) else {
                return Ok(None);
            };
            folded.push(coordinate);
        }
        self.cell_of_folded(&folded).map(Some)
    }

    fn neighbours_into(&self, cell: CellId, out: &mut Vec<CellId>) -> Result<()> {
        self.lattice.neighbours_into(cell, out)
    }

    fn fold_point<'point>(&self, point: &'point [f64]) -> Result<Cow<'point, [f64]>> {
        check_dimensions(point, self.axes.len())?;
        let mut folded: Option<Vec<f64>> = None;
        for (index, (axis, &value)) in self.axes.iter().zip(point).enumerate() {
            let coordinate = axis.fold(value).ok_or_else(|| {
                Error::InvalidArgument(format!(
                    "coordinate {value} on axis {index} is not finite or lies outside [0, {})",
                    axis.extent
                ))
            })?;
            if let Some(out) = folded.as_mut() {
                out.push(coordinate);
            } else if coordinate.to_bits() != value.to_bits() {
                let mut out = Vec::with_capacity(point.len());
                out.extend(point.iter().take(index));
                out.push(coordinate);
                folded = Some(out);
            }
        }
        Ok(folded.map_or(Cow::Borrowed(point), Cow::Owned))
    }

    fn as_continuous(&self) -> Option<&ContinuousSpace> {
        Some(self)
    }

    fn stroke_pieces(&self, from: &[f64], to: &[f64]) -> Result<Vec<(Vec<f64>, Vec<f64>)>> {
        let (from, to) = (self.fold_point(from)?, self.fold_point(to)?);
        let seams: Vec<Option<Seam>> = self
            .axes
            .iter()
            .map(|axis| axis.wrap.then_some(Seam { lower: 0.0, period: axis.extent }))
            .collect();
        Ok(split_at_seams(&from, &to, &seams))
    }
}
