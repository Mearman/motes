//! Topopolis megastructure space: an implicit, O(1)-RAM (p, q) torus-knot continuous rotating cylinder with multi-channel rivers, stays, monorail, docks, and light-speed comms.

use crate::error::{Error, Result};
use crate::js;
use crate::math::{cos, hypot, sin};
use crate::topology::{
    CellId, Link, Space, SpaceKind, TopopolisMeta, check_cell_limit, coordinates, fold_wrapped,
    no_cell,
};
use core::f64::consts::TAU;
use std::collections::BTreeSet;

/// Channel 0: local cylinder surface adjacency.
pub const CH_SURFACE: u16 = 0;
/// Channel 1: four counter-flowing braided river quadrants (Arcadia, Utopia, Paradise, Nirvana) and connectors.
pub const CH_RIVER: u16 = 1;
/// Channel 2: four axial stay elevators at segment boundary mountain rings.
pub const CH_STAY: u16 = 2;
/// Channel 3: hierarchical vacuum monorail express/local tubes (`12^k` skip graph).
pub const CH_MONORAIL: u16 = 3;
/// Channel 4: outer-shell Spin Transfer space docks (9 docks, 3 per strand).
pub const CH_SPIN_TRANSFER: u16 = 4;
/// Channel 5: light-speed communications to regional ANEC hubs and orbital nodes.
pub const CH_COMMS: u16 = 5;

/// Canonical number of outer-shell space docks (3 per strand across 3 strands).
pub const DOCK_COUNT: u32 = 9;
/// Light-seconds per astronomical unit (IAU 2012).
pub const SECONDS_PER_AU: f64 = 499.004_783_836_156_4;
/// Miles per astronomical unit.
pub const MILES_PER_AU: f64 = 92_955_807.273_025_53;
/// Default physical seconds simulated per tick for light-speed delay calculation (10 minutes per tick).
pub const DEFAULT_SECONDS_PER_TICK: f64 = 600.0;
/// Vacuum monorail effective speed in miles per tick (used for `CH_MONORAIL` delays).
const MONORAIL_MILES_PER_TICK: f64 = 2800.0;
const MONORAIL_RADIX: u64 = 12;
const COMMS_HUB_TARGET: u64 = 360;
const DIMENSIONS: usize = 3;

/// Integer coordinates of one cell inside a [`TopopolisSpace`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct TopopolisCoord {
    /// Segment index in `0..segments`.
    pub segment: u64,
    /// Axial patch index within the segment in `0..axial_cells`.
    pub axial: u32,
    /// Circumferential patch index around the cylinder in `0..circumferential_cells`.
    pub circ: u32,
    /// Radial shell index in `0..radial_shells` (`0` inner surface or infra, up to `radial_shells - 1`).
    pub shell: u32,
}

/// Specification of a torus-knot topopolis megastructure.
#[derive(Debug, Clone, PartialEq)]
pub struct TopopolisSpec {
    /// Number of loops around the star (`p`). Default `3`.
    pub strands: u32,
    /// Number of meridional twists around the braid torus (`q`), coprime to `strands`. Default `2`.
    pub twists: u32,
    /// Total number of cylindrical segments around the closed loop (`>= 3`). Canonical `1_800_000`.
    pub segments: u64,
    /// Length of one segment in miles. Canonical `560.0`.
    pub segment_length_miles: f64,
    /// Inner cylinder radius in miles. Canonical `56.0`.
    pub tube_radius_miles: f64,
    /// Major orbital radius around the star in AU. Default `1.0`.
    pub orbit_radius_au: f64,
    /// Minor braid radius around the orbital ring in AU. Default `0.08`.
    pub braid_radius_au: f64,
    /// Axial cells per segment (`>= 1`).
    pub axial_cells: u32,
    /// Circumferential cells around the cylinder (`1` for macro segment space, or a multiple of 4 for interior 4-river space).
    pub circumferential_cells: u32,
    /// Radial shells (`>= 1`).
    pub radial_shells: u32,
}

impl TopopolisSpec {
    /// Canonical macro Heaven's River specification (1,800,000 segments, 1 cell per segment).
    #[must_use]
    pub const fn canonical_macro() -> Self {
        Self {
            strands: 3,
            twists: 2,
            segments: 1_800_000,
            segment_length_miles: 560.0,
            tube_radius_miles: 56.0,
            orbit_radius_au: 1.0,
            braid_radius_au: 0.08,
            axial_cells: 1,
            circumferential_cells: 1,
            radial_shells: 1,
        }
    }

    /// Canonical interior Heaven's River specification (1,800,000 segments, `res x res` patches per segment).
    #[must_use]
    pub const fn canonical_interior(axial_cells: u32, circumferential_cells: u32) -> Self {
        Self { axial_cells, circumferential_cells, ..Self::canonical_macro() }
    }
}

const fn gcd(mut a: u32, mut b: u32) -> u32 {
    while b != 0 {
        let r = a % b;
        a = b;
        b = r;
    }
    a
}

/// An implicit, O(1)-RAM torus-knot topopolis [`Space`].
///
/// Cells are packed contiguously per segment:
/// `cell = (((segment * axial_cells + axial) * circumferential_cells) + circ) * radial_shells + shell`,
/// strictly within `2^53 - 1` so full-scale 1,800,000-segment worlds run deterministically with zero per-cell topology allocation.
#[derive(Debug, Clone, PartialEq)]
pub struct TopopolisSpace {
    spec: TopopolisSpec,
    segment_stride: u64,
    cell_count: u64,
    total_axial: u64,
    seconds_per_tick: f64,
}

impl TopopolisSpace {
    /// Builds and validates an implicit [`TopopolisSpace`].
    ///
    /// # Errors
    ///
    /// [`Error::InvalidSpec`] when knot parameters are not coprime, dimensions are invalid, geometry values are non-positive/non-finite, or total cells exceed `2^53 - 1`.
    pub fn new(spec: TopopolisSpec) -> Result<Self> {
        if spec.strands < 1 || spec.twists < 1 {
            return Err(Error::InvalidSpec("strands and twists must be positive".to_owned()));
        }
        if gcd(spec.strands, spec.twists) != 1 {
            return Err(Error::InvalidSpec(format!(
                "strands ({}) and twists ({}) must be coprime for one continuous cylinder",
                spec.strands, spec.twists
            )));
        }
        if spec.segments < 3 {
            return Err(Error::InvalidSpec("topopolis needs at least 3 segments".to_owned()));
        }
        if spec.axial_cells < 1 || spec.circumferential_cells < 1 || spec.radial_shells < 1 {
            return Err(Error::InvalidSpec(
                "axial_cells, circumferential_cells and radial_shells must be at least 1"
                    .to_owned(),
            ));
        }
        if spec.circumferential_cells != 1 && !spec.circumferential_cells.is_multiple_of(4) {
            return Err(Error::InvalidSpec(
                "circumferential_cells must be 1 or a multiple of 4 (for the four rivers)"
                    .to_owned(),
            ));
        }
        for (name, value) in [
            ("segment_length_miles", spec.segment_length_miles),
            ("tube_radius_miles", spec.tube_radius_miles),
            ("orbit_radius_au", spec.orbit_radius_au),
            ("braid_radius_au", spec.braid_radius_au),
        ] {
            if !value.is_finite() || value <= 0.0 {
                return Err(Error::InvalidSpec(format!("{name} must be finite and positive")));
            }
        }
        if spec.braid_radius_au >= spec.orbit_radius_au {
            return Err(Error::InvalidSpec(
                "braid_radius_au must be smaller than orbit_radius_au".to_owned(),
            ));
        }
        let axial = u64::from(spec.axial_cells);
        let circ = u64::from(spec.circumferential_cells);
        let shells = u64::from(spec.radial_shells);
        let segment_stride = axial
            .checked_mul(circ)
            .and_then(|v| v.checked_mul(shells))
            .ok_or_else(|| Error::InvalidSpec("segment stride overflows u64".to_owned()))?;
        let cell_count = spec
            .segments
            .checked_mul(segment_stride)
            .ok_or_else(|| Error::InvalidSpec("topopolis cell count overflows u64".to_owned()))?;
        check_cell_limit(cell_count)?;
        let total_axial = spec
            .segments
            .checked_mul(axial)
            .ok_or_else(|| Error::InvalidSpec("total axial cells overflow u64".to_owned()))?;
        Ok(Self {
            spec,
            segment_stride,
            cell_count,
            total_axial,
            seconds_per_tick: DEFAULT_SECONDS_PER_TICK,
        })
    }

    /// Sets the seconds-per-tick scale used to compute light-speed and monorail delays.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidSpec`] when `seconds <= 0` or not finite.
    pub fn with_seconds_per_tick(mut self, seconds: f64) -> Result<Self> {
        if !seconds.is_finite() || seconds <= 0.0 {
            return Err(Error::InvalidSpec(
                "seconds_per_tick must be finite and positive".to_owned(),
            ));
        }
        self.seconds_per_tick = seconds;
        Ok(self)
    }

    /// The specification this space was built from.
    #[must_use]
    pub const fn spec(&self) -> &TopopolisSpec {
        &self.spec
    }

    /// Number of cells inside a single segment.
    #[must_use]
    pub const fn segment_stride(&self) -> u64 {
        self.segment_stride
    }

    /// Total length of the topopolis cylinder in miles.
    #[must_use]
    pub fn total_length_miles(&self) -> f64 {
        js::u64_to_f64(self.spec.segments) * self.spec.segment_length_miles
    }

    /// Total interior surface area in square miles (`2 * pi * r * L`).
    #[must_use]
    pub fn total_surface_sq_miles(&self) -> f64 {
        TAU * self.spec.tube_radius_miles * self.total_length_miles()
    }

    /// Packs `(segment, axial, circ, shell)` into a [`CellId`].
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when any coordinate exceeds its bound.
    pub fn cell_id(&self, coord: TopopolisCoord) -> Result<CellId> {
        if coord.segment >= self.spec.segments
            || coord.axial >= self.spec.axial_cells
            || coord.circ >= self.spec.circumferential_cells
            || coord.shell >= self.spec.radial_shells
        {
            return Err(Error::OutOfRange(format!("topopolis coordinate {coord:?} out of bounds")));
        }
        let circ = u64::from(self.spec.circumferential_cells);
        let shells = u64::from(self.spec.radial_shells);
        let within_seg = ((u64::from(coord.axial) * circ) + u64::from(coord.circ)) * shells
            + u64::from(coord.shell);
        Ok(coord.segment * self.segment_stride + within_seg)
    }

    /// Unpacks a [`CellId`] into [`TopopolisCoord`].
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when `cell >= cell_count()`.
    pub fn decode(&self, cell: CellId) -> Result<TopopolisCoord> {
        if cell >= self.cell_count {
            return Err(no_cell(cell));
        }
        Ok(self.decode_unchecked(cell))
    }

    fn decode_unchecked(&self, cell: CellId) -> TopopolisCoord {
        let segment = cell / self.segment_stride;
        let rem = cell % self.segment_stride;
        let shells = u64::from(self.spec.radial_shells);
        let circ_count = u64::from(self.spec.circumferential_cells);
        let shell = js::low_word(rem % shells);
        let rem = rem / shells;
        let circ = js::low_word(rem % circ_count);
        let axial = js::low_word(rem / circ_count);
        TopopolisCoord { segment, axial, circ, shell }
    }

    /// The segment of the cell containing `point`, `None` outside the cylinder's shells.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidArgument`] when the point does not have three coordinates.
    pub fn segment_containing(&self, point: &[f64]) -> Result<Option<u64>> {
        Ok(self.cell_containing(point)?.map(|cell| cell / self.segment_stride))
    }

    /// River quadrant index `0..=3` (`0 = Arcadia (+s)`, `1 = Utopia (-s)`, `2 = Paradise (+s)`, `3 = Nirvana (-s)`).
    #[must_use]
    pub const fn river_quadrant(&self, circ: u32) -> u8 {
        if self.spec.circumferential_cells <= 1 {
            return 0;
        }
        let q = (circ * 4) / self.spec.circumferential_cells;
        match q {
            0 => 0,
            1 => 1,
            2 => 2,
            _ => 3,
        }
    }

    /// Flow direction along the cylinder axis for a river quadrant: `+1` for Arcadia/Paradise, `-1` for Utopia/Nirvana.
    #[must_use]
    pub const fn river_direction(quadrant: u8) -> i8 {
        if quadrant.is_multiple_of(2) { 1 } else { -1 }
    }

    /// Segment index of outer-shell space dock `dock_index` in `0..9`.
    #[must_use]
    pub fn dock_segment(&self, dock_index: u32) -> u64 {
        let idx = u64::from(dock_index % DOCK_COUNT);
        (idx * self.spec.segments) / u64::from(DOCK_COUNT)
    }

    /// Shortest wrapped distance along the cylinder centerline between two segments, in miles.
    #[must_use]
    pub fn along_tube_miles(&self, seg_a: u64, seg_b: u64) -> f64 {
        let n = self.spec.segments;
        let forward = seg_a.abs_diff(seg_b) % n;
        let shortest = forward.min(n - forward);
        js::u64_to_f64(shortest) * self.spec.segment_length_miles
    }

    /// Bit-exact 3D centerline point on the `(p, q)` torus knot in astronomical units (`[x, y, z]`).
    ///
    /// Uses only [`crate::math::sin`] and [`crate::math::cos`] so every platform computes identical bits.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidArgument`] when trigonometric reduction refuses a non-finite or extreme angle.
    pub fn centerline_au(&self, segment_pos: f64) -> Result<[f64; 3]> {
        let phi = TAU * segment_pos / js::u64_to_f64(self.spec.segments);
        let p_phi = f64::from(self.spec.strands) * phi;
        let q_phi = f64::from(self.spec.twists) * phi;
        let r_offset = self.spec.braid_radius_au * cos(q_phi)?;
        let r = self.spec.orbit_radius_au + r_offset;
        let x = r * cos(p_phi)?;
        let y = r * sin(p_phi)?;
        let z = self.spec.braid_radius_au * sin(q_phi)?;
        Ok([x, y, z])
    }

    /// Bit-exact Frenet-like parallel frame `(tangent, normal_1, normal_2)` along the torus knot.
    ///
    /// # Errors
    ///
    /// As [`Self::centerline_au`].
    pub fn frame_at(&self, segment_pos: f64) -> Result<([f64; 3], [f64; 3], [f64; 3])> {
        let phi = TAU * segment_pos / js::u64_to_f64(self.spec.segments);
        let p = f64::from(self.spec.strands);
        let q = f64::from(self.spec.twists);
        let p_phi = p * phi;
        let q_phi = q * phi;
        let cos_p = cos(p_phi)?;
        let sin_p = sin(p_phi)?;
        let cos_q = cos(q_phi)?;
        let sin_q = sin(q_phi)?;
        let r_braid = self.spec.braid_radius_au * cos_q;
        let r = self.spec.orbit_radius_au + r_braid;
        let dr = -self.spec.braid_radius_au * q * sin_q;
        let tx = linear_combo(dr, cos_p, -r * p, sin_p);
        let ty = linear_combo(dr, sin_p, r * p, cos_p);
        let tz = self.spec.braid_radius_au * q * cos_q;
        let t_len = hypot(hypot(tx, ty), tz);
        let [ux, uy, uz] = [tx / t_len, ty / t_len, tz / t_len];
        let tangent = [ux, uy, uz];
        // Radial-outward reference vector avoids gimbal singularities along the equatorial torus.
        let dot_x = cos_p * ux;
        let dot_y = sin_p * uy;
        let dot_rt = dot_x + dot_y;
        let proj_x = dot_rt * ux;
        let proj_y = dot_rt * uy;
        let n1x = cos_p - proj_x;
        let n1y = sin_p - proj_y;
        let n1z = -dot_rt * uz;
        let n1_len = hypot(hypot(n1x, n1y), n1z);
        let [nx, ny, nz] = if n1_len > 1e-12 {
            [n1x / n1_len, n1y / n1_len, n1z / n1_len]
        } else {
            [0.0, 0.0, 1.0]
        };
        let normal_1 = [nx, ny, nz];
        let (x0a, x0b) = (uy * nz, uz * ny);
        let (x1a, x1b) = (uz * nx, ux * nz);
        let (x2a, x2b) = (ux * ny, uy * nx);
        let normal_2 = [x0a - x0b, x1a - x1b, x2a - x2b];
        Ok((tangent, normal_1, normal_2))
    }

    /// 3D point in AU on the cylinder at `(segment_pos, theta_rad, radial_offset_miles)` with visual tube-radius exaggeration.
    ///
    /// # Errors
    ///
    /// As [`Self::centerline_au`].
    pub fn point_3d_au(
        &self,
        segment_pos: f64,
        theta_rad: f64,
        radial_offset_miles: f64,
        radius_exaggeration: f64,
    ) -> Result<[f64; 3]> {
        let [cx, cy, cz] = self.centerline_au(segment_pos)?;
        let (_, [n1x, n1y, n1z], [n2x, n2y, n2z]) = self.frame_at(segment_pos)?;
        let r_au = ((self.spec.tube_radius_miles + radial_offset_miles) / MILES_PER_AU)
            * radius_exaggeration;
        let c = cos(theta_rad)?;
        let s = sin(theta_rad)?;
        let ox = r_au * linear_combo(c, n1x, s, n2x);
        let oy = r_au * linear_combo(c, n1y, s, n2y);
        let oz = r_au * linear_combo(c, n1z, s, n2z);
        Ok([cx + ox, cy + oy, cz + oz])
    }

    /// Physical light-speed communication delay in ticks between two segments across 3D stellar space.
    ///
    /// # Errors
    ///
    /// As [`Self::centerline_au`].
    pub fn light_delay_ticks(&self, seg_a: u64, seg_b: u64) -> Result<u32> {
        if seg_a == seg_b {
            return Ok(0);
        }
        let [ax, ay, az] = self.centerline_au(js::u64_to_f64(seg_a) + 0.5)?;
        let [bx, by, bz] = self.centerline_au(js::u64_to_f64(seg_b) + 0.5)?;
        let dist_au = hypot(hypot(ax - bx, ay - by), az - bz);
        let delay_ticks = js::round((dist_au * SECONDS_PER_AU / self.seconds_per_tick) + 0.5);
        let ticks = js::to_uint32(js::max(1.0, delay_ticks));
        Ok(ticks)
    }

    fn s_global_of(&self, coord: TopopolisCoord) -> u64 {
        coord.segment * u64::from(self.spec.axial_cells) + u64::from(coord.axial)
    }

    fn cell_from_s_global(&self, s_global: u64, circ: u32, shell: u32) -> Result<CellId> {
        let axial_count = u64::from(self.spec.axial_cells);
        let segment = (s_global / axial_count) % self.spec.segments;
        let axial = u32::try_from(s_global % axial_count)
            .map_err(|_| Error::OutOfRange("axial coordinate overflow".to_owned()))?;
        self.cell_id(TopopolisCoord { segment, axial, circ, shell })
    }
}

impl Space for TopopolisSpace {
    fn cell_count(&self) -> u64 {
        self.cell_count
    }

    fn dimensions(&self) -> usize {
        DIMENSIONS
    }

    fn kind(&self) -> SpaceKind {
        SpaceKind::Topopolis(TopopolisMeta {
            strands: self.spec.strands,
            twists: self.spec.twists,
            segments: self.spec.segments,
            segment_length_miles: self.spec.segment_length_miles,
            tube_radius_miles: self.spec.tube_radius_miles,
            orbit_radius_au: self.spec.orbit_radius_au,
            braid_radius_au: self.spec.braid_radius_au,
            axial_cells: self.spec.axial_cells,
            circumferential_cells: self.spec.circumferential_cells,
            radial_shells: self.spec.radial_shells,
        })
    }

    fn axis_sizes(&self) -> Vec<u64> {
        vec![
            self.total_axial,
            u64::from(self.spec.circumferential_cells),
            u64::from(self.spec.radial_shells),
        ]
    }

    fn centre_of(&self, cell: CellId) -> Result<Vec<f64>> {
        let coord = self.decode(cell)?;
        let s_global = self.s_global_of(coord);
        Ok(vec![js::u64_to_f64(s_global), f64::from(coord.circ), f64::from(coord.shell)])
    }

    fn cell_containing(&self, point: &[f64]) -> Result<Option<CellId>> {
        let [raw_s, raw_c, raw_sh] = coordinates::<DIMENSIONS>(point)?;
        let s = js::round(raw_s);
        let c = js::round(raw_c);
        let sh = js::round(raw_sh);
        if !s.is_finite() || !c.is_finite() || !sh.is_finite() {
            return Ok(None);
        }
        let shells_f = f64::from(self.spec.radial_shells);
        if sh < 0.0 || sh >= shells_f {
            return Ok(None);
        }
        let s_wrapped = fold_wrapped(s, js::u64_to_f64(self.total_axial));
        let c_wrapped = fold_wrapped(c, f64::from(self.spec.circumferential_cells));
        let Some(s_int) = js::exact_u64(s_wrapped) else {
            return Ok(None);
        };
        let Some(c_u64) = js::exact_u64(c_wrapped) else {
            return Ok(None);
        };
        let Some(sh_u64) = js::exact_u64(sh) else {
            return Ok(None);
        };
        let (Ok(circ), Ok(shell)) = (u32::try_from(c_u64), u32::try_from(sh_u64)) else {
            return Ok(None);
        };
        self.cell_from_s_global(s_int, circ, shell).map(Some)
    }

    fn neighbours_into(&self, cell: CellId, out: &mut Vec<CellId>) -> Result<()> {
        let coord = self.decode(cell)?;
        let s_global = self.s_global_of(coord);
        let mut found = BTreeSet::new();
        let prev_s = (s_global + self.total_axial - 1) % self.total_axial;
        let next_s = (s_global + 1) % self.total_axial;
        found.insert(self.cell_from_s_global(prev_s, coord.circ, coord.shell)?);
        found.insert(self.cell_from_s_global(next_s, coord.circ, coord.shell)?);
        if self.spec.circumferential_cells > 1 {
            let circ_n = self.spec.circumferential_cells;
            let prev_c = (coord.circ + circ_n - 1) % circ_n;
            let next_c = (coord.circ + 1) % circ_n;
            found.insert(self.cell_id(TopopolisCoord { circ: prev_c, ..coord })?);
            found.insert(self.cell_id(TopopolisCoord { circ: next_c, ..coord })?);
        }
        if self.spec.radial_shells > 1 {
            if coord.shell > 0 {
                found.insert(self.cell_id(TopopolisCoord { shell: coord.shell - 1, ..coord })?);
            }
            if coord.shell + 1 < self.spec.radial_shells {
                found.insert(self.cell_id(TopopolisCoord { shell: coord.shell + 1, ..coord })?);
            }
        }
        found.remove(&cell);
        out.extend(found);
        Ok(())
    }

    fn links_into(&self, cell: CellId, channel: Option<u16>, out: &mut Vec<Link>) -> Result<()> {
        let coord = self.decode(cell)?;
        let s_global = self.s_global_of(coord);
        let want = |ch: u16| channel.is_none_or(|c| c == ch);

        if want(CH_SURFACE) {
            let mut local = Vec::new();
            self.neighbours_into(cell, &mut local)?;
            for target in local {
                out.push(Link::new(target, CH_SURFACE, 0));
            }
        }

        if want(CH_RIVER) {
            let dir = Self::river_direction(self.river_quadrant(coord.circ));
            let next_s = if dir > 0 {
                (s_global + 1) % self.total_axial
            } else {
                (s_global + self.total_axial - 1) % self.total_axial
            };
            let target = self.cell_from_s_global(next_s, coord.circ, coord.shell)?;
            if target != cell {
                out.push(Link::new(target, CH_RIVER, 1));
            }
        }

        if want(CH_STAY) && coord.axial == 0 && self.spec.circumferential_cells >= 4 {
            let quarter = self.spec.circumferential_cells / 4;
            if coord.circ.is_multiple_of(quarter) {
                if self.spec.radial_shells > 1 {
                    let target_shell = if coord.shell + 1 < self.spec.radial_shells {
                        coord.shell + 1
                    } else {
                        coord.shell - 1
                    };
                    let target = self.cell_id(TopopolisCoord { shell: target_shell, ..coord })?;
                    out.push(Link::new(target, CH_STAY, 1));
                } else {
                    let opposite = (coord.circ + self.spec.circumferential_cells / 2)
                        % self.spec.circumferential_cells;
                    let target = self.cell_id(TopopolisCoord { circ: opposite, ..coord })?;
                    if target != cell {
                        out.push(Link::new(target, CH_STAY, 1));
                    }
                }
            }
        }

        if want(CH_MONORAIL) && coord.axial == 0 && coord.circ == 0 && coord.shell == 0 {
            self.push_monorail_links(coord.segment, out)?;
        }

        if want(CH_SPIN_TRANSFER) && coord.axial == 0 && coord.circ == 0 && coord.shell == 0 {
            for dock in 0..DOCK_COUNT {
                if coord.segment == self.dock_segment(dock) {
                    let next_dock = self.dock_segment((dock + 1) % DOCK_COUNT);
                    if next_dock != coord.segment {
                        let delay = self.light_delay_ticks(coord.segment, next_dock)?;
                        let target = self.cell_id(TopopolisCoord {
                            segment: next_dock,
                            axial: 0,
                            circ: 0,
                            shell: 0,
                        })?;
                        out.push(Link::new(target, CH_SPIN_TRANSFER, delay));
                    }
                    break;
                }
            }
        }

        if want(CH_COMMS) && coord.axial == 0 && coord.circ == 0 && coord.shell == 0 {
            let hub_stride = (self.spec.segments / COMMS_HUB_TARGET).max(1);
            let local_hub = (coord.segment / hub_stride) * hub_stride;
            let next_hub = (local_hub + hub_stride) % self.spec.segments;
            for hub_seg in [local_hub, next_hub] {
                if hub_seg != coord.segment {
                    let delay = self.light_delay_ticks(coord.segment, hub_seg)?;
                    let target = self.cell_id(TopopolisCoord {
                        segment: hub_seg,
                        axial: 0,
                        circ: 0,
                        shell: 0,
                    })?;
                    out.push(Link::new(target, CH_COMMS, delay));
                }
            }
        }

        Ok(())
    }
}

impl TopopolisSpace {
    fn push_monorail_links(&self, segment: u64, out: &mut Vec<Link>) -> Result<()> {
        let n = self.spec.segments;
        let mut step: u64 = 1;
        let mut seen = BTreeSet::new();
        while step <= n / 2 {
            for target_seg in [(segment + step) % n, (segment + n - step % n) % n] {
                if target_seg != segment && seen.insert(target_seg) {
                    let miles = self.along_tube_miles(segment, target_seg);
                    let delay = js::to_uint32(js::max(
                        1.0,
                        js::round((miles / MONORAIL_MILES_PER_TICK) + 0.5),
                    ));
                    let target = self.cell_id(TopopolisCoord {
                        segment: target_seg,
                        axial: 0,
                        circ: 0,
                        shell: 0,
                    })?;
                    out.push(Link::new(target, CH_MONORAIL, delay));
                }
            }
            let Some(next_step) = step.checked_mul(MONORAIL_RADIX) else {
                break;
            };
            step = next_step;
        }
        Ok(())
    }
}

fn linear_combo(a: f64, x: f64, b: f64, y: f64) -> f64 {
    let left = a * x;
    let right = b * y;
    left + right
}
