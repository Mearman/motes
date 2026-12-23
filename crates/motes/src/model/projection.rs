//! The orbital picture of a topopolis ring and the star system it lies in: one projection for a registered model, whose projector reads its tiers in Rust, and for a model written in TypeScript or Python, whose binding reads them itself.

use crate::error::{Error, Result};
use crate::js;
use crate::model::{OrbitalBodySnapshot, OrbitalFrame, OrbitalSignalSnapshot};
use crate::orbital::{OrbitalBodyKind, OrbitalSystemSpace};
use crate::topology::CellId;
use crate::topopolis::{DOCK_COUNT, TopopolisSpace};
use crate::world::Signal;
use serde::Deserialize;
use std::collections::BTreeSet;

/// Number of points sampled along the ring's centreline.
const CENTERLINE_SAMPLES: usize = 180;
/// Most signals drawn, the earliest delivered first.
const MAX_PROJECTED_SIGNALS: usize = 64;
/// The faintest a drawn signal gets.
const MIN_INTENSITY: f64 = 0.1;

const STAR_RADIUS: f64 = 0.14;
const GAS_GIANT_RADIUS: f64 = 0.085;
const ROCKY_RADIUS: f64 = 0.045;
const DOCK_RADIUS: f64 = 0.03;
const SECTOR_RADIUS: f64 = 0.016;
/// The sector holding the focus segment is drawn larger than the others.
const FOCUS_SECTOR_RADIUS: f64 = 0.032;

/// What a model says of one body beyond where it is; each absent when the model keeps no such field.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct BodyReadings {
    /// Temperature in kelvin.
    pub temp_k: Option<f64>,
    /// Alert intensity in `[0, 1]`.
    pub alert: Option<f64>,
    /// Population.
    pub population: Option<f64>,
}

/// A signal in transit between two bodies of the star system.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BodySignal {
    /// The cell it left.
    pub source: CellId,
    /// The cell it is bound for.
    pub target: CellId,
    /// The channel it travels on.
    pub channel: u16,
    /// How strong it is, its payload's first number.
    pub intensity: f64,
}

impl From<&Signal> for BodySignal {
    fn from(signal: &Signal) -> Self {
        let [intensity, ..] = signal.payload;
        Self { source: signal.source, target: signal.target, channel: signal.channel, intensity }
    }
}

/// What an orbital frame is drawn from: the ring, the star system its bodies are in, and what is going on in them.
#[derive(Debug, Clone, Copy)]
pub struct OrbitalView<'a> {
    /// The tick the bodies are placed at.
    pub tick: u64,
    /// The topopolis ring.
    pub ring: &'a TopopolisSpace,
    /// The star system whose cells are the bodies; without one the frame has no bodies and no signals.
    pub system: Option<&'a OrbitalSystemSpace>,
    /// The segment simulated in detail, when the model simulates a part of the ring so.
    pub focus_segment: Option<u64>,
    /// The parameter that chooses the focus segment, when one does.
    pub focus_parameter: Option<&'a str>,
    /// The ring's cells woken for the next tick.
    pub woken: &'a [CellId],
    /// The star system's pending signals, in delivery order.
    pub signals: &'a [BodySignal],
}

impl OrbitalView<'_> {
    /// Draws the frame, reading each body with `read`. Its `agents` are empty: whoever holds the star system's motes adds them.
    ///
    /// # Errors
    ///
    /// Whatever `read` returns, [`Error::OutOfRange`] for a signal between cells the star system lacks, and what the ring's geometry returns.
    pub fn frame(&self, read: impl Fn(CellId) -> Result<BodyReadings>) -> Result<OrbitalFrame> {
        let segments = self.ring.spec().segments;
        let mut knot_centerline = Vec::with_capacity(CENTERLINE_SAMPLES);
        for sample in 0..CENTERLINE_SAMPLES {
            let position = (js::usize_to_f64(sample) * js::u64_to_f64(segments))
                / js::usize_to_f64(CENTERLINE_SAMPLES);
            knot_centerline.push(self.ring.centerline_au(position)?);
        }
        let woken: BTreeSet<u64> = self
            .woken
            .iter()
            .map(|cell| cell / self.ring.segment_stride())
            .filter(|segment| self.focus_segment != Some(*segment))
            .collect();
        Ok(OrbitalFrame {
            tick: self.tick,
            bodies: self.bodies(read)?,
            knot_centerline,
            focus_segment: self.focus_segment,
            focus_parameter: self.focus_parameter.map(str::to_owned),
            active_segments: self.focus_segment.into_iter().chain(woken).collect(),
            dock_segments: (0..DOCK_COUNT).map(|dock| self.ring.dock_segment(dock)).collect(),
            light_signals: self.light_signals()?,
            agents: Vec::new(),
        })
    }

    fn bodies(
        &self,
        read: impl Fn(CellId) -> Result<BodyReadings>,
    ) -> Result<Vec<OrbitalBodySnapshot>> {
        let Some(system) = self.system else {
            return Ok(Vec::new());
        };
        let focus = self.focus_sector(system)?;
        let mut bodies = Vec::with_capacity(system.bodies().len());
        for (index, body) in system.bodies().iter().enumerate() {
            let cell = js::usize_to_cell(index)?;
            let BodyReadings { temp_k, alert, population } = read(cell)?;
            let radius_vis = match body.body_kind {
                OrbitalBodyKind::Star => STAR_RADIUS,
                OrbitalBodyKind::GasGiant => GAS_GIANT_RADIUS,
                OrbitalBodyKind::Rocky
                | OrbitalBodyKind::RockyDead
                | OrbitalBodyKind::RockyMined => ROCKY_RADIUS,
                OrbitalBodyKind::TopopolisSector if focus == Some(cell) => FOCUS_SECTOR_RADIUS,
                OrbitalBodyKind::TopopolisSector => SECTOR_RADIUS,
                OrbitalBodyKind::SpaceDock => DOCK_RADIUS,
            };
            bodies.push(OrbitalBodySnapshot {
                id: cell,
                name: body.name.clone(),
                kind: body.body_kind,
                pos_au: system.position_at_tick(cell, self.tick)?,
                radius_vis,
                temp_k,
                alert,
                population,
            });
        }
        Ok(bodies)
    }

    /// The sector the focus segment is in: each sector stands for an equal share of the ring's segments.
    fn focus_sector(&self, system: &OrbitalSystemSpace) -> Result<Option<CellId>> {
        let sectors = js::usize_to_cell(system.sector_count())?;
        let Some(segment) = self.focus_segment.filter(|_| sectors > 0) else {
            return Ok(None);
        };
        let share = segment
            .checked_mul(sectors)
            .ok_or_else(|| Error::OutOfRange(format!("segment {segment} is out of range")))?
            / self.ring.spec().segments;
        Ok(Some(js::usize_to_cell(system.sector_start())? + share.min(sectors - 1)))
    }

    fn light_signals(&self) -> Result<Vec<OrbitalSignalSnapshot>> {
        let Some(system) = self.system else {
            return Ok(Vec::new());
        };
        self.signals
            .iter()
            .take(MAX_PROJECTED_SIGNALS)
            .map(|signal| {
                Ok(OrbitalSignalSnapshot {
                    from_au: system.position_at_tick(signal.source, self.tick)?,
                    to_au: system.position_at_tick(signal.target, self.tick)?,
                    intensity: js::max(MIN_INTENSITY, signal.intensity),
                    channel: signal.channel,
                })
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::orbital::OrbitalBodySpec;
    use crate::topopolis::TopopolisSpec;

    type TestResult = core::result::Result<(), Box<dyn core::error::Error>>;

    const SEGMENTS: u64 = 40;
    const SECTORS: usize = 8;

    fn ring(axial_cells: u32) -> Result<TopopolisSpace> {
        TopopolisSpace::new(TopopolisSpec {
            segments: SEGMENTS,
            axial_cells,
            ..TopopolisSpec::canonical_macro()
        })
    }

    fn system(ring: &TopopolisSpace) -> Result<OrbitalSystemSpace> {
        let star = OrbitalBodySpec {
            name: "Star".to_owned(),
            body_kind: OrbitalBodyKind::Star,
            semi_major_au: 0.0,
            initial_angle_rad: 0.0,
            angular_velocity_rad_per_tick: 0.0,
            z_au: 0.0,
        };
        OrbitalSystemSpace::around_ring("Star", vec![star], ring, SECTORS, 0.01, 600.0)
    }

    const fn view(ring: &TopopolisSpace) -> OrbitalView<'_> {
        OrbitalView {
            tick: 3,
            ring,
            system: None,
            focus_segment: None,
            focus_parameter: None,
            woken: &[],
            signals: &[],
        }
    }

    #[test]
    fn a_ring_alone_has_its_centreline_and_docks_and_no_bodies() -> TestResult {
        let ring = ring(4)?;
        let signals = [BodySignal { source: 0, target: 1, channel: 5, intensity: 1.0 }];
        // Three cells of segment 2 and one of segment 0: a segment is named once however many of its cells are awake.
        let frame = OrbitalView { woken: &[1, 8, 9, 11], signals: &signals, ..view(&ring) }
            .frame(|_| Ok(BodyReadings::default()))?;
        assert_eq!(frame.active_segments, [0, 2]);
        assert_eq!(frame.focus_segment, None);
        assert!(frame.bodies.is_empty() && frame.light_signals.is_empty());
        assert_eq!(frame.knot_centerline.first(), Some(&ring.centerline_au(0.0)?));
        assert_eq!(frame.dock_segments.get(1), Some(&ring.dock_segment(1)));
        Ok(())
    }

    #[test]
    fn the_sector_of_the_focus_segment_is_the_large_one() -> TestResult {
        let ring = ring(1)?;
        let system = system(&ring)?;
        for (segment, sector) in [(0, 0), (4, 0), (5, 1), (SEGMENTS - 1, SECTORS - 1)] {
            let frame = OrbitalView {
                system: Some(&system),
                focus_segment: Some(segment),
                focus_parameter: Some("focus"),
                woken: &[1, segment],
                ..view(&ring)
            }
            .frame(|_| Ok(BodyReadings::default()))?;
            let large: Vec<&str> = frame
                .bodies
                .iter()
                .filter(|body| body.radius_vis.to_bits() == FOCUS_SECTOR_RADIUS.to_bits())
                .map(|body| body.name.as_str())
                .collect();
            assert_eq!(large, [format!("Sector {sector}")]);
            assert_eq!(frame.active_segments, [segment, 1]);
            assert_eq!(frame.focus_parameter.as_deref(), Some("focus"));
        }
        Ok(())
    }

    #[test]
    fn a_body_carries_the_readings_the_model_gives_and_leaves_out_the_others() -> TestResult {
        let ring = ring(1)?;
        let system = system(&ring)?;
        let frame = OrbitalView { system: Some(&system), ..view(&ring) }.frame(|cell| {
            Ok(BodyReadings { temp_k: Some(js::u64_to_f64(cell)), ..BodyReadings::default() })
        })?;
        let body = serde_json::to_value(frame.bodies.get(2).ok_or("no body 2")?)?;
        assert_eq!(body.get("tempK"), Some(&serde_json::json!(2.0)));
        assert_eq!(body.get("alert"), None);
        assert_eq!(body.get("population"), None);
        Ok(())
    }

    #[test]
    fn a_signal_is_drawn_between_its_bodies_no_fainter_than_the_faintest() -> TestResult {
        let ring = ring(1)?;
        let system = system(&ring)?;
        let signals: Vec<BodySignal> = (0..=MAX_PROJECTED_SIGNALS)
            .map(|_| BodySignal { source: 0, target: 2, channel: 5, intensity: 0.0 })
            .collect();
        let frame = OrbitalView { system: Some(&system), signals: &signals, ..view(&ring) }
            .frame(|_| Ok(BodyReadings::default()))?;
        assert_eq!(frame.light_signals.len(), MAX_PROJECTED_SIGNALS);
        let ray = frame.light_signals.first().ok_or("no ray")?;
        assert_eq!(ray.to_au, system.position_at_tick(2, 3)?);
        assert_eq!(ray.intensity.to_bits(), MIN_INTENSITY.to_bits());
        Ok(())
    }
}
