//! Tier 2 focused interior cylinder: 3 adjacent segments (`[focus-1, focus, focus+1]`) at `8 × 16 × 3`, four counter-flowing braided rivers, hollow boundary mountains, straits, stays, cyclonic storms, closed conserved thermal & hydrologic ledgers, and Quinlan/wildlife/monorail/Crew motes.

use crate::error::Result;
use crate::js;
use crate::kind::{FieldSpec, GeneratorSpec, KindSpec};
use crate::math::{cos, sin};
use crate::model::heavens_river::constants::{
    AXIAL_CELLS, BAFFLE_LIGHT, CIRC_CELLS, CREW, DIAPHRAGM, ELEVATION, EROSION, HEAT,
    HeavensRiverParameters, INITIAL_SALT, INTERIOR_SEGMENTS, MONORAIL, PATCH, QUANTUM, QUINLAN,
    RADIAL_SHELLS, ROLE, SCALE_FIELD, STATE_FIELD, SURVEILLANCE, TECH, VX, VY, VZ, WATER, WILDLIFE,
    WIND, day_phase,
};
use crate::rng::Rng;
use crate::topology::Space;
use crate::topopolis::{TopopolisCoord, TopopolisSpace, TopopolisSpec};
use crate::world::{Pass, SpawnInit, SystemSpec, World, WorldSpec};
use core::f64::consts::TAU;
use std::sync::Arc;

const QUINLAN_INITIAL: usize = 24;
const WILDLIFE_INITIAL: usize = 16;
const MONORAIL_INITIAL: usize = 8;
const CREW_INITIAL: usize = 8;

/// Computes procedural baseline elevation (hollow mountain walls + river trenches + stays).
#[must_use]
pub const fn interior_baseline_elevation(coord: TopopolisCoord) -> f64 {
    let axial_max = AXIAL_CELLS - 1;
    let is_mountain = coord.axial == 0 || coord.axial == axial_max;
    let quadrant_circ = coord.circ % 4;
    let is_strait = is_mountain && quadrant_circ == 1;
    let is_stay = quadrant_circ == 0;
    if is_strait {
        return 1.5;
    }
    if is_mountain {
        return if coord.shell == 1 { 8.5 } else { 10.5 };
    }
    if coord.shell == 2 {
        return 0.5;
    }
    if is_stay {
        return 6.0;
    }
    if quadrant_circ == 1 || quadrant_circ == 2 {
        return 2.0;
    }
    4.5
}

/// Computes baseline conserved water per cell across radial shells (exact multiple of `QUANTUM`).
#[must_use]
pub const fn interior_baseline_water(coord: TopopolisCoord) -> f64 {
    if coord.shell != 0 {
        return 0.0;
    }
    let quadrant_circ = coord.circ % 4;
    let is_mountain = coord.axial == 0 || coord.axial == AXIAL_CELLS - 1;
    if is_mountain && quadrant_circ != 1 {
        return 0.5;
    }
    if quadrant_circ == 1 || quadrant_circ == 2 { 8.0 } else { 1.5 }
}

/// Computes baseline conserved heat per cell across radial shells (exact multiple of `QUANTUM`).
#[must_use]
pub fn interior_baseline_heat(coord: TopopolisCoord, global_seg: u64, tick: u64) -> f64 {
    let day = day_phase(global_seg, tick);
    match coord.shell {
        0 => {
            let day_bonus = day * 8.0;
            288.0 + day_bonus
        }
        1 => 284.0,
        _ => {
            let night_drop = (1.0 - day) * 12.0;
            296.0 - night_drop
        }
    }
}

/// Builds Tier 2 interior cylinder world centred on `[effective_focus - 1, effective_focus, effective_focus + 1]`.
///
/// # Errors
///
/// Returns topology or world construction errors.
pub fn build_interior_tier(
    params: HeavensRiverParameters,
    seed: u32,
) -> Result<(Arc<TopopolisSpace>, World)> {
    let spec = TopopolisSpec {
        strands: 3,
        twists: 2,
        segments: INTERIOR_SEGMENTS,
        segment_length_miles: 560.0,
        tube_radius_miles: 56.0,
        orbit_radius_au: 1.0,
        braid_radius_au: 0.08,
        axial_cells: AXIAL_CELLS,
        circumferential_cells: CIRC_CELLS,
        radial_shells: RADIAL_SHELLS,
    };
    let space = Arc::new(TopopolisSpace::new(spec)?);

    let elev_space = Arc::clone(&space);
    let elev_gen = GeneratorSpec::new(seed ^ 0x454c, 64, move |cell, _, _| {
        Ok(interior_baseline_elevation(elev_space.decode(cell)?))
    });

    let water_space = Arc::clone(&space);
    let water_gen = GeneratorSpec::new(seed ^ 0x5741, 64, move |cell, _, _| {
        Ok(interior_baseline_water(water_space.decode(cell)?))
    });

    let heat_space = Arc::clone(&space);
    let eff_focus = params.effective_focus;
    let total_segs = params.segments;
    let heat_gen = GeneratorSpec::new(seed ^ 0x4845, 64, move |cell, _, _| {
        let coord = heat_space.decode(cell)?;
        let g_seg = global_segment_for_local(eff_focus, total_segs, coord.segment);
        Ok(interior_baseline_heat(coord, g_seg, 0))
    });

    let patch_kind = KindSpec::anchored(PATCH)
        .field(WATER, FieldSpec::f64(0.0).conserved(QUANTUM).generated(water_gen))
        .field(HEAT, FieldSpec::f64(288.0).conserved(QUANTUM).generated(heat_gen))
        .field(ELEVATION, FieldSpec::f64(3.0).generated(elev_gen))
        .field(BAFFLE_LIGHT, FieldSpec::u8(0.0))
        .field(WIND, FieldSpec::f64(0.0))
        .field(SURVEILLANCE, FieldSpec::f64(params.surveillance * 0.5))
        .field(TECH, FieldSpec::f64(params.tech_drift * 0.5))
        .field(DIAPHRAGM, FieldSpec::f64(1.0))
        .field(EROSION, FieldSpec::f64(0.05));

    let agent_spec = |name: &str, init_scale: f64| {
        KindSpec::free(name)
            .field(ROLE, FieldSpec::u8(0.0))
            .field(STATE_FIELD, FieldSpec::u8(0.0))
            .field(SCALE_FIELD, FieldSpec::f64(init_scale))
            .field(VX, FieldSpec::f64(0.0))
            .field(VY, FieldSpec::f64(0.0))
            .field(VZ, FieldSpec::f64(0.0))
    };

    let hydro_thermal_sys = hydro_thermal_system(Arc::clone(&space), params);
    let quinlan_sys = free_agent_system(QUINLAN, Arc::clone(&space), params.river_flow, true);
    let wildlife_sys = free_agent_system(WILDLIFE, Arc::clone(&space), params.river_flow, false);
    let monorail_sys = monorail_pod_system(Arc::clone(&space));
    let crew_sys = crew_surveillance_system(Arc::clone(&space), params.surveillance);

    let space_dyn: Arc<dyn Space> = space.clone();
    let mut world = World::new(WorldSpec {
        space: space_dyn,
        seed,
        kinds: vec![
            patch_kind,
            agent_spec(QUINLAN, 1.0),
            agent_spec(WILDLIFE, 0.8),
            agent_spec(MONORAIL, 1.3),
            agent_spec(CREW, 1.1),
        ],
        systems: vec![hydro_thermal_sys, quinlan_sys, wildlife_sys, monorail_sys, crew_sys],
    })?;

    let mut scatter = Rng::new(seed ^ INITIAL_SALT ^ 0x5151);
    spawn_interior_agents(&mut world, &space, QUINLAN, QUINLAN_INITIAL, 0, &mut scatter)?;
    spawn_interior_agents(&mut world, &space, WILDLIFE, WILDLIFE_INITIAL, 0, &mut scatter)?;
    spawn_interior_agents(&mut world, &space, MONORAIL, MONORAIL_INITIAL, 1, &mut scatter)?;
    spawn_interior_agents(&mut world, &space, CREW, CREW_INITIAL, 0, &mut scatter)?;

    Ok((space, world))
}

fn hydro_thermal_system(space: Arc<TopopolisSpace>, params: HeavensRiverParameters) -> SystemSpec {
    let eff_focus = params.effective_focus;
    let total_segs = params.segments;
    SystemSpec::synchronous("interior_physics", PATCH, move |mote| {
        let slot = mote.slot();
        let coord = space.decode(slot)?;
        let global_seg = global_segment_for_local(eff_focus, total_segs, coord.segment);
        let phase = day_phase(global_seg, mote.tick());
        mote.set(BAFFLE_LIGHT, phase)?;
        step_river_transport(mote, &space, slot, coord, params.river_flow)?;
        step_thermal_and_society(mote, &space, slot, coord, phase, params)
    })
}

fn step_river_transport(
    mote: &mut Pass<'_>,
    space: &TopopolisSpace,
    slot: u64,
    coord: TopopolisCoord,
    river_flow: f64,
) -> Result<()> {
    let diaphragm = mote.get(DIAPHRAGM)?;
    let water_here = mote.get(WATER)?;
    if coord.shell != 0 || water_here < QUANTUM {
        return Ok(());
    }
    let quad = space.river_quadrant(coord.circ);
    let dir = TopopolisSpace::river_direction(quad);
    let next_axial = if dir > 0 {
        (coord.axial + 1) % AXIAL_CELLS
    } else if coord.axial == 0 {
        AXIAL_CELLS - 1
    } else {
        coord.axial - 1
    };
    let next_seg = if dir > 0 && coord.axial + 1 == AXIAL_CELLS {
        (coord.segment + 1) % INTERIOR_SEGMENTS
    } else if dir < 0 && coord.axial == 0 {
        if coord.segment == 0 { INTERIOR_SEGMENTS - 1 } else { coord.segment - 1 }
    } else {
        coord.segment
    };
    let at_strait = coord.axial == 0 || coord.axial == AXIAL_CELLS - 1;
    let throttle = if at_strait { diaphragm } else { 1.0 };
    let advect = js::round((0.5 * river_flow * throttle) / QUANTUM) * QUANTUM;
    let advect = js::min(advect, water_here - QUANTUM);
    if advect >= QUANTUM {
        let target_down = space.cell_id(TopopolisCoord {
            segment: next_seg,
            axial: next_axial,
            circ: coord.circ,
            shell: 0,
        })?;
        mote.transfer(WATER, slot, target_down, advect)?;
    }
    if (coord.axial == 3 || coord.axial == 4) && water_here >= QUANTUM * 2.0 {
        let side_circ = (coord.circ + 4) % CIRC_CELLS;
        let side_cell = space.cell_id(TopopolisCoord {
            segment: coord.segment,
            axial: coord.axial,
            circ: side_circ,
            shell: 0,
        })?;
        mote.transfer(WATER, slot, side_cell, QUANTUM)?;
    }
    Ok(())
}

fn step_thermal_and_society(
    mote: &mut Pass<'_>,
    space: &TopopolisSpace,
    slot: u64,
    coord: TopopolisCoord,
    phase: f64,
    params: HeavensRiverParameters,
) -> Result<()> {
    let heat_here = mote.get(HEAT)?;
    let next_shell = match coord.shell {
        2 if phase > 0.5 => 0,
        0 => 1,
        _ => 2,
    };
    if heat_here > 64.0 && next_shell != coord.shell {
        let target_rad = space.cell_id(TopopolisCoord {
            segment: coord.segment,
            axial: coord.axial,
            circ: coord.circ,
            shell: next_shell,
        })?;
        mote.transfer(HEAT, slot, target_rad, QUANTUM * 4.0)?;
    }
    let neighbor_seg = (coord.segment + 1) % INTERIOR_SEGMENTS;
    let neighbor_cell = space.cell_id(TopopolisCoord {
        segment: neighbor_seg,
        axial: coord.axial,
        circ: coord.circ,
        shell: coord.shell,
    })?;
    let thermal_grad = mote.get(HEAT)? - mote.read(PATCH, neighbor_cell, HEAT)?;
    let dir_sign = if phase > 0.5 { 1.0 } else { -1.0 };
    let grad_boost = thermal_grad.abs() * 0.125;
    let wind_val = dir_sign * params.storm_intensity * (0.5 + grad_boost);
    mote.set(WIND, wind_val)?;

    let prev_erosion = mote.get(EROSION)?;
    let erode_gain = params.river_flow * 0.005;
    let surv_drag = params.surveillance * 0.2;
    let maint = 0.01 * (1.0 - surv_drag);
    let mended = maint * prev_erosion;
    let next_erosion = js::min(1.0, js::max(0.0, prev_erosion + erode_gain - mended));
    mote.set(EROSION, next_erosion)?;
    let elev = mote.get(ELEVATION)?;
    let sculpted = interior_baseline_elevation(coord);
    let elev_relax = (sculpted - elev) * 0.125;
    let elev_scour = next_erosion * 0.01;
    mote.set(ELEVATION, js::max(0.25, elev + elev_relax - elev_scour))?;

    let prev_tech = mote.get(TECH)?;
    let prev_surv = mote.get(SURVEILLANCE)?;
    let tech_gain = params.tech_drift * 0.015;
    let tech_suppress = prev_surv * params.surveillance * 0.012;
    let tech_delta = tech_gain - tech_suppress;
    mote.set(TECH, js::min(1.0, js::max(0.0, prev_tech + tech_delta)))?;
    let surv_decay = prev_surv * 0.94;
    let surv_floor = params.surveillance * 0.06;
    let surv_react = prev_tech * 0.03;
    mote.set(SURVEILLANCE, js::min(1.0, js::max(0.0, surv_decay + surv_floor + surv_react)))
}

fn spawn_interior_agents(
    world: &mut World,
    space: &TopopolisSpace,
    kind: &str,
    count: usize,
    shell: u32,
    rng: &mut Rng,
) -> Result<()> {
    for i in 0..count {
        let seg = js::usize_to_cell(i)? % INTERIOR_SEGMENTS;
        let axial = rng.next_int(AXIAL_CELLS)?;
        let circ = rng.next_int(CIRC_CELLS)?;
        let cell = space.cell_id(TopopolisCoord { segment: seg, axial, circ, shell })?;
        let pos = space.centre_of(cell)?;
        let role_val = js::usize_to_f64(i % 3);
        world.spawn(kind, &SpawnInit::at(pos).with(ROLE, role_val))?;
    }
    Ok(())
}

fn free_agent_system(
    kind: &'static str,
    space: Arc<TopopolisSpace>,
    river_flow: f64,
    is_quinlan: bool,
) -> SystemSpec {
    SystemSpec::sequential(format!("{kind}_move"), kind, move |mote| {
        let Some(cell) = mote.cell()? else {
            return Ok(());
        };
        let coord = space.decode(cell)?;
        let quad = space.river_quadrant(coord.circ);
        let river_dir = TopopolisSpace::river_direction(quad);
        let axial_next = if river_dir >= 0 {
            (coord.axial + 1) % AXIAL_CELLS
        } else if coord.axial == 0 {
            AXIAL_CELLS - 1
        } else {
            coord.axial - 1
        };
        let draw_left = mote.rng().next_float();
        let draw_right = mote.rng().next_float();
        let circ_next = if draw_left < 0.25 {
            (coord.circ + 1) % CIRC_CELLS
        } else if draw_right < 0.25 {
            if coord.circ == 0 { CIRC_CELLS - 1 } else { coord.circ - 1 }
        } else {
            coord.circ
        };
        let next_coord =
            TopopolisCoord { segment: coord.segment, axial: axial_next, circ: circ_next, shell: 0 };
        let target_cell = space.cell_id(next_coord)?;
        let old_pos = mote.position()?;
        let target_pos = space.centre_of(target_cell)?;
        let scale = 0.25 * js::min(river_flow, 1.5);
        if let ([ox, oy, oz], [tx, ty, tz]) = (old_pos.as_slice(), target_pos.as_slice()) {
            let dx = (*tx - *ox) * scale;
            let dy = (*ty - *oy) * scale;
            let dz = (*tz - *oz) * scale;
            let nx = *ox + dx;
            let ny = *oy + dy;
            let nz = *oz + dz;
            mote.move_to(&[nx, ny, nz])?;
            mote.set(VX, nx - *ox)?;
            mote.set(VY, ny - *oy)?;
            mote.set(VZ, nz - *oz)?;
        }
        if is_quinlan {
            let local_tech = mote.read(PATCH, cell, TECH)?;
            let local_surv = mote.read(PATCH, cell, SURVEILLANCE)?;
            let state = if local_tech > 0.45 && local_surv < 0.7 { 1.0 } else { 0.0 };
            mote.set(STATE_FIELD, state)?;
        }
        Ok(())
    })
}

fn monorail_pod_system(space: Arc<TopopolisSpace>) -> SystemSpec {
    SystemSpec::sequential("monorail_transit", MONORAIL, move |mote| {
        let Some(cell) = mote.cell()? else {
            return Ok(());
        };
        let coord = space.decode(cell)?;
        let next_seg = (coord.segment + 1) % INTERIOR_SEGMENTS;
        let target = space.cell_id(TopopolisCoord {
            segment: next_seg,
            axial: (coord.axial + 2) % AXIAL_CELLS,
            circ: (coord.circ / 4) * 4,
            shell: 1,
        })?;
        let old_pos = mote.position()?;
        let next_pos = space.centre_of(target)?;
        if let ([ox, oy, oz], [tx, ty, tz]) = (old_pos.as_slice(), next_pos.as_slice()) {
            mote.move_to(&next_pos)?;
            mote.set(VX, *tx - *ox)?;
            mote.set(VY, *ty - *oy)?;
            mote.set(VZ, *tz - *oz)?;
        }
        mote.set(STATE_FIELD, 1.0)?;
        Ok(())
    })
}

fn crew_surveillance_system(space: Arc<TopopolisSpace>, surveillance: f64) -> SystemSpec {
    SystemSpec::sequential("crew_patrol", CREW, move |mote| {
        let Some(cell) = mote.cell()? else {
            return Ok(());
        };
        let coord = space.decode(cell)?;
        let theta =
            TAU * js::u64_to_f64(mote.tick() + mote.slot()) / js::u64_to_f64(u64::from(CIRC_CELLS));
        let step_c = u32::from(cos(theta)?.abs() >= 0.5);
        let next_circ = (coord.circ + step_c) % CIRC_CELLS;
        let next_axial = (coord.axial + 1) % AXIAL_CELLS;
        let target = space.cell_id(TopopolisCoord {
            segment: coord.segment,
            axial: next_axial,
            circ: next_circ,
            shell: 0,
        })?;
        let old_pos = mote.position()?;
        let next_pos = space.centre_of(target)?;
        let surv_speed = surveillance * 0.25;
        let speed = 0.35 + surv_speed;
        if let ([ox, oy, oz], [tx, ty, tz]) = (old_pos.as_slice(), next_pos.as_slice()) {
            let dx = (*tx - *ox) * speed;
            let dy = (*ty - *oy) * speed;
            let dz = (*tz - *oz) * speed;
            let nx = *ox + dx;
            let ny = *oy + dy;
            let nz = *oz + dz;
            let drift_angle = sin(theta)? * 0.01;
            mote.move_to(&[nx + drift_angle, ny - drift_angle, nz])?;
            mote.set(VX, nx - *ox)?;
            mote.set(VY, ny - *oy)?;
            mote.set(VZ, nz - *oz)?;
        }
        let local_tech = mote.read(PATCH, target, TECH)?;
        mote.set(STATE_FIELD, if local_tech > 0.4 { 1.0 } else { 0.0 })?;
        Ok(())
    })
}

/// Resolves global segment index on the closed loop from a Tier 2 local segment `[0, 1, 2]`.
#[must_use]
pub const fn global_segment_for_local(focus: u64, segments: u64, local: u64) -> u64 {
    if local == 0 {
        if focus == 0 { segments - 1 } else { focus - 1 }
    } else if local == 1 {
        focus
    } else {
        (focus + 1) % segments
    }
}
