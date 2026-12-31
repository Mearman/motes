//! Unit tests for the multi-scale Eta Leporis / Heaven's River model.

use super::*;
use crate::model::heavens_river::constants::{HEAT, PATCH, WATER};
use crate::model::testing::{TestResult, metric, resumes_instance_identically, seeds};
use crate::model::{AgentData, evaluate_model, instantiate};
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
        let frame = inst.segment_frame(seg, WATER, None)?;
        assert!(frame.is_some());
        let val = inst.segment_cell_value(seg, HEAT, 0, None)?;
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

#[test]
fn a_crackdown_holds_the_resistance_down_and_never_wipes_it_out() -> TestResult {
    // Technology between the level that feeds the resistance and full: the contest settles inside its range from both ends, whatever the resistance starts at.
    let model = heavens_river()?;
    let chosen = small_ring().with("surveillance", 0.45).with("techDrift", 0.28);
    let mut settled = Vec::new();
    for start in [0.02, 0.98] {
        let mut instance = instantiate(&model, &chosen, 1)?;
        instance.tier_mut(1)?.write(SEGMENT, 180, RESISTANCE, start)?;
        instance.run(3000)?;
        let resistance = metric(&instance.metrics()?, "focus_resistance")?;
        assert!(resistance > 0.05 && resistance < 0.95, "from {start} to {resistance}");
        settled.push(resistance);
    }
    let [low, high] = settled.as_slice() else { return Err("two starts".into()) };
    assert!((low - high).abs() < 0.05, "{low} and {high}");
    Ok(())
}

#[test]
fn erosion_and_population_settle_inside_their_ranges() -> TestResult {
    // An open segment and the focus, whose patches wear on their own: both come to the same state from either end.
    let model = heavens_river()?;
    for segment in [10, 180] {
        let mut settled = Vec::new();
        for (worn, people) in [(0.02, 0.3), (0.98, 3.0)] {
            let mut instance = instantiate(&model, &small_ring(), 1)?;
            let ring = instance.tier_mut(1)?;
            ring.write(SEGMENT, segment, EROSION, worn)?;
            ring.write(SEGMENT, segment, POPULATION, people)?;
            instance.run(3000)?;
            let ring = instance.tier(1)?;
            let erosion = ring.read(SEGMENT, segment, EROSION)?;
            let population = ring.read(SEGMENT, segment, POPULATION)?;
            assert!(erosion > 0.1 && erosion < 0.9, "segment {segment}: erosion {erosion}");
            assert!(population > 0.5 && population < 2.0, "segment {segment}: {population}");
            settled.push((erosion, population));
        }
        let [(low, few), (high, many)] = settled.as_slice() else {
            return Err("two starts".into());
        };
        assert!((low - high).abs() < 0.05, "segment {segment}: erosion {low} and {high}");
        assert!((few - many).abs() < 0.05, "segment {segment}: population {few} and {many}");
    }
    Ok(())
}

#[test]
fn the_focus_window_keeps_its_river_and_heat_however_long_the_ring_runs() -> TestResult {
    // The focus window of this ring lies inside one stepped chunk with unstepped ones on both sides, so what it holds stays only if the chunk's flows close on themselves.
    let model = heavens_river()?;
    let chosen = Values::new().with("segments", 3600.0).with("focusSegment", 1800.0);
    let mut instance = instantiate(&model, &chosen, 1)?;
    let chunk = (1792_u64..1856).collect::<Vec<_>>();
    let held = |ring: &World, field: &str| -> Result<f64> {
        chunk.iter().try_fold(0.0, |sum, &segment| Ok(sum + ring.read(SEGMENT, segment, field)?))
    };
    let water = held(instance.tier(1)?, WATER)?;
    let heat = held(instance.tier(1)?, HEAT)?;
    instance.run(1500)?;
    let ring = instance.tier(1)?;
    assert_eq!(held(ring, WATER)?.to_bits(), water.to_bits());
    assert_eq!(held(ring, HEAT)?.to_bits(), heat.to_bits());
    for segment in 1796..=1804 {
        let level = ring.read(SEGMENT, segment, WATER)?;
        assert!(level > 1.0, "segment {segment} holds {level}");
    }
    Ok(())
}

/// The smallest ring, whose dock segments and focus window are woken from the start.
fn small_ring() -> Values {
    Values::new().with("segments", 360.0).with("focusSegment", 180.0)
}

#[test]
fn a_segment_outside_the_window_is_drawn_from_the_ring_as_it_stands() -> TestResult {
    let model = heavens_river()?;
    let mut inst = instantiate(&model, &small_ring(), 7)?;
    inst.run(12)?;
    let frame = inst.orbital_frame()?.ok_or("no orbital frame")?;
    // A dock's segment is a focus region of the ring's tier, so it steps although nothing simulates its interior.
    let awake = frame.dock_segments.get(1).copied().ok_or("no dock")?;
    let ring = inst.tier(1)?;
    for field in [TECH, ALERT, EROSION, POPULATION, RESISTANCE] {
        let live = ring.read(SEGMENT, awake, field)?;
        assert_ne!(live.to_bits(), ring_at_start(awake, field)?.to_bits(), "{field} never moved");
        // The first cell of a segment holds the ring's tech exactly, and the patches have none of the other fields.
        let drawn = inst.segment_cell_value(awake, field, 0, None)?;
        assert_eq!(drawn.to_bits(), live.to_bits(), "{field} is drawn as it was at the start");
    }
    Ok(())
}

#[test]
fn the_star_system_is_drawn_with_the_patrols_that_fly_in_it() -> TestResult {
    let model = heavens_river()?;
    let mut inst = instantiate(&model, &small_ring(), 7)?;
    inst.run(4)?;
    let frame = inst.orbital_frame()?.ok_or("no orbital frame")?;
    assert_eq!(frame.agents.len(), inst.agents.len(), "one entry for each agent layer");
    let mut flying = 0;
    for (index, drawn) in frame.agents.iter().enumerate() {
        if drawn.slots.is_empty() {
            continue;
        }
        flying += 1;
        assert_eq!(*drawn, inst.agent_data(index)?);
    }
    assert_eq!(flying, 1, "the ring's own motes are in its segments");
    Ok(())
}

fn ring_at_start(segment: u64, field: &str) -> Result<f64> {
    instantiate(&heavens_river()?, &small_ring(), 7)?.tier(1)?.read(SEGMENT, segment, field)
}

#[test]
fn a_segment_in_the_window_holds_its_own_motes_and_no_other_segments() -> TestResult {
    let model = heavens_river()?;
    let mut inst = instantiate(&model, &small_ring(), 7)?;
    inst.run(4)?;
    let frames = [179_u64, 180, 181]
        .into_iter()
        .map(|segment| {
            inst.segment_frame(segment, WATER, None)?
                .ok_or_else(|| Error::NotAllowed("no frame".to_owned()))
        })
        .collect::<Result<Vec<_>>>()?;
    let interior = inst.tier(2)?;
    for (index, layer) in inst.agents.iter().enumerate() {
        if interior.is_anchored(&layer.kind).is_err() {
            assert!(
                frames.iter().all(|frame| frame.agents.get(index) == Some(&AgentData::default()))
            );
            continue;
        }
        let mut drawn = Vec::new();
        for frame in &frames {
            let motes = frame.agents.get(index).ok_or("no agent layer")?;
            assert!(!motes.slots.is_empty(), "no {} in a segment", layer.kind);
            drawn.extend(motes.slots.iter().copied());
        }
        drawn.sort_unstable();
        assert_eq!(drawn, interior.living_slots(&layer.kind)?);
    }
    Ok(())
}
