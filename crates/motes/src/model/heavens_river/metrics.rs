//! Pure `&self` view projections (Tier 0 orbital snapshot and Tier 1/2 multi-scale segment slices) and summary metrics for Heaven's River.

use crate::error::{Error, Result};
use crate::hierarchy::Atlas;
use crate::js;
use crate::model::heavens_river::constants::{
    ALERT, AXIAL_CELLS, BAFFLE_LIGHT, BODY, BOOJUM, CIRC_CELLS, CLIMATE_ZONE, CREW, DIAPHRAGM,
    DOCK_START, ELEVATION, EROSION, HEAT, HeavensRiverParameters, IR_SIGNATURE, MACRO_SECTORS_U64,
    MONORAIL, PATCH, POPULATION, QUIN_CELL, QUINLAN, RADIAL_SHELLS, RESISTANCE, SECTOR_START,
    SEGMENT, STAR_CELL, SURVEILLANCE, TECH, TEMPLATE_ID, WATER, WILDLIFE, WIND, day_phase,
    sector_of_segment,
};
use crate::model::heavens_river::interior::{
    global_segment_for_local, interior_baseline_elevation, interior_baseline_heat,
    interior_baseline_water,
};
use crate::model::heavens_river::macro_segments::baseline_segment_field;
use crate::model::{
    AgentData, AgentLayerSpec, OrbitalBodySnapshot, OrbitalFrame, OrbitalSignalSnapshot,
    SegmentFrame, ViewProjector, read_world_agents,
};
use crate::orbital::OrbitalSystemSpace;
use crate::search::run::Metrics;
use crate::topology::{CellId, Space};
use crate::topopolis::{DOCK_COUNT, TopopolisCoord, TopopolisSpace};
use std::sync::Arc;

/// Number of points sampled along the 3-strand (3,2) torus-knot centerline in orbital views.
const CENTERLINE_SAMPLES: usize = 180;
/// Subsampling stride for discrete signal rays rendered on the orbital overview.
const MAX_PROJECTED_SIGNALS: usize = 64;

/// Pure `&self` projector: inspecting orbital state or any segment `0..segments-1` never mutates `Atlas`, `World`, or RNG.
pub struct HeavensRiverProjector {
    /// Model parameters active in the built instance.
    pub params: HeavensRiverParameters,
    /// Tier 0 orbital space.
    pub orbital: Arc<OrbitalSystemSpace>,
    /// Tier 1 macro topopolis space (`segments` up to 1,800,000).
    pub macro_topo: Arc<TopopolisSpace>,
    /// Tier 2 focused 3-segment interior cylinder space.
    pub interior_space: Arc<TopopolisSpace>,
    /// Seed used for deterministic procedural interpolation on unfocused segments.
    pub seed: u32,
    /// Interior free-agent specs projected into focused segment frames.
    pub interior_agent_specs: Vec<AgentLayerSpec>,
}

impl HeavensRiverProjector {
    /// Reads the baseline or active Tier 2 value for one cell of an arbitrary `segment`.
    fn project_cell_value(
        &self,
        atlas: &Atlas,
        layer: &str,
        coord: TopopolisCoord,
        local_seg: Option<u64>,
    ) -> Result<f64> {
        let tier2 = atlas.tier(2)?;
        if let Some(lseg) = local_seg {
            let cell = self.interior_space.cell_id(TopopolisCoord {
                segment: lseg,
                axial: coord.axial,
                circ: coord.circ,
                shell: coord.shell,
            })?;
            return match layer {
                WATER | HEAT | ELEVATION | BAFFLE_LIGHT | WIND | SURVEILLANCE | TECH
                | DIAPHRAGM | EROSION => tier2.read(PATCH, cell, layer),
                POPULATION | ALERT | RESISTANCE | TEMPLATE_ID | CLIMATE_ZONE => {
                    let tier1 = atlas.tier(1)?;
                    tier1.read(SEGMENT, coord.segment, layer)
                }
                _ => Err(Error::UnknownField { kind: PATCH.to_owned(), field: layer.to_owned() }),
            };
        }

        let tier1 = atlas.tier(1)?;
        let tick = tier1.tick();
        let phase = day_phase(coord.segment, tick);
        let seg_temp = baseline_segment_field(
            coord.segment,
            self.params.segments,
            TECH,
            self.params.surveillance,
        );
        let seg_erosion = baseline_segment_field(
            coord.segment,
            self.params.segments,
            EROSION,
            self.params.surveillance,
        );
        let seg_alert = baseline_segment_field(
            coord.segment,
            self.params.segments,
            ALERT,
            self.params.surveillance,
        );
        let seg_resist = baseline_segment_field(
            coord.segment,
            self.params.segments,
            RESISTANCE,
            self.params.surveillance,
        );
        let seg_pop = baseline_segment_field(
            coord.segment,
            self.params.segments,
            POPULATION,
            self.params.surveillance,
        );
        match layer {
            WATER => Ok(interior_baseline_water(coord)),
            HEAT => Ok(interior_baseline_heat(coord, coord.segment, tick)),
            ELEVATION => Ok(interior_baseline_elevation(coord)),
            BAFFLE_LIGHT => Ok(phase),
            WIND => {
                let sign = if phase > 0.5 { 1.0 } else { -1.0 };
                let radial_scale = if coord.shell == 0 { 1.0 } else { 0.35 };
                Ok(sign * self.params.storm_intensity * radial_scale)
            }
            SURVEILLANCE => {
                let circ_mod = f64::from(coord.circ % 4) * 0.04;
                let base_alert = seg_alert * 2.5;
                Ok(js::min(1.0, base_alert + circ_mod))
            }
            TECH => {
                let axial_mod = f64::from(coord.axial) * 0.015;
                Ok(js::min(1.0, seg_temp + axial_mod))
            }
            DIAPHRAGM => Ok(if seg_alert > 0.72 { 0.25 } else { 1.0 }),
            EROSION => Ok(seg_erosion),
            POPULATION => Ok(seg_pop),
            ALERT => Ok(seg_alert),
            RESISTANCE => Ok(seg_resist),
            TEMPLATE_ID => Ok(js::u64_to_f64(coord.segment % 12)),
            CLIMATE_ZONE => {
                let strand_span = (self.params.segments / 3).max(1);
                Ok(js::u64_to_f64(((coord.segment % strand_span) * 6) / strand_span))
            }
            _ => Err(Error::UnknownField { kind: PATCH.to_owned(), field: layer.to_owned() }),
        }
    }

    const fn local_segment_of(&self, global_seg: u64) -> Option<u64> {
        let eff = self.params.effective_focus;
        let total = self.params.segments;
        if global_seg == global_segment_for_local(eff, total, 0) {
            Some(0)
        } else if global_seg == eff {
            Some(1)
        } else if global_seg == global_segment_for_local(eff, total, 2) {
            Some(2)
        } else {
            None
        }
    }
}

impl ViewProjector for HeavensRiverProjector {
    fn orbital_frame(&self, atlas: &Atlas) -> Result<Option<OrbitalFrame>> {
        let tier0 = atlas.tier(0)?;
        let tier1 = atlas.tier(1)?;
        let tick = tier0.tick();
        let body_count = self.orbital.cell_count();
        let mut bodies = Vec::with_capacity(
            usize::try_from(body_count)
                .map_err(|_| Error::OutOfRange("orbital body count exceeds usize".to_owned()))?,
        );
        let focus_sector = js::usize_to_cell(SECTOR_START)?
            + sector_of_segment(self.params.effective_focus, self.params.segments);

        for cell in 0..body_count {
            let cell_idx = js::cell_to_usize(cell)?;
            let meta = self
                .orbital
                .bodies()
                .get(cell_idx)
                .ok_or_else(|| Error::OutOfRange(format!("missing orbital body {cell}")))?;
            let pos_au = self.orbital.position_at_tick(cell, tick)?;
            let temp_k = tier0.read(BODY, cell, HEAT)?;
            let alert = tier0.read(BODY, cell, ALERT)?;
            let population = tier0.read(BODY, cell, POPULATION)?;
            let radius_vis = match meta.body_kind {
                crate::orbital::OrbitalBodyKind::Star => 0.14,
                crate::orbital::OrbitalBodyKind::GasGiant => 0.085,
                crate::orbital::OrbitalBodyKind::Rocky
                | crate::orbital::OrbitalBodyKind::RockyDead
                | crate::orbital::OrbitalBodyKind::RockyMined => 0.045,
                crate::orbital::OrbitalBodyKind::TopopolisSector => {
                    if cell == focus_sector {
                        0.032
                    } else {
                        0.016
                    }
                }
                crate::orbital::OrbitalBodyKind::SpaceDock => 0.03,
            };
            bodies.push(OrbitalBodySnapshot {
                id: cell,
                name: meta.name.clone(),
                kind: meta.body_kind,
                pos_au,
                radius_vis,
                temp_k,
                alert,
                population,
            });
        }

        let mut knot_centerline = Vec::with_capacity(CENTERLINE_SAMPLES);
        let segs_f = js::u64_to_f64(self.params.segments);
        let denom_f = js::usize_to_f64(CENTERLINE_SAMPLES);
        for i in 0..CENTERLINE_SAMPLES {
            let s_pos = (js::usize_to_f64(i) * segs_f) / denom_f;
            knot_centerline.push(self.macro_topo.centerline_au(s_pos)?);
        }

        let mut active_segments = vec![self.params.effective_focus];
        for seg in tier1.woken_cells() {
            if seg != self.params.effective_focus {
                active_segments.push(seg);
            }
        }
        let mut dock_segments = Vec::new();
        for d in 0..DOCK_COUNT {
            dock_segments.push(self.macro_topo.dock_segment(d));
        }

        let mut light_signals = Vec::new();
        for sig in tier0.pending_signals().iter().take(MAX_PROJECTED_SIGNALS) {
            let from_au = self.orbital.position_at_tick(sig.source, tick)?;
            let to_au = self.orbital.position_at_tick(sig.target, tick)?;
            let [intensity, ..] = sig.payload;
            light_signals.push(OrbitalSignalSnapshot {
                from_au,
                to_au,
                intensity: js::max(0.1, intensity),
                channel: sig.channel,
            });
        }

        let _ = (DOCK_START, STAR_CELL, MACRO_SECTORS_U64);
        Ok(Some(OrbitalFrame {
            tick,
            bodies,
            knot_centerline,
            active_segments,
            dock_segments,
            light_signals,
        }))
    }

    fn segment_frame(
        &self,
        atlas: &Atlas,
        segment: u64,
        layer: &str,
    ) -> Result<Option<SegmentFrame>> {
        if segment >= self.params.segments {
            return Err(Error::OutOfRange(format!(
                "segment {segment} out of range 0..{}",
                self.params.segments
            )));
        }
        let tier1 = atlas.tier(1)?;
        let tier2 = atlas.tier(2)?;
        let tick = tier1.tick();
        let local_seg = self.local_segment_of(segment);
        let is_focused = local_seg.is_some();

        let cap = usize::try_from(
            u64::from(AXIAL_CELLS) * u64::from(CIRC_CELLS) * u64::from(RADIAL_SHELLS),
        )
        .map_err(|_| Error::OutOfRange("segment cell count exceeds usize".to_owned()))?;
        let mut values = Vec::with_capacity(cap);
        let mut min_v = f64::INFINITY;
        let mut max_v = f64::NEG_INFINITY;

        for axial in 0..AXIAL_CELLS {
            for circ in 0..CIRC_CELLS {
                for shell in 0..RADIAL_SHELLS {
                    let val = self.project_cell_value(
                        atlas,
                        layer,
                        TopopolisCoord { segment, axial, circ, shell },
                        local_seg,
                    )?;
                    min_v = js::min(min_v, val);
                    max_v = js::max(max_v, val);
                    values.push(val);
                }
            }
        }
        if !min_v.is_finite() || !max_v.is_finite() {
            min_v = 0.0;
            max_v = 1.0;
        }

        let agents = if is_focused {
            let mut out = Vec::with_capacity(self.interior_agent_specs.len());
            for spec in &self.interior_agent_specs {
                out.push(read_world_agents(tier2, spec)?);
            }
            out
        } else {
            self.interior_agent_specs
                .iter()
                .map(|_| AgentData {
                    slots: Vec::new(),
                    positions: Vec::new(),
                    colour: Vec::new(),
                    size: Vec::new(),
                    heading: Vec::new(),
                })
                .collect()
        };

        let strand_len = (self.params.segments / 3).max(1);
        let strand_u64 = (segment / strand_len).min(2);
        let strand = u32::try_from(strand_u64)
            .map_err(|_| Error::OutOfRange("strand index exceeds u32".to_owned()))?;
        let template_id = u32::try_from(segment % 12)
            .map_err(|_| Error::OutOfRange("template index exceeds u32".to_owned()))?;
        let climate_u64 = ((segment % strand_len) * 6) / strand_len;
        let climate_zone = u32::try_from(climate_u64.min(5))
            .map_err(|_| Error::OutOfRange("climate index exceeds u32".to_owned()))?;

        Ok(Some(SegmentFrame {
            tick,
            segment,
            strand,
            template_id,
            climate_zone,
            day_phase: day_phase(segment, tick),
            axial_cells: AXIAL_CELLS,
            circ_cells: CIRC_CELLS,
            radial_shells: RADIAL_SHELLS,
            values,
            min: min_v,
            max: max_v,
            agents,
            is_focused,
        }))
    }

    fn segment_cell_value(
        &self,
        atlas: &Atlas,
        segment: u64,
        layer: &str,
        cell: CellId,
    ) -> Result<f64> {
        if segment >= self.params.segments {
            return Err(Error::OutOfRange(format!(
                "segment {segment} out of range 0..{}",
                self.params.segments
            )));
        }
        let stride = u64::from(CIRC_CELLS) * u64::from(RADIAL_SHELLS);
        let axial_u64 = cell / stride;
        let rem = cell % stride;
        let circ_u64 = rem / u64::from(RADIAL_SHELLS);
        let shell_u64 = rem % u64::from(RADIAL_SHELLS);
        let axial = u32::try_from(axial_u64)
            .map_err(|_| Error::OutOfRange("axial cell out of range".to_owned()))?;
        let circ = u32::try_from(circ_u64)
            .map_err(|_| Error::OutOfRange("circ cell out of range".to_owned()))?;
        let shell = u32::try_from(shell_u64)
            .map_err(|_| Error::OutOfRange("shell index out of range".to_owned()))?;
        if axial >= AXIAL_CELLS || circ >= CIRC_CELLS || shell >= RADIAL_SHELLS {
            return Err(Error::OutOfRange(format!("local interior cell {cell} out of range")));
        }
        let local_seg = self.local_segment_of(segment);
        self.project_cell_value(
            atlas,
            layer,
            TopopolisCoord { segment, axial, circ, shell },
            local_seg,
        )
    }
}

/// Computes deterministic multi-scale summary metrics without iterating 1.8M dormant segments.
///
/// # Errors
///
/// Returns world read errors if expected kinds or fields are absent.
pub fn measure(atlas: &Atlas, params: HeavensRiverParameters) -> Result<Metrics> {
    let tier0 = atlas.tier(0)?;
    let tier1 = atlas.tier(1)?;
    let tier2 = atlas.tier(2)?;
    let focus = params.effective_focus;
    let woken = tier1.woken_cells();

    let mut mean_tech = 0.0;
    let mut mean_surv = 0.0;
    let mut mean_wind = 0.0;
    let count_p = tier2.count(PATCH)?;
    if count_p > 0 {
        mean_tech = tier2.total(PATCH, TECH)? / js::u64_to_f64(count_p);
        mean_surv = tier2.total(PATCH, SURVEILLANCE)? / js::u64_to_f64(count_p);
        mean_wind = tier2.total(PATCH, WIND)? / js::u64_to_f64(count_p);
    }

    Ok(Metrics::from([
        ("active_segments".to_owned(), js::usize_to_f64(woken.len())),
        ("boojums".to_owned(), js::u64_to_f64(tier0.count(BOOJUM)?)),
        ("crew".to_owned(), js::u64_to_f64(tier2.count(CREW)?)),
        ("focus_alert".to_owned(), tier1.read(SEGMENT, focus, ALERT)?),
        ("focus_resistance".to_owned(), tier1.read(SEGMENT, focus, RESISTANCE)?),
        ("focus_tech".to_owned(), tier1.read(SEGMENT, focus, TECH)?),
        ("interior_mean_surv".to_owned(), mean_surv),
        ("interior_mean_tech".to_owned(), mean_tech),
        ("interior_mean_wind".to_owned(), mean_wind),
        ("monorail_pods".to_owned(), js::u64_to_f64(tier2.count(MONORAIL)?)),
        ("orbital_heat".to_owned(), tier0.total(BODY, HEAT)?),
        ("patch_heat".to_owned(), tier2.total(PATCH, HEAT)?),
        ("patch_water".to_owned(), tier2.total(PATCH, WATER)?),
        ("quin_ir".to_owned(), tier0.read(BODY, QUIN_CELL, IR_SIGNATURE)?),
        ("quinlans".to_owned(), js::u64_to_f64(tier2.count(QUINLAN)?)),
        ("wildlife".to_owned(), js::u64_to_f64(tier2.count(WILDLIFE)?)),
    ]))
}
