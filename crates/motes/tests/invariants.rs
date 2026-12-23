//! Physical, topological, conservation, memory-bound, and determinism invariants across v3 core spaces and shipped models.

use motes::cubic::{Axis, CubicLattice, Neighbourhood};
use motes::math::hypot;
use motes::model::{instantiate, models};
use motes::search::parameter::{ParameterSpec, ParameterValue, Values};
use motes::topopolis::{
    CH_COMMS, CH_MONORAIL, CH_RIVER, DEFAULT_SECONDS_PER_TICK, DOCK_COUNT, SECONDS_PER_AU,
    TopopolisCoord, TopopolisSpace, TopopolisSpec,
};
use motes::{
    FieldSpec, GeneratorSpec, KindSpec, Result, Signal, Space, SystemSpec, UpdateMode, World,
    WorldSpec, js,
};
use std::collections::BTreeSet;
use std::sync::Arc;

#[test]
fn sparse_and_dense_anchored_simulations_are_bit_identical() -> Result<()> {
    let build = |sparse: bool| -> Result<World> {
        let space = Arc::new(CubicLattice::new(
            &[Axis::wrapped(8), Axis::wrapped(8)],
            Neighbourhood::VonNeumann,
        )?);
        let generator =
            GeneratorSpec::new(13, 8, |cell, _, _| Ok(js::u64_to_f64((cell % 7) + 2) * 0.5));
        let kind =
            if sparse { KindSpec::anchored_sparse("tile", 8) } else { KindSpec::anchored("tile") }
                .field("energy", FieldSpec::f64(0.0).conserved(0.125).generated(generator))
                .field("tag", FieldSpec::i32(0.0));
        let diffuse = SystemSpec::synchronous("diffuse", "tile", |mote| {
            let slot = mote.slot();
            let amt = mote.get("energy")? / 8.0;
            for n in mote.space().neighbours(slot)? {
                mote.transfer("energy", slot, n, amt)?;
            }
            let draw = mote.rng().next_int(4)?;
            mote.set("tag", f64::from(draw))
        });
        World::new(WorldSpec { space, seed: 7, kinds: vec![kind], systems: vec![diffuse] })
    };
    let mut dense = build(false)?;
    let mut sparse = build(true)?;
    dense.run(12)?;
    sparse.run(12)?;
    for cell in 0..64 {
        assert_eq!(
            dense.read("tile", cell, "energy")?.to_bits(),
            sparse.read("tile", cell, "energy")?.to_bits()
        );
        assert_eq!(
            dense.read("tile", cell, "tag")?.to_bits(),
            sparse.read("tile", cell, "tag")?.to_bits()
        );
    }
    assert_eq!(
        dense.total("tile", "energy")?.to_bits(),
        sparse.materialised_total("tile", "energy")?.to_bits()
    );
    Ok(())
}

#[test]
fn observation_invariance_holds_under_heavy_sparse_reads() -> Result<()> {
    let space = Arc::new(TopopolisSpace::new(TopopolisSpec::canonical_macro())?);
    let seg = KindSpec::anchored_sparse("segment", 64).field(
        "heat",
        FieldSpec::f64(0.0).conserved(0.0625).generated(GeneratorSpec::new(
            55,
            64,
            |cell, _, _| {
                let offset = js::u64_to_f64(cell % 29) * 0.25;
                Ok(273.0 + offset)
            },
        )),
    );
    let act = SystemSpec::active("transfer_local", "segment", UpdateMode::Synchronous, 1, |mote| {
        let slot = mote.slot();
        let next = (slot + 1) % 1_800_000;
        mote.transfer("heat", slot, next, 0.25)
    });
    let mut world =
        World::new(WorldSpec { space, seed: 11, kinds: vec![seg], systems: vec![act] })?;
    world.add_focus(0, 900_000, 2)?;
    world.run(5)?;
    let before = world.serialise()?;
    let chunks_before = world.materialised_chunk_count("segment")?;
    for probe in [0, 1, 17_777, 500_001, 1_234_567, 1_799_999] {
        let v = world.read("segment", probe, "heat")?;
        assert!(v >= 273.0);
    }
    assert_eq!(world.materialised_chunk_count("segment")?, chunks_before);
    assert_eq!(world.serialise()?, before);
    Ok(())
}

#[test]
fn pause_resume_equality_holds_for_all_shipped_models() -> Result<()> {
    let all = models()?;
    assert_eq!(all.len(), 36);
    for model in &all {
        let mut straight = instantiate(model, &Values::new(), 1)?;
        straight.run(6)?;
        let expected = straight.serialise()?;
        let _metrics = straight.metrics()?;
        let _orbital = straight.orbital_frame()?;
        if model.id == "heavens-river" {
            let _seg = straight.segment_frame(0, "water", None)?;
        }
        assert_eq!(
            straight.serialise()?,
            expected,
            "model {} mutated snapshot during read/projection",
            model.id
        );

        let mut paused = instantiate(model, &Values::new(), 1)?;
        paused.run(3)?;
        let bytes = paused.serialise()?;
        let mut resumed = instantiate(model, &Values::new(), 1)?;
        resumed.load(&bytes)?;
        resumed.run(3)?;
        assert_eq!(
            (resumed.tick(), resumed.serialise()?),
            (straight.tick(), expected),
            "model {} failed pause/resume identity",
            model.id
        );
    }
    Ok(())
}

/// The ticks each model runs at a parameter's bound: a failure of the rules shows on the first tick that applies them, and a few more reach what the first tick leaves behind.
const BOUND_TICKS: u64 = 3;

/// The values of a parameter a model must run at: a number's declared minimum and maximum, or every choice.
fn bounds(spec: &ParameterSpec) -> Vec<ParameterValue> {
    match spec {
        ParameterSpec::Real { min, max, .. } | ParameterSpec::Integer { min, max, .. } => {
            vec![ParameterValue::from(*min), ParameterValue::from(*max)]
        }
        ParameterSpec::Choice { choices } => choices.clone(),
    }
}

#[test]
fn every_shipped_model_runs_at_each_bound_and_choice_of_its_parameters() -> Result<()> {
    for model in &models()? {
        for (name, spec) in model.parameters.iter() {
            for value in bounds(spec) {
                let chosen = Values::new().with(name, value.clone());
                let ran = instantiate(model, &chosen, 1).and_then(|mut instance| {
                    instance.run(BOUND_TICKS)?;
                    instance.metrics()
                });
                assert!(ran.is_ok(), "{} with {name} = {value:?}: {ran:?}", model.id);
            }
        }
    }
    Ok(())
}

#[test]
fn topopolis_geometry_winding_docks_baffles_and_light_delay_invariants() -> Result<()> {
    let topo = TopopolisSpace::new(TopopolisSpec::canonical_macro())?;
    assert_eq!(topo.cell_count(), 1_800_000);
    assert_eq!(topo.spec().segments / u64::from(topo.spec().strands), 600_000);
    for dock in 0..DOCK_COUNT {
        let seg = topo.dock_segment(dock);
        assert_eq!(seg, u64::from(dock) * 200_000);
    }
    // Periodic (3,2) closure across seam at s = segments and non-zero winding round the origin.
    let p0 = topo.centerline_au(0.0)?;
    let p_end = topo.centerline_au(1_800_000.0)?;
    for (a, b) in p0.iter().zip(&p_end) {
        assert!((a - b).abs() < 1e-12);
    }
    // Check O(log N) monorail links exist and opposite-side light speed delay is strictly physical (~190 ticks for ~3.8 AU).
    let links = topo.links(0, Some(CH_MONORAIL))?;
    assert_eq!(links.len(), 12, "expected 6 bidirectional powers of 12 monorail links");
    let opposite = 300_000_u64;
    let [ax, ay, az] = topo.centerline_au(0.5)?;
    let [bx, by, bz] = topo.centerline_au(js::u64_to_f64(opposite) + 0.5)?;
    let dist_au = hypot(hypot(ax - bx, ay - by), az - bz);
    let expected_delay =
        js::to_uint32(js::round((dist_au * SECONDS_PER_AU / DEFAULT_SECONDS_PER_TICK) + 0.5));
    assert_eq!(topo.light_delay_ticks(0, opposite)?, expected_delay);
    assert!(
        (2..=10).contains(&expected_delay),
        "expected ~2 ticks across 2 AU at 600 s/tick, got {expected_delay}"
    );
    assert!(
        topo.with_seconds_per_tick(10.0)?.light_delay_ticks(0, opposite)? >= 90,
        "finer tick resolution scales light-delay proportionally"
    );

    // River alternation: 4 braided quadrants alternate flow directions +1, -1, +1, -1.
    let fine = TopopolisSpace::new(TopopolisSpec::canonical_interior(8, 16))?;
    let dirs: BTreeSet<(u8, i8)> = (0..16_u32)
        .map(|circ| {
            let q = fine.river_quadrant(circ);
            (q, TopopolisSpace::river_direction(q))
        })
        .collect();
    assert_eq!(dirs, BTreeSet::from([(0, 1), (1, -1), (2, 1), (3, -1)]));
    let river_links = fine.links(
        fine.cell_id(TopopolisCoord { segment: 0, axial: 4, circ: 0, shell: 0 })?,
        Some(CH_RIVER),
    )?;
    assert_eq!(river_links.len(), 1);
    let _ = CH_COMMS;
    Ok(())
}

#[test]
fn canonical_scale_1_8m_active_world_bounds_memory_and_honours_light_delay() -> Result<()> {
    let topo = Arc::new(TopopolisSpace::new(TopopolisSpec::canonical_macro())?);
    let dock_a = topo.dock_segment(0);
    let dock_b = topo.dock_segment(4);
    let light_ticks = u64::from(topo.light_delay_ticks(dock_a, dock_b)?);

    let seg = KindSpec::anchored_sparse("seg", 64)
        .field("alert", FieldSpec::f64(0.0))
        .field("energy", FieldSpec::f64(10.0).conserved(0.125));
    let relay = SystemSpec::active("relay", "seg", UpdateMode::Synchronous, 1, move |mote| {
        let slot = mote.slot();
        if mote.tick() == 0 && slot == dock_a {
            mote.emit(Signal {
                deliver_tick: light_ticks,
                source: slot,
                target: dock_b,
                channel: CH_COMMS,
                kind: 1,
                payload: [4.0, 0.0, 0.0, 0.0],
            })?;
        }
        let added: f64 = mote
            .signals_here()?
            .iter()
            .map(|sig| {
                let [val, ..] = sig.payload;
                val
            })
            .sum();
        if added != 0.0 {
            mote.set("alert", mote.get("alert")? + added)?;
        }
        let next = (slot + 1) % 1_800_000;
        mote.transfer("energy", slot, next, 0.5)?;
        Ok(())
    });
    let mut world =
        World::new(WorldSpec { space: topo, seed: 3, kinds: vec![seg], systems: vec![relay] })?;
    world.add_focus(0, dock_a, 2)?;
    world.run(light_ticks)?;
    assert_eq!(world.read("seg", dock_b, "alert")?, 0.0, "light signal must not arrive early");
    world.step()?;
    assert_eq!(
        world.read("seg", dock_b, "alert")?,
        4.0,
        "light signal arrives at exact delay tick"
    );
    assert!(
        world.materialised_chunk_count("seg")? <= 16,
        "canonical 1.8M world must stay tightly memory-bounded ({} chunks)",
        world.materialised_chunk_count("seg")?
    );
    Ok(())
}

fn metric_of(metrics: &motes::search::run::Metrics, key: &str) -> Result<f64> {
    metrics
        .get(key)
        .copied()
        .ok_or_else(|| motes::Error::InvalidArgument(format!("missing metric {key}")))
}

#[test]
fn heavens_river_canonical_1_8m_invariants() -> Result<()> {
    let model = motes::model::model_by_id("heavens-river")?;
    let mut inst = instantiate(&model, &Values::new(), 42)?;
    let m0 = inst.metrics()?;
    let init_orbital_heat = metric_of(&m0, "orbital_heat")?;
    let init_patch_water = metric_of(&m0, "patch_water")?;
    let init_patch_heat = metric_of(&m0, "patch_heat")?;
    let init_active = metric_of(&m0, "active_segments")?;
    assert!(init_active <= 200.0, "expected sparse scoping, got {init_active}");

    inst.run(20)?;
    let before_view = inst.serialise()?;
    assert!(before_view.starts_with(&0x4d4f_5441_u32.to_le_bytes()), "expected MAGIC_ATLAS header");
    let chunks_before = inst.tier(1)?.materialised_chunk_count("segment")?;
    assert!(chunks_before <= 1024, "sparse macro chunks unbounded: {chunks_before} / 28_125");

    let orbital = inst
        .orbital_frame()?
        .ok_or_else(|| motes::Error::InvalidSpec("missing orbital frame".to_owned()))?;
    let dock_count = usize::try_from(DOCK_COUNT)
        .map_err(|_| motes::Error::OutOfRange("dock count exceeds usize".to_owned()))?;
    assert_eq!(orbital.bodies.len(), 1 + 6 + 360 + dock_count);
    assert_eq!(orbital.knot_centerline.len(), 180);
    assert_eq!(orbital.dock_segments.len(), dock_count);
    assert_ne!(orbital.active_segments, Vec::<u64>::new());

    let mut inspected = vec![899_999_u64, 900_000, 900_001, 1_799_999];
    for i in 0_u64..50 {
        inspected.push((i * 35_999) % 1_800_000);
    }
    for &seg in &inspected {
        let frame = inst
            .segment_frame(seg, "water", None)?
            .ok_or_else(|| motes::Error::InvalidSpec("missing segment frame".to_owned()))?;
        assert_eq!(frame.segment, seg);
        assert_eq!(frame.values.len(), 8 * 16 * 3);
        assert!(frame.values.iter().all(|v| v.is_finite()));
        let expected_focus = matches!(seg, 899_999..=900_001);
        assert_eq!(frame.is_focused, expected_focus);
        if expected_focus {
            assert_eq!(frame.agents.len(), inst.agents.len());
        }
        let next_seg = (seg + 1) % 1_800_000;
        let next_frame = inst
            .segment_frame(next_seg, "baffle_light", None)?
            .ok_or_else(|| motes::Error::InvalidSpec("missing next segment frame".to_owned()))?;
        assert!(
            frame
                .day_phase
                .zip(next_frame.day_phase)
                .is_some_and(|(here, next)| (here - next).abs() > 0.5),
            "adjacent segments {seg} and {next_seg} must have opposite day/night phase"
        );
    }

    assert_eq!(
        inst.tier(1)?.materialised_chunk_count("segment")?,
        chunks_before,
        "pure segment inspection must never materialise sparse chunks"
    );
    let after_view = inst.serialise()?;
    assert_eq!(before_view, after_view, "view inspection must never mutate world bytes");

    let m1 = inst.metrics()?;
    assert_eq!(metric_of(&m1, "orbital_heat")?.to_bits(), init_orbital_heat.to_bits());
    assert_eq!(metric_of(&m1, "patch_water")?.to_bits(), init_patch_water.to_bits());
    assert_eq!(metric_of(&m1, "patch_heat")?.to_bits(), init_patch_heat.to_bits());
    assert_eq!(
        metric_of(&m1, "active_segments")?.to_bits(),
        metric_of(&inst.metrics()?, "active_segments")?.to_bits()
    );
    assert!(metric_of(&m1, "active_segments")? <= 200.0);

    let mut split = instantiate(&model, &Values::new(), 42)?;
    split.run(10)?;
    let mid = split.serialise()?;
    let mut resumed = instantiate(&model, &Values::new(), 42)?;
    resumed.load(&mid)?;
    resumed.run(10)?;
    assert_eq!(resumed.serialise()?, after_view);
    Ok(())
}
