//! Orbital star-system spaces: stars, planets, macro megastructure sectors, and outer-shell docks with Keplerian motion and light-speed delays.

use crate::error::{Error, Result};
use crate::js;
use crate::math::{atan2, cos, hypot, sin};
use crate::topology::{
    CellId, Link, OrbitalSystemMeta, Space, SpaceKind, check_cell_limit, coordinates, no_cell,
};
use crate::topopolis::{CH_COMMS, CH_SPIN_TRANSFER, DOCK_COUNT, SECONDS_PER_AU, TopopolisSpace};
use std::collections::BTreeSet;

const DIMENSIONS: usize = 3;

/// Classification of a discrete node in an [`OrbitalSystemSpace`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "search", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "search", serde(rename_all = "camelCase"))]
pub enum OrbitalBodyKind {
    /// Central star (e.g., Eta Leporis).
    Star,
    /// Dead nuked rocky world (e.g., Quin / Planet Boojum).
    RockyDead,
    /// Mined/disassembled rocky world.
    RockyMined,
    /// Intact rocky planet.
    Rocky,
    /// Outer gas giant.
    GasGiant,
    /// Macro sector of the continuous topopolis braid.
    TopopolisSector,
    /// Outer-shell Space Dock / Spin Transfer complex.
    SpaceDock,
}

/// Specification of one orbital node in an [`OrbitalSystemSpace`].
#[derive(Debug, Clone, PartialEq)]
pub struct OrbitalBodySpec {
    /// Human-readable body name.
    pub name: String,
    /// Body classification.
    pub body_kind: OrbitalBodyKind,
    /// Semi-major orbital radius in AU (`0.0` for the central star).
    pub semi_major_au: f64,
    /// Starting orbital phase angle in radians at tick 0.
    pub initial_angle_rad: f64,
    /// Orbital angular velocity in radians per tick.
    pub angular_velocity_rad_per_tick: f64,
    /// Vertical offset in AU (for braided topopolis sectors).
    pub z_au: f64,
}

/// A stellar-scale space combining orbiting planets, a ring of macro topopolis sectors, and outer-shell space docks.
#[derive(Debug, Clone, PartialEq)]
pub struct OrbitalSystemSpace {
    star_name: String,
    bodies: Vec<OrbitalBodySpec>,
    sector_start: usize,
    sector_count: usize,
    dock_start: usize,
    dock_count: usize,
    body_count_u32: u32,
    sector_count_u32: u32,
    dock_count_u32: u32,
    seconds_per_tick: f64,
    cell_count: u64,
}

impl OrbitalSystemSpace {
    /// Builds an orbital system space from ordered bodies (`Star` + planets first, then `TopopolisSector`s in strand order, then `SpaceDock`s).
    ///
    /// # Errors
    ///
    /// [`Error::InvalidSpec`] when `bodies` is empty, has non-finite values, or exceeds `MAX_CELL_ID`.
    pub fn new(
        star_name: impl Into<String>,
        bodies: Vec<OrbitalBodySpec>,
        seconds_per_tick: f64,
    ) -> Result<Self> {
        if bodies.is_empty() {
            return Err(Error::InvalidSpec("orbital system needs at least one body".to_owned()));
        }
        if !seconds_per_tick.is_finite() || seconds_per_tick <= 0.0 {
            return Err(Error::InvalidSpec(
                "seconds_per_tick must be finite and positive".to_owned(),
            ));
        }
        for body in &bodies {
            if !body.semi_major_au.is_finite()
                || body.semi_major_au < 0.0
                || !body.initial_angle_rad.is_finite()
                || !body.angular_velocity_rad_per_tick.is_finite()
                || !body.z_au.is_finite()
            {
                return Err(Error::InvalidSpec(format!(
                    "orbital body {} has invalid coordinates",
                    body.name
                )));
            }
        }
        let cell_count = js::usize_to_cell(bodies.len())?;
        check_cell_limit(cell_count)?;
        let sector_start = first_body_index(&bodies, OrbitalBodyKind::TopopolisSector);
        let sector_count =
            bodies.iter().filter(|b| b.body_kind == OrbitalBodyKind::TopopolisSector).count();
        let dock_start = first_body_index(&bodies, OrbitalBodyKind::SpaceDock);
        let dock_count =
            bodies.iter().filter(|b| b.body_kind == OrbitalBodyKind::SpaceDock).count();
        let planet_and_star_count = bodies.len().saturating_sub(sector_count + dock_count);
        let body_count_u32 = u32::try_from(planet_and_star_count)
            .map_err(|_| Error::InvalidSpec("body count exceeds 32 bits".to_owned()))?;
        let sector_count_u32 = u32::try_from(sector_count)
            .map_err(|_| Error::InvalidSpec("sector count exceeds 32 bits".to_owned()))?;
        let dock_count_u32 = u32::try_from(dock_count)
            .map_err(|_| Error::InvalidSpec("dock count exceeds 32 bits".to_owned()))?;
        Ok(Self {
            star_name: star_name.into(),
            bodies,
            sector_start,
            sector_count,
            dock_start,
            dock_count,
            body_count_u32,
            sector_count_u32,
            dock_count_u32,
            seconds_per_tick,
            cell_count,
        })
    }

    /// Builds the star system of a topopolis ring: the given star and planets, then `sectors` bodies along the ring's centreline, each at the middle of its equal share of the segments, then a body at each of the ring's docks, every one of the ring's bodies turning about the star at `spin` radians a tick. A sector is named `Sector <i>` counting from 0 and a dock `Space Dock <i>` counting from 1.
    ///
    /// # Errors
    ///
    /// As [`Self::new`], and [`Error::InvalidSpec`] when `sectors` is 0 or `spin` is not finite.
    pub fn around_ring(
        star_name: impl Into<String>,
        planets: Vec<OrbitalBodySpec>,
        ring: &TopopolisSpace,
        sectors: usize,
        spin: f64,
        seconds_per_tick: f64,
    ) -> Result<Self> {
        if sectors == 0 || !spin.is_finite() {
            return Err(Error::InvalidSpec(
                "a ring has at least one sector and a finite spin".to_owned(),
            ));
        }
        let mut bodies = planets;
        let placed = |name: String, body_kind: OrbitalBodyKind, position: f64| {
            let [x, y, z] = ring.centerline_au(position)?;
            Ok::<_, Error>(OrbitalBodySpec {
                name,
                body_kind,
                semi_major_au: hypot(x, y),
                initial_angle_rad: atan2(y, x),
                angular_velocity_rad_per_tick: spin,
                z_au: z,
            })
        };
        let segments = js::u64_to_f64(ring.spec().segments);
        for sector in 0..sectors {
            let position = (js::usize_to_f64(sector) + 0.5) * segments / js::usize_to_f64(sectors);
            bodies.push(placed(
                format!("Sector {sector}"),
                OrbitalBodyKind::TopopolisSector,
                position,
            )?);
        }
        for dock in 0..DOCK_COUNT {
            let position = js::u64_to_f64(ring.dock_segment(dock)) + 0.5;
            bodies.push(placed(
                format!("Space Dock {}", dock + 1),
                OrbitalBodyKind::SpaceDock,
                position,
            )?);
        }
        Self::new(star_name, bodies, seconds_per_tick)
    }

    /// All bodies in cell order.
    #[must_use]
    pub fn bodies(&self) -> &[OrbitalBodySpec] {
        &self.bodies
    }

    /// Starting cell index of the macro topopolis sectors.
    #[must_use]
    pub const fn sector_start(&self) -> usize {
        self.sector_start
    }

    /// Number of macro topopolis sectors.
    #[must_use]
    pub const fn sector_count(&self) -> usize {
        self.sector_count
    }

    /// Starting cell index of the outer-shell space docks.
    #[must_use]
    pub const fn dock_start(&self) -> usize {
        self.dock_start
    }

    /// Number of outer-shell space docks.
    #[must_use]
    pub const fn dock_count(&self) -> usize {
        self.dock_count
    }

    /// Deterministic Keplerian 3D position in AU for `cell` at `tick`, computed via [`crate::math`].
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when `cell >= cell_count()`.
    pub fn position_at_tick(&self, cell: CellId, tick: u64) -> Result<[f64; 3]> {
        let index = js::cell_to_usize(cell).map_err(|_| no_cell(cell))?;
        let body = self.bodies.get(index).ok_or_else(|| no_cell(cell))?;
        if body.semi_major_au == 0.0 {
            return Ok([0.0, 0.0, body.z_au]);
        }
        let delta_angle = body.angular_velocity_rad_per_tick * js::u64_to_f64(tick);
        let angle = body.initial_angle_rad + delta_angle;
        let x = body.semi_major_au * cos(angle)?;
        let y = body.semi_major_au * sin(angle)?;
        Ok([x, y, body.z_au])
    }

    /// Physical light-speed delay in ticks between `cell_a` and `cell_b` at `tick`.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] for invalid cells.
    pub fn light_delay_ticks(&self, cell_a: CellId, cell_b: CellId, tick: u64) -> Result<u32> {
        if cell_a == cell_b {
            return Ok(0);
        }
        let [ax, ay, az] = self.position_at_tick(cell_a, tick)?;
        let [bx, by, bz] = self.position_at_tick(cell_b, tick)?;
        let dist_au = hypot(hypot(ax - bx, ay - by), az - bz);
        let delay = js::round((dist_au * SECONDS_PER_AU / self.seconds_per_tick) + 0.5);
        Ok(js::to_uint32(js::max(1.0, delay)))
    }
}

impl Space for OrbitalSystemSpace {
    fn cell_count(&self) -> u64 {
        self.cell_count
    }

    fn dimensions(&self) -> usize {
        DIMENSIONS
    }

    fn kind(&self) -> SpaceKind {
        SpaceKind::OrbitalSystem(OrbitalSystemMeta {
            star_name: self.star_name.clone(),
            body_count: self.body_count_u32,
            topopolis_sectors: self.sector_count_u32,
            dock_count: self.dock_count_u32,
        })
    }

    fn centre_of(&self, cell: CellId) -> Result<Vec<f64>> {
        self.position_at_tick(cell, 0).map(|pos| pos.to_vec())
    }

    fn cell_containing(&self, point: &[f64]) -> Result<Option<CellId>> {
        let [px, py, pz] = coordinates::<DIMENSIONS>(point)?;
        if !px.is_finite() || !py.is_finite() || !pz.is_finite() {
            return Ok(None);
        }
        let mut best: Option<CellId> = None;
        let mut best_dist_sq = f64::INFINITY;
        for index in 0..self.bodies.len() {
            let cell = js::usize_to_cell(index)?;
            let [bx, by, bz] = self.position_at_tick(cell, 0)?;
            let dx = px - bx;
            let dy = py - by;
            let dz = pz - bz;
            let dx2 = dx * dx;
            let dy2 = dy * dy;
            let dz2 = dz * dz;
            let d2 = dx2 + dy2 + dz2;
            if d2 < best_dist_sq {
                best_dist_sq = d2;
                best = Some(cell);
            }
        }
        Ok(best)
    }

    fn neighbours_into(&self, cell: CellId, out: &mut Vec<CellId>) -> Result<()> {
        if cell >= self.cell_count {
            return Err(no_cell(cell));
        }
        let index = js::cell_to_usize(cell)?;
        let Some(body) = self.bodies.get(index) else {
            return Err(no_cell(cell));
        };
        let mut found = BTreeSet::new();
        match body.body_kind {
            OrbitalBodyKind::TopopolisSector => {
                if self.sector_count > 1 {
                    let local = index - self.sector_start;
                    let prev =
                        self.sector_start + (local + self.sector_count - 1) % self.sector_count;
                    let next = self.sector_start + (local + 1) % self.sector_count;
                    found.insert(js::usize_to_cell(prev)?);
                    found.insert(js::usize_to_cell(next)?);
                }
            }
            OrbitalBodyKind::SpaceDock => {
                if self.sector_count > 0 && self.dock_count > 0 {
                    let dock_idx = index - self.dock_start;
                    let sector_idx =
                        self.sector_start + (dock_idx * self.sector_count) / self.dock_count;
                    found.insert(js::usize_to_cell(sector_idx)?);
                } else if index != 0 && index < self.sector_start {
                    found.insert(0);
                }
            }
            OrbitalBodyKind::Star
            | OrbitalBodyKind::RockyDead
            | OrbitalBodyKind::RockyMined
            | OrbitalBodyKind::Rocky
            | OrbitalBodyKind::GasGiant => {
                // Star <-> planets (and docks when no sectors exist).
                if index == 0 {
                    for other in 1..self.sector_start {
                        found.insert(js::usize_to_cell(other)?);
                    }
                } else if index < self.sector_start {
                    found.insert(0);
                }
            }
        }
        // Symmetric dock-to-sector edge when visiting a sector hosting a dock.
        if body.body_kind == OrbitalBodyKind::TopopolisSector
            && self.dock_count > 0
            && self.sector_count > 0
        {
            for d in 0..self.dock_count {
                let sector_idx = self.sector_start + (d * self.sector_count) / self.dock_count;
                if sector_idx == index {
                    found.insert(js::usize_to_cell(self.dock_start + d)?);
                }
            }
        }
        found.remove(&cell);
        out.extend(found);
        Ok(())
    }

    fn links_into(&self, cell: CellId, channel: Option<u16>, out: &mut Vec<Link>) -> Result<()> {
        if cell >= self.cell_count {
            return Err(no_cell(cell));
        }
        let index = js::cell_to_usize(cell)?;
        let want = |ch: u16| channel.is_none_or(|c| c == ch);
        if want(CH_SPIN_TRANSFER)
            && self.dock_count > 1
            && let Some(body) = self.bodies.get(index)
            && body.body_kind == OrbitalBodyKind::SpaceDock
        {
            let d = index - self.dock_start;
            let next_dock = js::usize_to_cell(self.dock_start + (d + 1) % self.dock_count)?;
            if next_dock != cell {
                let delay = self.light_delay_ticks(cell, next_dock, 0)?;
                out.push(Link::new(next_dock, CH_SPIN_TRANSFER, delay));
            }
        }
        if want(CH_COMMS) && index != 0 {
            let delay = self.light_delay_ticks(cell, 0, 0)?;
            out.push(Link::new(0, CH_COMMS, delay));
        }
        Ok(())
    }
}

fn first_body_index(bodies: &[OrbitalBodySpec], kind: OrbitalBodyKind) -> usize {
    for (idx, body) in bodies.iter().enumerate() {
        if body.body_kind == kind {
            return idx;
        }
    }
    bodies.len()
}
