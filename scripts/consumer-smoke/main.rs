//! The model scripts/consumer-smoke.sh builds against the crate from a clean project, and a registered model it runs; packages/motes-wasm/test/smoke-model.ts and crates/motes-py/tests/smoke_model.py build the same world and run the same model, so all print the same two digests.

use motes::cubic::{Axis, CubicLattice, Neighbourhood};
use motes::model::{evaluate_model, model_by_id};
use motes::search::parameter::Values;
use motes::{FieldSpec, KindSpec, SpawnInit, SystemSpec, World, WorldSpec};
use std::sync::Arc;

fn main() -> motes::Result<()> {
    let space =
        Arc::new(CubicLattice::new(&[Axis::wrapped(8), Axis::wrapped(8)], Neighbourhood::Moore)?);
    let spread = SystemSpec::synchronous("spread", "cell", |mote| {
        let share = mote.get("heat")? / 8.0;
        let slot = mote.slot();
        for neighbour in mote.space().neighbours(slot).to_vec() {
            mote.transfer("heat", slot, neighbour, share)?;
        }
        Ok(())
    });
    let walk = SystemSpec::sequential("walk", "walker", |mote| {
        let position = mote.position()?;
        let x = position.first().copied().unwrap_or(0.0);
        let y = position.get(1).copied().unwrap_or(0.0);
        let step_x = f64::from(mote.rng().next_int(3)?);
        let step_y = f64::from(mote.rng().next_int(3)?);
        mote.move_to(&[x + step_x - 1.0, y + step_y - 1.0])?;
        let steps = mote.get("steps")?;
        mote.set("steps", steps + 1.0)
    });
    let mut world = World::new(WorldSpec {
        space,
        seed: 42,
        kinds: vec![
            KindSpec::anchored("cell").field("heat", FieldSpec::f64(0.0).conserved(0.0625)),
            KindSpec::free("walker").field("steps", FieldSpec::i32(0.0)),
        ],
        systems: vec![spread, walk],
    })?;
    world.write("cell", 0, "heat", 100.0)?;
    for index in 0..4_u32 {
        let at = f64::from(index);
        world.spawn("walker", &SpawnInit::at([at, at + at]))?;
    }
    world.run(20)?;
    let metrics =
        evaluate_model(&model_by_id("life")?, &Values::new().with("size", 16.0), 1, 10)?;
    let bits: Vec<u8> = metrics.values().flat_map(|value| value.to_le_bytes()).collect();
    println!("{} {}", fnv1a(&world.serialise()?), fnv1a(&bits));
    Ok(())
}

/// The 64-bit FNV-1a hash of some bytes, in 16 hex digits.
fn fnv1a(bytes: &[u8]) -> String {
    let mut digest: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in bytes {
        digest = (digest ^ u64::from(*byte)).wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{digest:016x}")
}
