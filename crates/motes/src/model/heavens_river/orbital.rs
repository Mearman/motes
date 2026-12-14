//! Tier 0 orbital Eta Leporis star system: star, 6 planets (incl. dead Quin & 3 outer gas giants), 360 macro topopolis sectors, 9 Spin Transfer docks, Boojum patrols, and closed conserved thermal ledger.

use crate::error::Result;
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::math::{atan2, cos, hypot, sin};
use crate::model::heavens_river::constants::{
    ALERT, BODY, BOOJUM, DOCK_START, HEAT, INITIAL_SALT, IR_SIGNATURE, MACRO_SECTORS, POPULATION,
    QUANTUM, QUIN_CELL, RESISTANCE, SCALE_FIELD, SECTOR_START, STAR_CELL, STATE_FIELD,
    STATION_KEEPING, VX, VY, VZ,
};
use crate::orbital::{OrbitalBodyKind, OrbitalBodySpec, OrbitalSystemSpace};
use crate::rng::Rng;
use crate::topology::Space;
use crate::topopolis::{
    CH_COMMS, CH_SPIN_TRANSFER, DEFAULT_SECONDS_PER_TICK, DOCK_COUNT, TopopolisSpace,
};
use crate::world::{Signal, SpawnInit, SystemSpec, World, WorldSpec};
use std::sync::Arc;

/// Baseline heat held by Eta Leporis at tick 0 (quantum-aligned).
const STAR_HEAT_INIT: f64 = 16_384.0;
/// Baseline heat per planet, sector, or dock at tick 0.
const BODY_HEAT_INIT: f64 = 64.0;
/// Quantised radiation packet sent outward each tick.
const RAD_QUANTUM: f64 = 0.25;
/// Precession angular rate for macro topopolis ring.
const RING_OMEGA: f64 = 0.0005;

/// Signal payload channel marker for orbital Boojum alerts.
pub const SIG_ALERT: f64 = 1.0;

/// Builds Tier 0 space and initial world at tick 0 with exact conserved `heat` ledger.
///
/// # Errors
///
/// Returns validation or world construction errors.
pub fn build_orbital_tier(
    macro_topo: &TopopolisSpace,
    seed: u32,
    surveillance: f64,
) -> Result<(Arc<OrbitalSystemSpace>, World)> {
    let bodies = build_orbital_bodies(macro_topo)?;
    let orbital_space =
        Arc::new(OrbitalSystemSpace::new("Eta Leporis", bodies, DEFAULT_SECONDS_PER_TICK)?);
    let cell_count = orbital_space.cell_count();

    let body_kind = KindSpec::anchored(BODY)
        .field(HEAT, FieldSpec::f64(BODY_HEAT_INIT).conserved(QUANTUM))
        .field(IR_SIGNATURE, FieldSpec::f64(0.125))
        .field(STATION_KEEPING, FieldSpec::f64(1.0))
        .field(ALERT, FieldSpec::f64(surveillance * 0.25))
        .field(POPULATION, FieldSpec::f64(0.0))
        .field(RESISTANCE, FieldSpec::f64(0.05));

    let boojum_kind = KindSpec::free(BOOJUM)
        .field(STATE_FIELD, FieldSpec::u8(0.0))
        .field(SCALE_FIELD, FieldSpec::f64(1.0))
        .field(VX, FieldSpec::f64(0.0))
        .field(VY, FieldSpec::f64(0.0))
        .field(VZ, FieldSpec::f64(0.0));

    let thermal_sys = orbital_thermal_system(Arc::clone(&orbital_space));
    let boojum_sys = boojum_patrol_system(Arc::clone(&orbital_space));

    let space_dyn: Arc<dyn Space> = orbital_space.clone();
    let mut world = World::new(WorldSpec {
        space: space_dyn,
        seed,
        kinds: vec![body_kind, boojum_kind],
        systems: vec![thermal_sys, boojum_sys],
    })?;

    world.write(BODY, STAR_CELL, HEAT, STAR_HEAT_INIT)?;
    for cell in 1..cell_count {
        let base_pop = if cell >= js::usize_to_cell(SECTOR_START)? { 1.0 } else { 0.0 };
        world.write(BODY, cell, POPULATION, base_pop)?;
    }

    let mut scatter = Rng::new(seed ^ INITIAL_SALT);
    for dock in 0..DOCK_COUNT {
        let dock_cell = js::usize_to_cell(DOCK_START)? + u64::from(dock);
        let [px, py, pz] = orbital_space.position_at_tick(dock_cell, 0)?;
        let jitter = (scatter.next_float() - 0.5) * 0.02;
        world.spawn(
            BOOJUM,
            &SpawnInit::at(vec![px + jitter, py - jitter, pz]).with(SCALE_FIELD, 1.0),
        )?;
    }

    Ok((orbital_space, world))
}

fn build_orbital_bodies(macro_topo: &TopopolisSpace) -> Result<Vec<OrbitalBodySpec>> {
    let mut bodies = vec![
        OrbitalBodySpec {
            name: "Eta Leporis".to_owned(),
            body_kind: OrbitalBodyKind::Star,
            semi_major_au: 0.0,
            initial_angle_rad: 0.0,
            angular_velocity_rad_per_tick: 0.0,
            z_au: 0.0,
        },
        OrbitalBodySpec {
            name: "Scorched Inner".to_owned(),
            body_kind: OrbitalBodyKind::Rocky,
            semi_major_au: 0.42,
            initial_angle_rad: 0.35,
            angular_velocity_rad_per_tick: 0.021,
            z_au: 0.0,
        },
        OrbitalBodySpec {
            name: "Quin".to_owned(),
            body_kind: OrbitalBodyKind::RockyDead,
            semi_major_au: 0.74,
            initial_angle_rad: 1.45,
            angular_velocity_rad_per_tick: 0.0095,
            z_au: 0.0,
        },
        OrbitalBodySpec {
            name: "Mined Gap".to_owned(),
            body_kind: OrbitalBodyKind::RockyMined,
            semi_major_au: 1.28,
            initial_angle_rad: 3.1,
            angular_velocity_rad_per_tick: 0.0042,
            z_au: 0.0,
        },
        OrbitalBodySpec {
            name: "Outer Giant I".to_owned(),
            body_kind: OrbitalBodyKind::GasGiant,
            semi_major_au: 3.1,
            initial_angle_rad: 0.85,
            angular_velocity_rad_per_tick: 0.0018,
            z_au: 0.0,
        },
        OrbitalBodySpec {
            name: "Outer Giant II".to_owned(),
            body_kind: OrbitalBodyKind::GasGiant,
            semi_major_au: 5.8,
            initial_angle_rad: 2.6,
            angular_velocity_rad_per_tick: 0.0009,
            z_au: 0.0,
        },
        OrbitalBodySpec {
            name: "Outer Giant III".to_owned(),
            body_kind: OrbitalBodyKind::GasGiant,
            semi_major_au: 9.4,
            initial_angle_rad: 4.9,
            angular_velocity_rad_per_tick: 0.0004,
            z_au: 0.0,
        },
    ];

    let total_segments = macro_topo.spec().segments;
    for sec in 0..MACRO_SECTORS {
        let s_pos = (js::usize_to_f64(sec) + 0.5) * js::u64_to_f64(total_segments)
            / js::usize_to_f64(MACRO_SECTORS);
        let [x, y, z] = macro_topo.centerline_au(s_pos)?;
        let r = hypot(x, y);
        let angle = atan2(y, x);
        bodies.push(OrbitalBodySpec {
            name: format!("Sector {sec}"),
            body_kind: OrbitalBodyKind::TopopolisSector,
            semi_major_au: r,
            initial_angle_rad: angle,
            angular_velocity_rad_per_tick: RING_OMEGA,
            z_au: z,
        });
    }

    for dock in 0..DOCK_COUNT {
        let dock_seg = macro_topo.dock_segment(dock);
        let [x, y, z] = macro_topo.centerline_au(js::u64_to_f64(dock_seg) + 0.5)?;
        let r = hypot(x, y);
        let angle = atan2(y, x);
        bodies.push(OrbitalBodySpec {
            name: format!("Space Dock {}", dock + 1),
            body_kind: OrbitalBodyKind::SpaceDock,
            semi_major_au: r,
            initial_angle_rad: angle,
            angular_velocity_rad_per_tick: RING_OMEGA,
            z_au: z,
        });
    }
    Ok(bodies)
}

fn orbital_thermal_system(orbital_space: Arc<OrbitalSystemSpace>) -> SystemSpec {
    SystemSpec::synchronous("orbital_thermal", BODY, move |mote| {
        let slot = mote.slot();
        if slot == STAR_CELL {
            let target_sector = js::usize_to_cell(SECTOR_START)?
                + (mote.tick() % js::usize_to_cell(MACRO_SECTORS)?);
            mote.transfer(HEAT, STAR_CELL, target_sector, RAD_QUANTUM)?;
            mote.transfer(HEAT, STAR_CELL, QUIN_CELL, RAD_QUANTUM)?;
            return Ok(());
        }
        let heat = mote.get(HEAT)?;
        if heat > BODY_HEAT_INIT {
            mote.transfer(HEAT, slot, STAR_CELL, RAD_QUANTUM)?;
        }
        let received: f64 = mote
            .signals_here()?
            .iter()
            .map(|sig| {
                let [val, ..] = sig.payload;
                val
            })
            .sum();
        let sig_sum = received * 0.15;
        let decay = mote.get(ALERT)? * 0.95;
        let next_alert = js::min(1.0, js::max(0.0, decay + sig_sum));
        mote.set(ALERT, next_alert)?;
        let ir_offset = (heat - BODY_HEAT_INIT).abs() * 0.05;
        let ir_alert = next_alert * 0.2;
        let ir = js::min(1.0, 0.1 + ir_offset + ir_alert);
        mote.set(IR_SIGNATURE, ir)?;
        let penalty = next_alert * 0.125;
        let drift_keep = js::max(0.5, 1.0 - penalty);
        mote.set(STATION_KEEPING, drift_keep)?;

        let dock_base = js::usize_to_cell(DOCK_START)?;
        if slot >= dock_base && mote.tick().is_multiple_of(12) {
            let offset = (slot - dock_base + 1) % u64::from(DOCK_COUNT);
            let relay_dock = dock_base + offset;
            let travel_ticks = orbital_space.light_delay_ticks(slot, relay_dock, mote.tick())?;
            mote.emit(Signal {
                deliver_tick: mote.tick() + u64::from(travel_ticks),
                source: slot,
                target: relay_dock,
                channel: CH_COMMS,
                kind: 1,
                payload: [next_alert * SIG_ALERT, 0.0, 0.0, 0.0],
            })?;
        }
        Ok(())
    })
}

fn boojum_patrol_system(orbital_space: Arc<OrbitalSystemSpace>) -> SystemSpec {
    SystemSpec::sequential("boojum_patrol", BOOJUM, move |mote| {
        let tick = mote.tick();
        let angle_idx = mote.slot() + tick;
        let dock_target = js::usize_to_cell(DOCK_START)? + (angle_idx % u64::from(DOCK_COUNT));
        let [dx, dy, dz] = orbital_space.position_at_tick(dock_target, tick)?;
        let [px, py, pz] = match mote.position()?.as_slice() {
            [x, y, z] => [*x, *y, *z],
            _ => [dx, dy, dz],
        };
        let step_x = (dx - px) * 0.0625;
        let step_y = (dy - py) * 0.0625;
        let step_z = (dz - pz) * 0.0625;
        let theta = js::u64_to_f64(tick % 60) * 0.1;
        let patrol_off_x = cos(theta)? * 0.015;
        let patrol_off_y = sin(theta)? * 0.015;
        let nx = px + step_x + patrol_off_x;
        let ny = py + step_y + patrol_off_y;
        let nz = pz + step_z;
        mote.move_to(&[nx, ny, nz])?;
        mote.set(VX, nx - px)?;
        mote.set(VY, ny - py)?;
        mote.set(VZ, nz - pz)?;
        let local_alert = mote.read(BODY, dock_target, ALERT)?;
        mote.set(STATE_FIELD, if local_alert > 0.45 { 1.0 } else { 0.0 })?;
        if local_alert > 0.5 && tick.is_multiple_of(8) {
            let delay = orbital_space.light_delay_ticks(QUIN_CELL, dock_target, tick)?;
            let _ = CH_SPIN_TRANSFER;
            mote.emit(Signal {
                deliver_tick: tick + u64::from(delay),
                source: QUIN_CELL,
                target: dock_target,
                channel: CH_COMMS,
                kind: 2,
                payload: [local_alert, 0.0, 0.0, 0.0],
            })?;
        }
        Ok(())
    })
}
