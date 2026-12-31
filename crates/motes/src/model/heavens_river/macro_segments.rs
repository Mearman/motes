//! Tier 1 sparse 1,800,000-segment topopolis ring: zero-RAM untouched chunks, stepping scoped to the chunks of the focus window and the docks, alternating day/night baffle cycles, sparse conserved transfers, iris diaphragms, and physical light-speed signals.

use crate::error::Result;
use crate::js;
use crate::kind::{FieldSpec, GeneratorSpec, KindSpec};
use crate::model::heavens_river::constants::{
    ALERT, CLIMATE_ZONE, DIAPHRAGM, EROSION, HEAT, HeavensRiverParameters, POPULATION, QUANTUM,
    RESISTANCE, SEGMENT, SPARSE_CHUNK_SIZE, SURVEILLANCE, TECH, TEMPLATE_ID, WATER, day_phase,
};
use crate::topology::Space;
use crate::topopolis::{
    CH_COMMS, CH_MONORAIL, CH_RIVER, CH_SPIN_TRANSFER, CH_SURFACE, DOCK_COUNT, TopopolisSpace,
    TopopolisSpec,
};
use crate::world::{Signal, SystemSpec, UpdateMode, World, WorldSpec};
use std::collections::BTreeSet;
use std::sync::Arc;

/// Baseline quantum-aligned heat per segment.
pub const BASE_SEGMENT_HEAT: f64 = 288.0;
/// Baseline quantum-aligned river water per segment.
pub const BASE_SEGMENT_WATER: f64 = 4.0;
const SEGMENT_SALT_OFFSET: u32 = 0x1010;
/// The segments on each side of the focus that its focus region holds.
const FOCUS_RADIUS: u32 = 4;

/// Procedural baseline generator for any segment `0..segments-1` (zero mutation on `&self` reads).
#[must_use]
pub fn baseline_segment_field(cell: u64, segments: u64, field: &str, surv_param: f64) -> f64 {
    let mod12 = js::u64_to_f64(cell % 12);
    let strand_span = (segments / 3).max(1);
    let pos_in_strand = cell % strand_span;
    let climate_phase = js::u64_to_f64((pos_in_strand * 6) / strand_span);
    match field {
        TEMPLATE_ID => mod12,
        CLIMATE_ZONE => climate_phase,
        HEAT => {
            let phase_heat = climate_phase * 2.0;
            let template_heat = mod12 * 0.25;
            let diff = phase_heat + template_heat;
            js::round((BASE_SEGMENT_HEAT + diff) / QUANTUM) * QUANTUM
        }
        WATER => {
            let template_water = (12.0 - mod12) * 0.125;
            let phase_water = climate_phase * 0.0625;
            let diff = template_water + phase_water;
            js::round((BASE_SEGMENT_WATER + diff) / QUANTUM) * QUANTUM
        }
        POPULATION => {
            let template_pop = mod12 * 0.125;
            1.0 + template_pop
        }
        TECH => {
            let template_tech = (mod12 / 11.0) * 0.2;
            0.15 + template_tech
        }
        ALERT => {
            let template_alert = (mod12 / 11.0) * 0.15;
            surv_param * (0.1 + template_alert)
        }
        RESISTANCE => {
            let template_res = ((11.0 - mod12) / 11.0) * 0.12;
            0.08 + template_res
        }
        EROSION => {
            let phase_erosion = climate_phase * 0.02;
            0.05 + phase_erosion
        }
        DIAPHRAGM => 1.0,
        _ => 0.0,
    }
}

/// Builds the Tier 1 `TopopolisSpace` and sparse active `World`.
///
/// # Errors
///
/// Returns topology or world specification errors.
pub fn build_macro_tier(
    params: HeavensRiverParameters,
    seed: u32,
) -> Result<(Arc<TopopolisSpace>, World)> {
    let segments = params.segments;
    let spec = TopopolisSpec {
        segments,
        axial_cells: 1,
        circumferential_cells: 1,
        radial_shells: 1,
        ..TopopolisSpec::canonical_macro()
    };
    let topo = Arc::new(TopopolisSpace::new(spec)?);

    let gen_seed = seed.wrapping_add(SEGMENT_SALT_OFFSET);
    let surv_param = params.surveillance;
    let gen_field = |field_name: &'static str| {
        GeneratorSpec::new(gen_seed, SPARSE_CHUNK_SIZE, move |cell, _, _| {
            Ok(baseline_segment_field(cell, segments, field_name, surv_param))
        })
    };

    let segment_kind = KindSpec::anchored_sparse(SEGMENT, SPARSE_CHUNK_SIZE)
        .field(TEMPLATE_ID, FieldSpec::u8(0.0).generated(gen_field(TEMPLATE_ID)))
        .field(CLIMATE_ZONE, FieldSpec::u8(0.0).generated(gen_field(CLIMATE_ZONE)))
        .field(
            HEAT,
            FieldSpec::f64(BASE_SEGMENT_HEAT).conserved(QUANTUM).generated(gen_field(HEAT)),
        )
        .field(
            WATER,
            FieldSpec::f64(BASE_SEGMENT_WATER).conserved(QUANTUM).generated(gen_field(WATER)),
        )
        .field(POPULATION, FieldSpec::f64(1.0).generated(gen_field(POPULATION)))
        .field(TECH, FieldSpec::f64(0.2).generated(gen_field(TECH)))
        .field(ALERT, FieldSpec::f64(0.1).generated(gen_field(ALERT)))
        .field(RESISTANCE, FieldSpec::f64(0.1).generated(gen_field(RESISTANCE)))
        .field(EROSION, FieldSpec::f64(0.05).generated(gen_field(EROSION)))
        .field(DIAPHRAGM, FieldSpec::f64(1.0).generated(gen_field(DIAPHRAGM)));

    let macro_system = macro_segment_system(Arc::clone(&topo), params);

    let space_dyn: Arc<dyn Space> = topo.clone();
    let mut world = World::new(WorldSpec {
        space: space_dyn,
        seed,
        kinds: vec![segment_kind],
        systems: vec![macro_system],
    })?;

    world.add_focus(0, params.effective_focus, FOCUS_RADIUS)?;
    for dock in 0..DOCK_COUNT {
        let seg = topo.dock_segment(dock);
        world.add_focus(dock + 1, seg, 0)?;
    }

    Ok((topo, world))
}

/// The chunks of the ring that are stepped: those holding a segment of the focus region or a dock.
///
/// The engine visits every cell of a materialised chunk and its neighbours, so a rule that wrote in each cell visited would materialise a chunk more at every tick and the cost of a tick would grow with the ticks run. Outside these chunks the rule does nothing, which bounds what a tick visits whatever the tick, and the ring stands there as it was generated.
fn stepped_chunks(topo: &TopopolisSpace, segments: u64, focus: u64) -> BTreeSet<u64> {
    let radius = u64::from(FOCUS_RADIUS);
    let around = (0..=radius * 2).map(|offset| (focus + segments + offset - radius) % segments);
    let docks = (0..DOCK_COUNT).map(|dock| topo.dock_segment(dock));
    around.chain(docks).map(|segment| segment / SPARSE_CHUNK_SIZE).collect()
}

/// The next segment along the ring from `segment`, or back against it, within the run of stepped chunks that holds `segment`: each run closes on itself, so what flows out of one end comes in at the other. On a ring whose chunks are all stepped that is the ring.
fn neighbour_in_run(stepped: &BTreeSet<u64>, segments: u64, segment: u64, along: bool) -> u64 {
    let next = if along { (segment + 1) % segments } else { (segment + segments - 1) % segments };
    if stepped.contains(&(next / SPARSE_CHUNK_SIZE)) {
        return next;
    }
    let chunks = segments.div_ceil(SPARSE_CHUNK_SIZE);
    let back = if along { chunks - 1 } else { 1 };
    let mut end = segment / SPARSE_CHUNK_SIZE;
    while stepped.contains(&((end + back) % chunks)) {
        end = (end + back) % chunks;
    }
    if along {
        end * SPARSE_CHUNK_SIZE
    } else {
        ((end + 1) * SPARSE_CHUNK_SIZE).min(segments) - 1
    }
}

fn macro_segment_system(topo: Arc<TopopolisSpace>, params: HeavensRiverParameters) -> SystemSpec {
    let segments = params.segments;
    let river_flow = params.river_flow;
    let tech_drift = params.tech_drift;
    let surv_rate = params.surveillance;
    let stepped = stepped_chunks(&topo, segments, params.effective_focus);

    SystemSpec::active("segment_dynamics", SEGMENT, UpdateMode::Synchronous, 1, move |mote| {
        let slot = mote.slot();
        if !stepped.contains(&(slot / SPARSE_CHUNK_SIZE)) {
            return Ok(());
        }
        let tick = mote.tick();
        let phase = day_phase(slot, tick);
        let diaphragm = mote.get(DIAPHRAGM)?;

        let mut incoming_comms = 0.0;
        let mut incoming_transit = 0.0;
        for sig in mote.signals_here()? {
            let [val, ..] = sig.payload;
            if sig.channel == CH_COMMS {
                incoming_comms += val;
            } else {
                incoming_transit += val;
            }
        }

        let next_seg = neighbour_in_run(&stepped, segments, slot, true);
        let prev_seg = neighbour_in_run(&stepped, segments, slot, false);
        let flux_amount = js::round((0.125 * river_flow * diaphragm) / QUANTUM) * QUANTUM;
        if flux_amount > 0.0 {
            mote.transfer(WATER, slot, next_seg, flux_amount)?;
            mote.transfer(HEAT, slot, prev_seg, QUANTUM)?;
        }

        let tech = mote.get(TECH)?;
        let alert = mote.get(ALERT)?;
        let resistance = mote.get(RESISTANCE)?;
        let erosion = mote.get(EROSION)?;
        let pop = mote.get(POPULATION)?;

        let res_factor = 0.5 * resistance;
        let drift_gain = tech_drift * 0.02 * (0.5 + res_factor);
        let crackdown = surv_rate * 0.015 * alert;
        let transit_boost = incoming_transit * 0.05;
        let next_tech = js::min(1.0, js::max(0.0, tech + drift_gain - crackdown + transit_boost));
        mote.set(TECH, next_tech)?;

        let alert_drag = alert * 0.25;
        // Maintenance mends a share of the wear there is, and the wear a share of the people, so each settles where its gain meets its loss.
        let maintenance = 0.024 * (1.0 - alert_drag);
        let phase_boost = 0.2 * phase;
        let rain_erode = 0.01 * river_flow * (1.0 + phase_boost);
        let mended = maintenance * erosion;
        let next_erosion = js::min(1.0, js::max(0.0, erosion + rain_erode - mended));
        mote.set(EROSION, next_erosion)?;

        let excess_tech = js::max(0.0, next_tech - 0.5);
        let alert_decay = alert * 0.96;
        let tech_signal = surv_rate * 0.04 * excess_tech;
        let comm_signal = incoming_comms * 0.1;
        let next_alert = js::min(1.0, js::max(0.0, alert_decay + tech_signal + comm_signal));
        mote.set(ALERT, next_alert)?;

        let res_gain = 0.008 * excess_tech;
        // A crackdown takes a share of the cells there are, so it holds the resistance down without ever wiping it out.
        let res_loss = crackdown * 0.5 * resistance;
        let next_resistance = js::min(1.0, js::max(0.0, resistance + res_gain - res_loss));
        mote.set(RESISTANCE, next_resistance)?;

        let next_diaphragm = if next_alert > 0.72 { 0.25 } else { 1.0 };
        mote.set(DIAPHRAGM, next_diaphragm)?;

        let pop_gain = 0.005 * phase;
        let pop_loss = next_erosion * 0.005 * pop;
        let next_pop = js::max(0.25, pop + pop_gain - pop_loss);
        mote.set(POPULATION, next_pop)?;

        if tick.is_multiple_of(10) && next_alert > 0.2 {
            let comm_links = mote.links(Some(CH_COMMS))?;
            if let Some(link) = comm_links.first()
                && link.target != slot
            {
                let delay = topo.light_delay_ticks(slot, link.target)?;
                mote.emit(Signal {
                    deliver_tick: tick + u64::from(delay.max(1)),
                    source: slot,
                    target: link.target,
                    channel: CH_COMMS,
                    kind: 1,
                    payload: [next_alert * 0.5, 0.0, 0.0, 0.0],
                })?;
            }
        }
        if tick.is_multiple_of(12) {
            let mono_links = mote.links(Some(CH_MONORAIL))?;
            if let Some(link) = mono_links.first()
                && link.target != slot
            {
                let delay = link.delay.max(1);
                mote.emit(Signal {
                    deliver_tick: tick + u64::from(delay),
                    source: slot,
                    target: link.target,
                    channel: CH_MONORAIL,
                    kind: 2,
                    payload: [next_tech * 0.25, 0.0, 0.0, 0.0],
                })?;
            }
        }
        let _ = (CH_RIVER, CH_SPIN_TRANSFER, CH_SURFACE, SURVEILLANCE);
        Ok(())
    })
}
