//! Pure `&self` view projections (Tier 0 orbital snapshot and Tier 1/2 multi-scale segment slices) and summary metrics for Heaven's River.

use crate::error::{Error, Result};
use crate::hierarchy::Atlas;
use crate::js;
use crate::model::heavens_river::constants::{
    ALERT, AXIAL_CELLS, BAFFLE_LIGHT, BODY, BOOJUM, CIRC_CELLS, CLIMATE_ZONE, CREW, DIAPHRAGM,
    ELEVATION, EROSION, FOCUS_PARAMETER, HEAT, HeavensRiverParameters, IR_SIGNATURE, MONORAIL,
    PATCH, POPULATION, QUIN_CELL, QUINLAN, RADIAL_SHELLS, RESISTANCE, SEGMENT, SURVEILLANCE, TECH,
    TEMPLATE_ID, WATER, WILDLIFE, WIND, day_phase,
};
use crate::model::heavens_river::interior::{
    global_segment_for_local, interior_baseline_elevation, interior_baseline_heat,
    interior_baseline_water,
};
use crate::model::projection::{BodyReadings, BodySignal, OrbitalView};
use crate::model::{
    AgentData, AgentLayerSpec, OrbitalFrame, SegmentFrame, ViewProjector, read_world_agents,
    read_world_agents_where,
};
use crate::orbital::OrbitalSystemSpace;
use crate::search::run::Metrics;
use crate::topology::CellId;
use crate::topopolis::{TopopolisCoord, TopopolisSpace};
use std::sync::Arc;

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
    /// The model's agent layers, whose interior motes are drawn in the segments they are in.
    pub agent_specs: Vec<AgentLayerSpec>,
}

impl HeavensRiverProjector {
    /// Reads the value drawn for one cell of an arbitrary `segment`: a field of the patches, or of the segment itself when its kind is named or the patches have no such field.
    fn project_layer_value(
        &self,
        atlas: &Atlas,
        (layer, kind): (&str, Option<&str>),
        coord: TopopolisCoord,
        local_seg: Option<u64>,
    ) -> Result<f64> {
        match kind {
            Some(SEGMENT) => atlas.tier(1)?.read(SEGMENT, coord.segment, layer),
            Some(PATCH) | None => self.project_cell_value(atlas, layer, coord, local_seg),
            Some(other) => Err(Error::UnknownKind(other.to_owned())),
        }
    }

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
        let ring = |field: &str| tier1.read(SEGMENT, coord.segment, field);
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
                let base_alert = ring(ALERT)? * 2.5;
                Ok(js::min(1.0, base_alert + circ_mod))
            }
            TECH => {
                let axial_mod = f64::from(coord.axial) * 0.015;
                Ok(js::min(1.0, ring(TECH)? + axial_mod))
            }
            DIAPHRAGM => Ok(if ring(ALERT)? > 0.72 { 0.25 } else { 1.0 }),
            EROSION | POPULATION | ALERT | RESISTANCE | TEMPLATE_ID | CLIMATE_ZONE => ring(layer),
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
        let signals: Vec<BodySignal> =
            tier0.pending_signals().iter().map(BodySignal::from).collect();
        let agents = self
            .agent_specs
            .iter()
            .map(|spec| {
                if tier0.is_anchored(&spec.kind).is_ok() {
                    read_world_agents(tier0, spec)
                } else {
                    Ok(AgentData::default())
                }
            })
            .collect::<Result<Vec<_>>>()?;
        let frame = OrbitalView {
            tick: tier0.tick(),
            ring: &self.macro_topo,
            system: Some(&self.orbital),
            focus_segment: Some(self.params.effective_focus),
            focus_parameter: Some(FOCUS_PARAMETER),
            woken: &atlas.tier(1)?.woken_cells(),
            signals: &signals,
        }
        .frame(|cell| {
            Ok(BodyReadings {
                temp_k: Some(tier0.read(BODY, cell, HEAT)?),
                alert: Some(tier0.read(BODY, cell, ALERT)?),
                population: Some(tier0.read(BODY, cell, POPULATION)?),
            })
        })?;
        Ok(Some(OrbitalFrame { agents, ..frame }))
    }

    fn segment_frame(
        &self,
        atlas: &Atlas,
        segment: u64,
        layer: &str,
        kind: Option<&str>,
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
                    let val = self.project_layer_value(
                        atlas,
                        (layer, kind),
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

        let agents = self
            .agent_specs
            .iter()
            .map(|spec| {
                local_seg.filter(|_| tier2.is_anchored(&spec.kind).is_ok()).map_or_else(
                    || Ok(AgentData::default()),
                    |local| {
                        read_world_agents_where(tier2, spec, |position| {
                            self.interior_space
                                .segment_containing(position)
                                .map(|s| s == Some(local))
                        })
                    },
                )
            })
            .collect::<Result<Vec<_>>>()?;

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
            template_id: Some(template_id),
            climate_zone: Some(climate_zone),
            day_phase: Some(day_phase(segment, tick)),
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
        kind: Option<&str>,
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
        self.project_layer_value(
            atlas,
            (layer, kind),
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
