//! Full-scale Eta Leporis / Heaven's River topopolis simulation (`Showcase`, multi-tier `Atlas`).
//!
//! Tier 0 evolves Eta Leporis, 6 planets (including dead Quin and 3 outer gas giants), 360 macro
//! sectors of the 3-strand `(3, 2)` torus-knot megastructure, 9 Spin Transfer docks, and Boojum
//! orbital patrols with a conserved thermal ledger and physical light-speed delay signals.
//! Tier 1 lazily evaluates up to `1,800,000 × 560 mi` sparse segments (`KindStore` untouched chunks
//! use zero RAM) scoped to active focus and dock checkpoints.
//! Tier 2 simulates a `[focus - 1, focus, focus + 1]` high-detail interior cylinder with four
//! counter-flowing braided rivers (`Arcadia`, `Utopia`, `Paradise`, `Nirvana`), hollow mountain
//! boundaries, iris diaphragms, central light baffles, axial stays, cyclonic storms, erosion vs
//! maintenance, and Quinlan/wildlife/monorail/Crew motes.

pub mod constants;
pub mod interior;
pub mod macro_segments;
pub mod metrics;
pub mod orbital;

#[cfg(test)]
mod tests;

use crate::error::{Error, Result};
use crate::hierarchy::{Atlas, CouplingFn, LedgerBinding, TierCoupling};
use crate::js;
use crate::model::heavens_river::constants::{
    ALERT, BASELINE_TICKS, BODY, BOOJUM, CREW, DIAPHRAGM, ELEVATION, EROSION, FOCUS_DEFAULT, HEAT,
    HeavensRiverParameters, INTERIOR_FOCUS_SEG, MACRO_SECTORS_U64, MODEL_ID, MONORAIL, PATCH,
    POPULATION, QUANTUM, QUINLAN, RESISTANCE, RIVER_FLOW_DEFAULT, ROLE, SCALE_FIELD, SECTOR_START,
    SEGMENT, SEGMENTS_DEFAULT, SEGMENTS_MAX, SEGMENTS_MIN, STATE_FIELD, STORM_INTENSITY_DEFAULT,
    SURVEILLANCE, SURVEILLANCE_DEFAULT, TECH, TECH_DRIFT_DEFAULT, WATER, WILDLIFE, WIND,
    representative_segment_of_sector, sector_of_segment,
};
use crate::model::heavens_river::interior::{build_interior_tier, global_segment_for_local};
use crate::model::heavens_river::macro_segments::build_macro_tier;
use crate::model::heavens_river::metrics::{HeavensRiverProjector, measure};
use crate::model::heavens_river::orbital::build_orbital_tier;
use crate::model::{
    AgentLayerSpec, LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance,
    PaletteName, define_model,
};
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::topology::{CellId, Space};
use crate::topopolis::{DOCK_COUNT, TopopolisCoord, TopopolisSpace};
use crate::world::World;
use std::collections::BTreeMap;
use std::sync::Arc;

/// Builds a [`ModelInstance`] at tick 0 with 3 coupled simulation tiers and a pure `&self` [`HeavensRiverProjector`].
///
/// # Errors
///
/// [`crate::Error::Range`] when any parameter is missing or invalid.
pub fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let params = constants::heavens_river_parameters(values)?;
    let (macro_space, macro_world) = build_macro_tier(params, seed)?;
    let (orbital_space, orbital_world) =
        build_orbital_tier(&macro_space, seed, params.surveillance)?;
    let (interior_space, interior_world) = build_interior_tier(params, seed)?;

    let couplings = build_atlas_couplings(params, &macro_space, &interior_space);
    let atlas = Atlas::from_worlds(vec![orbital_world, macro_world, interior_world], couplings)?;
    let interior_agent_specs = heavens_river_interior_agents();
    let mut agents = vec![AgentLayerSpec::field(
        BOOJUM,
        "Boojum Patrols",
        STATE_FIELD,
        PaletteName::Binary,
        LayerRange::Fixed([0.0, 1.0]),
    )];
    agents.extend(interior_agent_specs.clone());
    let projector = Arc::new(HeavensRiverProjector {
        params,
        orbital: orbital_space,
        macro_topo: Arc::clone(&macro_space),
        interior_space,
        seed,
        interior_agent_specs,
    });
    let space_dyn: Arc<dyn Space> = macro_space;
    Ok(ModelInstance::new_atlas(
        atlas,
        space_dyn,
        heavens_river_layers(),
        agents,
        move |atlas| measure(atlas, params),
        projector,
    ))
}

fn build_atlas_couplings(
    params: HeavensRiverParameters,
    macro_space: &Arc<TopopolisSpace>,
    interior_space: &Arc<TopopolisSpace>,
) -> Vec<TierCoupling> {
    let (down_01, up_01) = build_orbital_macro_coupling(params, macro_space);
    let (down_12, up_12) = build_macro_interior_coupling(params, interior_space);
    vec![
        TierCoupling {
            name: "orbital_macro".to_owned(),
            parent_tier: 0,
            child_tier: 1,
            period_ratio: 1,
            ledgers: vec![LedgerBinding {
                parent_kind: BODY.to_owned(),
                parent_field: HEAT.to_owned(),
                child_kind: SEGMENT.to_owned(),
                child_field: HEAT.to_owned(),
                quantum: QUANTUM,
            }],
            sync_down: down_01,
            sync_up: up_01,
        },
        TierCoupling {
            name: "macro_interior".to_owned(),
            parent_tier: 1,
            child_tier: 2,
            period_ratio: 1,
            ledgers: vec![
                LedgerBinding {
                    parent_kind: SEGMENT.to_owned(),
                    parent_field: WATER.to_owned(),
                    child_kind: PATCH.to_owned(),
                    child_field: WATER.to_owned(),
                    quantum: QUANTUM,
                },
                LedgerBinding {
                    parent_kind: SEGMENT.to_owned(),
                    parent_field: HEAT.to_owned(),
                    child_kind: PATCH.to_owned(),
                    child_field: HEAT.to_owned(),
                    quantum: QUANTUM,
                },
            ],
            sync_down: down_12,
            sync_up: up_12,
        },
    ]
}

fn build_orbital_macro_coupling(
    params: HeavensRiverParameters,
    macro_space: &Arc<TopopolisSpace>,
) -> (Box<CouplingFn>, Box<CouplingFn>) {
    let down_space = Arc::clone(macro_space);
    let down: Box<CouplingFn> = Box::new(
        move |tiers: &mut [World], last_sync: &mut BTreeMap<(u32, CellId), u64>, tick: u64| {
            let [tier0, tier1, _] = tiers else {
                return Err(Error::InvalidSpec("expected 3 atlas tiers".to_owned()));
            };
            let sector_start = js::usize_to_cell(SECTOR_START)?;
            let eff_sector = sector_of_segment(params.effective_focus, params.segments);
            let orbital_alert = tier0.read(BODY, sector_start + eff_sector, ALERT)?;
            let prev = if params.effective_focus == 0 {
                params.segments - 1
            } else {
                params.effective_focus - 1
            };
            let next = (params.effective_focus + 1) % params.segments;
            for seg in [prev, params.effective_focus, next] {
                let cur_part = tier1.read(SEGMENT, seg, ALERT)? * 0.75;
                let orb_part = orbital_alert * 0.25;
                tier1.write(SEGMENT, seg, ALERT, js::min(1.0, cur_part + orb_part))?;
                last_sync.insert((1, seg), tick);
            }
            for d in 0..DOCK_COUNT {
                let dock_seg = down_space.dock_segment(d);
                let sec = sector_of_segment(dock_seg, params.segments);
                let body_part = tier0.read(BODY, sector_start + sec, ALERT)? * 0.2;
                let cur_part = tier1.read(SEGMENT, dock_seg, ALERT)? * 0.8;
                tier1.write(SEGMENT, dock_seg, ALERT, js::min(1.0, cur_part + body_part))?;
                last_sync.insert((1, dock_seg), tick);
            }
            Ok(())
        },
    );

    let up_space = Arc::clone(macro_space);
    let up: Box<CouplingFn> = Box::new(
        move |tiers: &mut [World], last_sync: &mut BTreeMap<(u32, CellId), u64>, tick: u64| {
            let [tier0, tier1, _] = tiers else {
                return Err(Error::InvalidSpec("expected 3 atlas tiers".to_owned()));
            };
            let sector_start = js::usize_to_cell(SECTOR_START)?;
            let focus_sec = sector_of_segment(params.effective_focus, params.segments);
            let focus_pop = tier1.read(SEGMENT, params.effective_focus, POPULATION)?;
            let focus_res = tier1.read(SEGMENT, params.effective_focus, RESISTANCE)?;
            let focus_part = tier1.read(SEGMENT, params.effective_focus, ALERT)? * 0.4;
            tier0.write(BODY, sector_start + focus_sec, POPULATION, focus_pop)?;
            tier0.write(BODY, sector_start + focus_sec, RESISTANCE, focus_res)?;
            let cur_part = tier0.read(BODY, sector_start + focus_sec, ALERT)? * 0.6;
            tier0.write(
                BODY,
                sector_start + focus_sec,
                ALERT,
                js::min(1.0, cur_part + focus_part),
            )?;
            last_sync.insert((1, params.effective_focus), tick + 1);
            for d in 0..DOCK_COUNT {
                let dock_seg = up_space.dock_segment(d);
                let sec = sector_of_segment(dock_seg, params.segments);
                let dock_res = tier1.read(SEGMENT, dock_seg, RESISTANCE)?;
                tier0.write(BODY, sector_start + sec, RESISTANCE, dock_res)?;
                last_sync.insert((1, dock_seg), tick + 1);
            }
            let _ = (MACRO_SECTORS_U64, representative_segment_of_sector);
            Ok(())
        },
    );
    (down, up)
}

fn build_macro_interior_coupling(
    params: HeavensRiverParameters,
    interior_space: &Arc<TopopolisSpace>,
) -> (Box<CouplingFn>, Box<CouplingFn>) {
    let down_space = Arc::clone(interior_space);
    let down: Box<CouplingFn> = Box::new(
        move |tiers: &mut [World], last_sync: &mut BTreeMap<(u32, CellId), u64>, tick: u64| {
            let [_, tier1, tier2] = tiers else {
                return Err(Error::InvalidSpec("expected 3 atlas tiers".to_owned()));
            };
            for local_seg in 0..constants::INTERIOR_SEGMENTS {
                let global_seg =
                    global_segment_for_local(params.effective_focus, params.segments, local_seg);
                let macro_diaphragm = tier1.read(SEGMENT, global_seg, DIAPHRAGM)?;
                let macro_part = tier1.read(SEGMENT, global_seg, ALERT)? * 0.3;
                for circ in 0..constants::CIRC_CELLS {
                    for axial in [0_u32, constants::AXIAL_CELLS - 1] {
                        let patch_cell = down_space.cell_id(TopopolisCoord {
                            segment: local_seg,
                            axial,
                            circ,
                            shell: 0,
                        })?;
                        tier2.write(PATCH, patch_cell, DIAPHRAGM, macro_diaphragm)?;
                        let cur_part = tier2.read(PATCH, patch_cell, SURVEILLANCE)? * 0.7;
                        tier2.write(
                            PATCH,
                            patch_cell,
                            SURVEILLANCE,
                            js::min(1.0, cur_part + macro_part),
                        )?;
                    }
                }
                last_sync.insert((2, local_seg), tick);
            }
            Ok(())
        },
    );

    let up_space = Arc::clone(interior_space);
    let up: Box<CouplingFn> = Box::new(
        move |tiers: &mut [World], last_sync: &mut BTreeMap<(u32, CellId), u64>, tick: u64| {
            let [_, tier1, tier2] = tiers else {
                return Err(Error::InvalidSpec("expected 3 atlas tiers".to_owned()));
            };
            let cells_per_seg =
                f64::from(constants::AXIAL_CELLS) * f64::from(constants::CIRC_CELLS);
            for local_seg in 0..constants::INTERIOR_SEGMENTS {
                let global_seg =
                    global_segment_for_local(params.effective_focus, params.segments, local_seg);
                let mut sum_tech = 0.0;
                let mut sum_surv = 0.0;
                let mut sum_erosion = 0.0;
                for axial in 0..constants::AXIAL_CELLS {
                    for circ in 0..constants::CIRC_CELLS {
                        let cell = up_space.cell_id(TopopolisCoord {
                            segment: local_seg,
                            axial,
                            circ,
                            shell: 0,
                        })?;
                        sum_tech += tier2.read(PATCH, cell, TECH)?;
                        sum_surv += tier2.read(PATCH, cell, SURVEILLANCE)?;
                        sum_erosion += tier2.read(PATCH, cell, EROSION)?;
                    }
                }
                tier1.write(SEGMENT, global_seg, TECH, sum_tech / cells_per_seg)?;
                tier1.write(SEGMENT, global_seg, ALERT, sum_surv / cells_per_seg)?;
                tier1.write(SEGMENT, global_seg, EROSION, sum_erosion / cells_per_seg)?;
                last_sync.insert((2, local_seg), tick + 1);
            }
            let _ = INTERIOR_FOCUS_SEG;
            Ok(())
        },
    );
    (down, up)
}

fn heavens_river_layers() -> Vec<LayerSpec> {
    vec![
        LayerSpec {
            kind: PATCH.to_owned(),
            field: WATER.to_owned(),
            label: "Rivers & Straits".to_owned(),
            palette: PaletteName::Water,
            range: LayerRange::Auto,
        },
        LayerSpec {
            kind: PATCH.to_owned(),
            field: ELEVATION.to_owned(),
            label: "Topopolis Terrain".to_owned(),
            palette: PaletteName::Terrain,
            range: LayerRange::Auto,
        },
        LayerSpec {
            kind: PATCH.to_owned(),
            field: HEAT.to_owned(),
            label: "Thermal Ledger".to_owned(),
            palette: PaletteName::Diverging,
            range: LayerRange::Auto,
        },
        LayerSpec {
            kind: PATCH.to_owned(),
            field: constants::BAFFLE_LIGHT.to_owned(),
            label: "Day / Night Baffle".to_owned(),
            palette: PaletteName::Binary,
            range: LayerRange::Fixed([0.0, 1.0]),
        },
        LayerSpec {
            kind: PATCH.to_owned(),
            field: WIND.to_owned(),
            label: "Axial Cyclonic Storms".to_owned(),
            palette: PaletteName::Diverging,
            range: LayerRange::Auto,
        },
        LayerSpec {
            kind: PATCH.to_owned(),
            field: TECH.to_owned(),
            label: "Quinlan Tech Drift".to_owned(),
            palette: PaletteName::Sequential,
            range: LayerRange::Fixed([0.0, 1.0]),
        },
        LayerSpec {
            kind: PATCH.to_owned(),
            field: SURVEILLANCE.to_owned(),
            label: "ANEC-23 Surveillance".to_owned(),
            palette: PaletteName::Sequential,
            range: LayerRange::Fixed([0.0, 1.0]),
        },
    ]
}

fn heavens_river_interior_agents() -> Vec<AgentLayerSpec> {
    vec![
        AgentLayerSpec::field(
            QUINLAN,
            "Quinlan Vessels & Cells",
            ROLE,
            PaletteName::Categorical,
            LayerRange::Fixed([0.0, 2.0]),
        )
        .sized_by(SCALE_FIELD, LayerRange::Fixed([0.5, 2.0])),
        AgentLayerSpec::class(WILDLIFE, "Riverine Wildlife", 3)
            .sized_by(SCALE_FIELD, LayerRange::Fixed([0.5, 2.0])),
        AgentLayerSpec::field(
            MONORAIL,
            "Vacuum Monorail",
            STATE_FIELD,
            PaletteName::Categorical,
            LayerRange::Fixed([0.0, 1.0]),
        ),
        AgentLayerSpec::field(
            CREW,
            "ANEC-23 Crew",
            STATE_FIELD,
            PaletteName::Binary,
            LayerRange::Fixed([0.0, 1.0]),
        ),
    ]
}

/// The Heaven's River megastructure model in Eta Leporis.
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn heavens_river() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: MODEL_ID.to_owned(),
        title: "Heaven's River".to_owned(),
        summary: "Multi-scale 3-strand (3,2) torus-knot topopolis of 1,800,000 × 560-mile segments in Eta Leporis with counter-flowing rivers, hollow mountain boundaries, day/night baffles, conserved thermal and hydrologic ledgers, and Quinlan vs ANEC-23 surveillance under light-speed delay.".to_owned(),
        category: ModelCategory::Showcase,
        parameters: ParameterSpace::new()
            .with("focusSegment", ParameterSpec::integer(0.0, SEGMENTS_MAX - 1.0))
            .with("riverFlow", ParameterSpec::real(0.1, 2.0))
            .with("segments", ParameterSpec::integer(SEGMENTS_MIN, SEGMENTS_MAX))
            .with("stormIntensity", ParameterSpec::real(0.0, 2.0))
            .with("surveillance", ParameterSpec::real(0.0, 1.0))
            .with("techDrift", ParameterSpec::real(0.0, 1.0)),
        defaults: Values::new()
            .with("focusSegment", FOCUS_DEFAULT)
            .with("riverFlow", RIVER_FLOW_DEFAULT)
            .with("segments", SEGMENTS_DEFAULT)
            .with("stormIntensity", STORM_INTENSITY_DEFAULT)
            .with("surveillance", SURVEILLANCE_DEFAULT)
            .with("techDrift", TECH_DRIFT_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}
