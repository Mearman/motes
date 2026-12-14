//! Unit tests for the multi-scale Eta Leporis / Heaven's River model.

use super::*;
use crate::model::heavens_river::constants::{HEAT, PATCH, WATER};
use crate::model::testing::{TestResult, metric, resumes_instance_identically, seeds};
use crate::model::{evaluate_model, instantiate};
use crate::search::parameter::Values;

#[test]
fn canonical_1_8m_model_runs_conserves_ledgers_and_is_observation_invariant() -> TestResult {
    let model = heavens_river()?;
    let chosen = Values::new().with("segments", 1_800_000.0).with("focusSegment", 900_000.0);
    let seed = seeds(1).next().ok_or("missing seed")?;
    let mut inst = instantiate(&model, &chosen, seed)?;
    let m0 = inst.metrics()?;
    let init_orbital_heat = metric(&m0, "orbital_heat")?;
    let init_patch_water = metric(&m0, "patch_water")?;
    let init_patch_heat = metric(&m0, "patch_heat")?;

    inst.run(12)?;
    let before = inst.serialise()?;
    let orbital = inst.orbital_frame()?;
    assert!(orbital.is_some());
    for seg in [0_u64, 1, 299_999, 899_999, 900_000, 900_001, 1_799_999] {
        let frame = inst.segment_frame(seg, WATER)?;
        assert!(frame.is_some());
        let val = inst.segment_cell_value(seg, HEAT, 0)?;
        assert!(val.is_finite());
    }
    let after = inst.serialise()?;
    assert_eq!(before, after, "pure view projections must never mutate state");

    let m1 = inst.metrics()?;
    assert_eq!(metric(&m1, "orbital_heat")?.to_bits(), init_orbital_heat.to_bits());
    assert_eq!(metric(&m1, "patch_water")?.to_bits(), init_patch_water.to_bits());
    assert_eq!(metric(&m1, "patch_heat")?.to_bits(), init_patch_heat.to_bits());
    let active_segments = metric(&m1, "active_segments")?;
    assert!(active_segments <= 200.0, "expected sparse active scoping, got {active_segments}");
    Ok(())
}

#[test]
fn resumes_from_mota_snapshot_identically_to_uninterrupted_run() -> TestResult {
    let model = heavens_river()?;
    let chosen = Values::new().with("segments", 1_800_000.0).with("focusSegment", 900_000.0);
    let mut s = seeds(2);
    let _first = s.next().ok_or("missing first seed")?;
    let second = s.next().ok_or("missing second seed")?;
    assert!(resumes_instance_identically(&model, &chosen, second, 16, 8)?);
    Ok(())
}

#[test]
fn repeats_deterministically_for_a_seed_and_varies_between_seeds() -> TestResult {
    let model = heavens_river()?;
    let chosen = Values::new().with("segments", 3600.0).with("focusSegment", 1800.0);
    let mut s = seeds(2);
    let seed_a = s.next().ok_or("missing first seed")?;
    let seed_b = s.next().ok_or("missing second seed")?;
    let a = evaluate_model(&model, &chosen, seed_a, 10)?;
    let b = evaluate_model(&model, &chosen, seed_a, 10)?;
    assert_eq!(a, b);
    let mut inst_a = instantiate(&model, &chosen, seed_a)?;
    let mut inst_b = instantiate(&model, &chosen, seed_a)?;
    let mut inst_c = instantiate(&model, &chosen, seed_b)?;
    inst_a.run(10)?;
    inst_b.run(10)?;
    inst_c.run(10)?;
    assert_eq!(inst_a.serialise()?, inst_b.serialise()?);
    assert_ne!(inst_a.serialise()?, inst_c.serialise()?);
    let _ = (PATCH, WATER, HEAT);
    Ok(())
}
