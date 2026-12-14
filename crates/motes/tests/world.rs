//! The semantics of worlds: snapshots and resumption, conservation, update modes, ids and slots, cross-mote writes, occupants and generated fields.

use motes::cubic::{Axis, CubicLattice, Neighbourhood};
use motes::{
    Atlas, AtlasSpec, CellId, Error, FieldSpec, GeneratorSpec, KindSpec, Pass, Result, Signal,
    SpawnInit, SystemSpec, TierCoupling, UpdateMode, World, WorldSpec, js,
};
use motes_fixtures::worlds::{cross_writes, generated, occupants, rich};
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

/// A list shared between a test and the behaviour that records into it.
type Log<T> = Arc<Mutex<Vec<T>>>;

fn log<T>() -> Log<T> {
    Arc::new(Mutex::new(Vec::new()))
}

fn record<T>(log: &Log<T>, value: T) {
    if let Ok(mut entries) = log.lock() {
        entries.push(value);
    }
}

fn entries<T: Clone>(log: &Log<T>) -> Vec<T> {
    match log.lock() {
        Ok(entries) => entries.clone(),
        // A poisoned log still holds every entry recorded before the panic.
        Err(poisoned) => poisoned.into_inner().clone(),
    }
}

/// Whether running `ticks` straight gives the same bytes as running to `cut`, snapshotting, restoring and running on.
fn resumes(
    spec: &dyn Fn() -> Result<WorldSpec>,
    fresh: &dyn Fn() -> Result<World>,
    ticks: u64,
    cut: u64,
) -> Result<bool> {
    let mut straight = fresh()?;
    straight.run(ticks)?;
    let mut first = fresh()?;
    first.run(cut)?;
    let mut resumed = World::restore(spec()?, &first.serialise()?)?;
    resumed.run(ticks - cut)?;
    Ok(resumed.serialise()? == straight.serialise()? && resumed.tick() == straight.tick())
}

#[test]
fn every_world_resumes_from_a_snapshot_byte_for_byte() -> Result<()> {
    for cut in [0, 1, 2, 3, 17, 30, 59, 60] {
        assert!(
            resumes(&|| rich::spec(7), &|| rich::seeded(7), 60, cut)?,
            "rich world cut at {cut}"
        );
    }
    for cut in [0, 1, 5, 6, 17, 39] {
        assert!(
            resumes(&generated::spec, &|| World::new(generated::spec()?), 40, cut)?,
            "generated world cut at {cut}"
        );
    }
    for cut in [1, 24] {
        assert!(
            resumes(&occupants::spec, &occupants::populated, 25, cut)?,
            "occupants cut at {cut}"
        );
    }
    assert!(resumes(&cross_writes::spec, &cross_writes::populated, 12, 6)?);
    Ok(())
}

#[test]
fn a_world_loads_an_earlier_snapshot_in_place_and_continues_as_a_straight_run() -> Result<()> {
    const EARLIER: u64 = 13;
    const LATER: u64 = 40;
    let mut earlier = rich::seeded(7)?;
    earlier.run(EARLIER)?;
    let bytes = earlier.serialise()?;
    let mut world = rich::seeded(7)?;
    world.run(LATER)?;
    world.load(&bytes)?;
    assert_eq!(world.tick(), EARLIER);
    assert_eq!(world.serialise()?, bytes);
    world.run(LATER - EARLIER)?;
    let mut straight = rich::seeded(7)?;
    straight.run(LATER)?;
    assert_eq!(world.serialise()?, straight.serialise()?);
    let before = world.serialise()?;
    let (_, shortened) =
        bytes.split_last().ok_or_else(|| Error::Snapshot("no bytes".to_owned()))?;
    assert!(world.load(shortened).is_err());
    assert_eq!(world.serialise()?, before, "a refused load leaves the world as it was");

    let mut terrain = World::new(generated::spec()?)?;
    let fresh = terrain.serialise()?;
    terrain.run(12)?;
    terrain.load(&fresh)?;
    assert_eq!(terrain.serialise()?, fresh, "edits since the snapshot are forgotten");
    Ok(())
}

#[test]
fn snapshots_round_trip_and_reject_foreign_bytes() -> Result<()> {
    let world = rich::seeded(7)?;
    let bytes = world.serialise()?;
    assert_eq!(World::restore(rich::spec(7)?, &bytes)?.serialise()?, bytes);
    let (_, truncated) =
        bytes.split_last().ok_or_else(|| Error::Snapshot("no bytes".to_owned()))?;
    assert!(matches!(World::restore(rich::spec(7)?, truncated), Err(Error::Snapshot(_))));
    let mut trailing = bytes.clone();
    trailing.push(0);
    assert!(matches!(World::restore(rich::spec(7)?, &trailing), Err(Error::Snapshot(_))));
    assert!(matches!(World::restore(rich::spec(7)?, &[1, 2, 3, 4]), Err(Error::Snapshot(_))));
    assert!(World::restore(occupants::spec()?, &bytes).is_err());
    // In v3: header(40) + focus_cnt(4) + woken_cnt(4) + signal_cnt(4) + kind_cnt(4) + tag(1) = 57; bytes 57..65 hold u64 high_water.
    let mut walkers = occupants::populated()?.serialise()?;
    if let Some(word) = walkers.get_mut(57..65) {
        word.copy_from_slice(&u64::MAX.to_le_bytes());
    }
    assert!(matches!(World::restore(occupants::spec()?, &walkers), Err(Error::Snapshot(_))));
    Ok(())
}

#[test]
fn a_seed_repeats_and_another_differs() -> Result<()> {
    let run = |seed: u32| -> Result<Vec<u8>> {
        let mut world = rich::seeded(seed)?;
        world.run(20)?;
        world.serialise()
    };
    assert_eq!(run(7)?, run(7)?);
    assert_ne!(run(7)?, run(8)?);
    Ok(())
}

#[test]
fn diffusion_conserves_water_exactly_and_spreads_it() -> Result<()> {
    let mut world = rich::seeded(3)?;
    let before = world.total("cell", "water")?;
    for _ in 0..40 {
        world.step()?;
        assert_eq!(world.total("cell", "water")?.to_bits(), before.to_bits());
    }
    let mut wet = 0;
    for cell in 0..rich::SIDE * rich::SIDE {
        let water = world.read("cell", cell, "water")?;
        assert!(water < rich::INITIAL_WATER);
        assert_eq!(water % rich::QUANTUM, 0.0);
        if water > 0.0 {
            wet += 1;
        }
    }
    assert!(wet > 2);
    Ok(())
}

fn line(systems: Vec<SystemSpec>, seed: u32) -> Result<World> {
    World::new(WorldSpec {
        space: Arc::new(CubicLattice::new(&[Axis::wrapped(4)], Neighbourhood::VonNeumann)?),
        seed,
        kinds: vec![KindSpec::free("m").field("mark", FieldSpec::i32(0.0))],
        systems,
    })
}

#[test]
fn a_behaviour_cannot_write_or_create_a_conserved_field() -> Result<()> {
    let set = SystemSpec::synchronous("set", "cell", |mote| mote.set("water", 1.0));
    let mut spec = rich::spec(1)?;
    spec.systems = vec![set];
    assert!(matches!(World::new(spec)?.step(), Err(Error::NotAllowed(_))));
    let kinds = vec![KindSpec::free("w").field("store", FieldSpec::f64(0.0).conserved(0.5))];
    let spawn = SystemSpec::sequential("spawn", "w", |mote| {
        mote.spawn("w", SpawnInit::at([0.0]).with("store", 1.0))
    });
    let space = Arc::new(CubicLattice::new(&[Axis::wrapped(4)], Neighbourhood::VonNeumann)?);
    let mut world = World::new(WorldSpec { space, seed: 1, kinds, systems: vec![spawn] })?;
    world.spawn("w", &SpawnInit::at([0.0]).with("store", 2.0))?;
    assert_eq!(world.total("w", "store")?, 2.0);
    assert!(matches!(world.step(), Err(Error::NotAllowed(_))));
    Ok(())
}

#[test]
fn a_setup_writes_a_conserved_field_only_on_its_quantum() -> Result<()> {
    let kinds = vec![
        KindSpec::free("w").field("store", FieldSpec::f64(0.0).conserved(0.5)),
        KindSpec::anchored("c").field("store", FieldSpec::f64(0.0).conserved(0.5)),
    ];
    let space = Arc::new(CubicLattice::new(&[Axis::wrapped(4)], Neighbourhood::VonNeumann)?);
    let mut world = World::new(WorldSpec { space, seed: 1, kinds, systems: Vec::new() })?;
    world.write("c", 0, "store", 3.5)?;
    assert_eq!(world.total("c", "store")?, 3.5);
    for off in [0.1, 0.25, f64::NAN, f64::INFINITY] {
        assert!(matches!(world.write("c", 0, "store", off), Err(Error::InvalidArgument(_))));
        assert!(matches!(
            world.spawn("w", &SpawnInit::at([0.0]).with("store", off)),
            Err(Error::InvalidArgument(_))
        ));
    }
    assert_eq!(world.total("c", "store")?, 3.5);
    assert_eq!(world.count("w")?, 0);
    Ok(())
}

const GLIDER: [(CellId, CellId); 5] = [(1, 0), (2, 1), (0, 2), (1, 2), (2, 2)];
const GLIDER_AFTER_ONE_PERIOD: [(CellId, CellId); 5] = [(2, 1), (3, 2), (1, 3), (2, 3), (3, 3)];

fn life(mode: UpdateMode) -> Result<World> {
    let rule = |mote: &mut Pass<'_>| -> Result<()> {
        let slot = mote.slot();
        let mut neighbours = 0.0;
        for cell in mote.space().neighbours(slot)? {
            neighbours += mote.read("cell", cell, "on")?;
        }
        let on = js::equal(mote.get("on")?, 1.0);
        let next = js::equal(neighbours, 3.0) || (on && js::equal(neighbours, 2.0));
        mote.set("on", if next { 1.0 } else { 0.0 })
    };
    let mut world = World::new(WorldSpec {
        space: rich::space()?,
        seed: 1,
        kinds: vec![KindSpec::anchored("cell").field("on", FieldSpec::u8(0.0))],
        systems: vec![SystemSpec::new("life", "cell", mode, rule)],
    })?;
    for (x, y) in GLIDER {
        world.write("cell", x + y * rich::SIDE, "on", 1.0)?;
    }
    Ok(world)
}

#[test]
fn synchronous_life_moves_a_glider_and_sequential_life_does_not() -> Result<()> {
    let mut synchronous = life(UpdateMode::Synchronous)?;
    synchronous.run(4)?;
    for cell in 0..rich::SIDE * rich::SIDE {
        let expected = GLIDER_AFTER_ONE_PERIOD.iter().any(|(x, y)| x + y * rich::SIDE == cell);
        assert_eq!(synchronous.read("cell", cell, "on")?, if expected { 1.0 } else { 0.0 });
    }
    let mut sequential = life(UpdateMode::Sequential)?;
    sequential.run(4)?;
    assert_ne!(sequential.serialise()?, synchronous.serialise()?);
    Ok(())
}

#[test]
fn ids_are_never_reused_and_the_lowest_free_slot_is() -> Result<()> {
    let mut world = line(Vec::new(), 1)?;
    let ids: Vec<u64> =
        (0..3).map(|x| world.spawn("m", &SpawnInit::at([f64::from(x)]))).collect::<Result<_>>()?;
    assert_eq!(ids, [0, 1, 2]);
    let killer = SystemSpec::sequential("kill-odd", "m", |mote| {
        let id = mote.id()?;
        if id % 2 == 1 || id == 2 { mote.kill() } else { Ok(()) }
    });
    let mut killing = line(vec![killer], 1)?;
    for x in 0..3 {
        killing.spawn("m", &SpawnInit::at([f64::from(x)]))?;
    }
    killing.step()?;
    assert_eq!(killing.count("m")?, 1);
    assert_eq!(killing.spawn("m", &SpawnInit::at([3.0]))?, 3);
    assert_eq!(killing.read("m", 0, "mark")?, 0.0);
    let reaper = SystemSpec::sequential("reap", "m", |mote| {
        let id = mote.id()?;
        if (id == 0 && mote.tick() == 0) || (id == 2 && mote.tick() == 1) {
            mote.kill()
        } else {
            Ok(())
        }
    });
    let mut freed = line(vec![reaper], 1)?;
    for x in 0..3 {
        freed.spawn("m", &SpawnInit::at([f64::from(x)]))?;
    }
    freed.run(2)?;
    let born = freed.spawn("m", &SpawnInit::at([3.0]))?;
    assert_eq!(freed.slot_of("m", born)?, Some(0));
    assert_eq!(freed.slot_of("m", 0)?, None);
    Ok(())
}

#[test]
fn a_sequential_pass_visits_in_a_seeded_shuffled_order() -> Result<()> {
    let orders = |seed: u32| -> Result<Vec<Vec<u64>>> {
        let visits: Log<(u64, u64)> = log();
        let recorder = Arc::clone(&visits);
        let system = SystemSpec::sequential("visit", "m", move |mote| {
            record(&recorder, (mote.tick(), mote.id()?));
            Ok(())
        });
        let mut world = line(vec![system], seed)?;
        for index in 0..8_u32 {
            world.spawn("m", &SpawnInit::at([f64::from(index % 4)]))?;
        }
        world.run(6)?;
        let mut per_tick = vec![Vec::new(); 6];
        for (tick, id) in entries(&visits) {
            if let Some(order) = per_tick.get_mut(
                usize::try_from(tick)
                    .map_err(|_| Error::OutOfRange("the tick does not fit an index".to_owned()))?,
            ) {
                order.push(id);
            }
        }
        Ok(per_tick)
    };
    let ascending: Vec<u64> = (0..8).collect();
    assert_eq!(orders(5)?, orders(5)?);
    assert_ne!(orders(5)?, orders(6)?);
    assert!(orders(5)?.iter().any(|order| *order != ascending));
    for mut order in orders(5)? {
        order.sort_unstable();
        assert_eq!(order, ascending);
    }
    Ok(())
}

#[test]
fn a_newborn_in_a_new_slot_first_acts_on_the_next_tick() -> Result<()> {
    let acted: Log<u64> = log();
    let recorder = Arc::clone(&acted);
    let breeder = SystemSpec::sequential("breed", "m", move |mote| {
        let id = mote.id()?;
        record(&recorder, mote.tick() * 100 + id);
        if id == 0 && mote.tick() == 0 { mote.spawn("m", SpawnInit::at([1.0])) } else { Ok(()) }
    });
    let mut world = line(vec![breeder], 1)?;
    world.spawn("m", &SpawnInit::at([0.0]))?;
    world.run(2)?;
    let mut seen = entries(&acted);
    seen.sort_unstable();
    assert_eq!(seen, [0, 100, 101]);
    Ok(())
}

#[test]
fn a_mote_killed_by_an_earlier_system_is_skipped() -> Result<()> {
    let visits: Log<String> = log();
    let (first, second) = (Arc::clone(&visits), Arc::clone(&visits));
    let reap = SystemSpec::sequential("reap", "m", move |mote| {
        let id = mote.id()?;
        record(&first, format!("reap{id}"));
        if id == 0 { mote.kill() } else { Ok(()) }
    });
    let after = SystemSpec::sequential("after", "m", move |mote| {
        record(&second, format!("after{}", mote.id()?));
        Ok(())
    });
    let mut world = line(vec![reap, after], 1)?;
    world.spawn("m", &SpawnInit::at([0.0]))?;
    world.spawn("m", &SpawnInit::at([1.0]))?;
    world.step()?;
    let afters: Vec<String> =
        entries(&visits).into_iter().filter(|visit| visit.starts_with("after")).collect();
    assert_eq!(afters, ["after1"]);
    Ok(())
}

#[test]
fn a_system_runs_only_on_multiples_of_its_period() -> Result<()> {
    let runs: Log<u64> = log();
    let recorder = Arc::clone(&runs);
    let slow = SystemSpec::synchronous("slow", "m", move |mote| {
        record(&recorder, mote.tick());
        Ok(())
    })
    .every(4);
    let mut world = line(vec![slow], 1)?;
    world.spawn("m", &SpawnInit::at([0.0]))?;
    world.run(9)?;
    assert_eq!(entries(&runs), [0, 4, 8]);
    Ok(())
}

#[test]
fn a_synchronous_pass_applies_kills_and_spawns_when_it_ends() -> Result<()> {
    let seen: Log<f64> = log();
    let recorder = Arc::clone(&seen);
    let swap = SystemSpec::synchronous("swap", "m", move |mote| {
        let tick = js::u64_to_f64(mote.tick());
        let mark = mote.read("m", 0, "mark")?;
        let weighted = tick * 100.0;
        record(&recorder, weighted + mark);
        mote.kill()?;
        mote.spawn("m", SpawnInit::at([0.0]).with("mark", 1.0))
    });
    let mut world = line(vec![swap], 1)?;
    world.spawn("m", &SpawnInit::at([0.0]))?;
    world.run(3)?;
    assert_eq!(world.count("m")?, 1);
    assert_eq!(entries(&seen), [0.0, 101.0, 201.0]);
    Ok(())
}

#[test]
fn inconsistent_specifications_are_refused() -> Result<()> {
    let cell = || KindSpec::anchored("cell").field("x", FieldSpec::f64(0.0));
    let build = |kinds: Vec<KindSpec>, systems: Vec<SystemSpec>| -> Result<World> {
        World::new(WorldSpec { space: rich::space()?, seed: 1, kinds, systems })
    };
    let noop = |kind: &str| SystemSpec::sequential("noop", kind, |_| Ok(()));
    assert!(matches!(build(vec![cell(), cell()], vec![]), Err(Error::InvalidSpec(_))));
    assert!(matches!(build(vec![cell()], vec![noop("ghost")]), Err(Error::InvalidSpec(_))));
    assert!(matches!(build(vec![cell()], vec![noop("cell").every(0)]), Err(Error::InvalidSpec(_))));
    let refused = [
        KindSpec::anchored("k").field("12", FieldSpec::f64(0.0)),
        KindSpec::anchored("k").field("a", FieldSpec::f64(0.0)).field("a", FieldSpec::f64(0.0)),
        KindSpec::anchored("k").field("a", FieldSpec::i32(0.0).conserved(0.5)),
        KindSpec::anchored("k").field("a", FieldSpec::f64(0.0).conserved(3.0)),
        KindSpec::anchored("k").field("a", FieldSpec::f64(0.25).conserved(0.5)),
        KindSpec::free("k")
            .field("a", FieldSpec::f64(0.0).generated(GeneratorSpec::new(1, 4, |_, _, _| Ok(0.0)))),
        KindSpec::anchored("k")
            .field("a", FieldSpec::f64(0.0).generated(GeneratorSpec::new(1, 0, |_, _, _| Ok(0.0)))),
    ];
    for kind in refused {
        assert!(matches!(build(vec![kind], vec![]), Err(Error::InvalidSpec(_))));
    }
    let mut world = rich::seeded(1)?;
    assert!(matches!(world.spawn("cell", &SpawnInit::at([0.0, 0.0])), Err(Error::NotAllowed(_))));
    assert!(matches!(world.spawn("walker", &SpawnInit::at([0.0])), Err(Error::InvalidArgument(_))));
    assert!(matches!(world.read("nobody", 0, "x"), Err(Error::UnknownKind(_))));
    assert!(matches!(world.read("cell", 0, "nothing"), Err(Error::UnknownField { .. })));
    assert!(matches!(world.read("cell", 64, "soil"), Err(Error::OutOfRange(_))));
    Ok(())
}

#[test]
fn integer_fields_wrap_like_the_reference_typed_arrays() -> Result<()> {
    let mut world = World::new(WorldSpec {
        space: rich::space()?,
        seed: 1,
        kinds: vec![
            KindSpec::anchored("cell")
                .field("int", FieldSpec::i32(0.0))
                .field("byte", FieldSpec::u8(0.0)),
        ],
        systems: Vec::new(),
    })?;
    for (value, int, byte) in [
        (-1.5, -1.0, 255.0),
        (300.7, 300.0, 44.0),
        (2_147_483_648.0, -2_147_483_648.0, 0.0),
        (f64::NAN, 0.0, 0.0),
        (-0.0, 0.0, 0.0),
    ] {
        world.write("cell", 0, "int", value)?;
        world.write("cell", 0, "byte", value)?;
        assert_eq!(world.read("cell", 0, "int")?, int);
        assert_eq!(world.read("cell", 0, "byte")?, byte);
    }
    Ok(())
}

#[test]
fn a_sequential_write_to_another_kind_takes_effect_at_once() -> Result<()> {
    let seen: Log<f64> = log();
    let recorder = Arc::clone(&seen);
    let watcher = SystemSpec::sequential("watch", "walker", move |mote| {
        let cell =
            mote.cell()?.ok_or_else(|| Error::OutOfRange("a walker left the world".to_owned()))?;
        let mud = mote.read("patch", cell, "mud")?;
        record(&recorder, mud);
        mote.write("patch", cell, "mud", mud + 1.0)
    });
    let mut world = World::new(cross_writes::spec_with(vec![watcher])?)?;
    world.spawn("walker", &SpawnInit::at([0.0, 0.0]))?;
    world.spawn("walker", &SpawnInit::at([0.0, 0.0]))?;
    world.step()?;
    let mut values = entries(&seen);
    values.sort_by(f64::total_cmp);
    assert_eq!(values, [0.0, 1.0]);
    assert_eq!(world.read("patch", 0, "mud")?, 2.0);
    let mut trampled = cross_writes::populated()?;
    trampled.run(12)?;
    assert_eq!(trampled.total("patch", "mud")?, 72.0);
    let cheat =
        SystemSpec::sequential("cheat", "walker", |mote| mote.write("patch", 0, "water", 1.0));
    assert!(matches!(cross_writes::populated_with(vec![cheat])?.step(), Err(Error::NotAllowed(_))));
    Ok(())
}

#[test]
fn a_synchronous_pass_cannot_write_or_remove_other_motes() -> Result<()> {
    let writer =
        SystemSpec::synchronous("write", "walker", |mote| mote.write("patch", 0, "mud", 1.0));
    let killer = SystemSpec::synchronous("kill", "walker", |mote| mote.kill_mote("walker", 0));
    assert!(matches!(
        cross_writes::populated_with(vec![writer])?.step(),
        Err(Error::NotAllowed(_))
    ));
    assert!(matches!(
        cross_writes::populated_with(vec![killer])?.step(),
        Err(Error::NotAllowed(_))
    ));
    Ok(())
}

#[test]
fn a_sequential_pass_removes_other_motes_and_skips_them() -> Result<()> {
    let visits: Log<CellId> = log();
    let recorder = Arc::clone(&visits);
    let reaper = SystemSpec::sequential("reap", "walker", move |mote| {
        record(&recorder, mote.slot());
        for slot in 0..cross_writes::WALKERS {
            if slot != mote.slot() {
                mote.kill_mote("walker", slot)?;
            }
        }
        Ok(())
    });
    let mut world = cross_writes::populated_with(vec![reaper])?;
    world.step()?;
    assert_eq!(entries(&visits).len(), 1);
    assert_eq!(world.count("walker")?, 1);
    let kill_anchored =
        SystemSpec::sequential("kill-patch", "walker", |mote| mote.kill_mote("patch", 0));
    let mut lone = World::new(cross_writes::spec_with(vec![kill_anchored])?)?;
    lone.spawn("walker", &SpawnInit::at([0.0, 0.0]))?;
    assert!(matches!(lone.step(), Err(Error::NotAllowed(message)) if message.contains("anchored")));
    let kill_twice = SystemSpec::sequential("kill-twice", "walker", |mote| {
        let slot = mote.slot();
        mote.kill_mote("walker", slot)?;
        mote.kill_mote("walker", slot)
    });
    assert!(matches!(
        cross_writes::populated_with(vec![kill_twice])?.step(),
        Err(Error::NotAllowed(_))
    ));
    Ok(())
}

fn bounded(systems: Vec<SystemSpec>) -> Result<World> {
    World::new(WorldSpec {
        space: Arc::new(CubicLattice::new(
            &[Axis::bounded(5), Axis::bounded(5)],
            Neighbourhood::Moore,
        )?),
        seed: 4,
        kinds: vec![KindSpec::free("walker").field("tag", FieldSpec::i32(0.0))],
        systems,
    })
}

const TARGET: CellId = 3 + 2 * 5;

#[test]
fn occupants_are_listed_in_slot_order_and_follow_moves_and_deaths() -> Result<()> {
    let mut world = bounded(Vec::new())?;
    for offset in [0.0, 0.1, 0.2] {
        world.spawn("walker", &SpawnInit::at([3.0 + offset, 2.0]))?;
    }
    world.spawn("walker", &SpawnInit::at([0.0, 0.0]))?;
    world.spawn("walker", &SpawnInit::at([99.0, 99.0]))?;
    assert_eq!(world.occupants("walker", TARGET)?, [0, 1, 2]);
    assert_eq!(world.occupants("walker", 0)?, [3]);
    assert_eq!(world.occupants("walker", 6)?, Vec::<CellId>::new());
    let total: usize =
        (0..25).map(|cell| world.occupants("walker", cell).map_or(0, |slots| slots.len())).sum();
    assert_eq!(total, 4, "the mote outside the bounded space is in no cell");

    let arrive = SystemSpec::sequential("arrive", "walker", |mote| {
        let slot = mote.slot();
        if slot + mote.tick() == 1 {
            mote.move_to(&[3.0, 2.0])?;
        }
        Ok(())
    });
    let mut arriving = bounded(vec![arrive])?;
    arriving.spawn("walker", &SpawnInit::at([0.0, 0.0]))?;
    arriving.spawn("walker", &SpawnInit::at([1.0, 1.0]))?;
    arriving.run(2)?;
    assert_eq!(arriving.occupants("walker", TARGET)?, [0, 1]);

    let seen: Log<Vec<CellId>> = log();
    let recorder = Arc::clone(&seen);
    let mover = SystemSpec::sequential("move", "walker", move |mote| {
        if mote.tick() == 0 {
            mote.move_to(&[3.0, 2.0])?;
            record(&recorder, mote.occupants("walker", TARGET)?);
            Ok(())
        } else {
            mote.kill()
        }
    });
    let mut moving = bounded(vec![mover])?;
    moving.spawn("walker", &SpawnInit::at([0.0, 0.0]))?;
    moving.step()?;
    assert_eq!(entries(&seen), [vec![0]]);
    assert_eq!(moving.occupants("walker", 0)?, Vec::<CellId>::new());
    moving.step()?;
    assert_eq!(moving.occupants("walker", TARGET)?, Vec::<CellId>::new());
    Ok(())
}

#[test]
fn a_synchronous_pass_sees_the_occupants_of_its_start() -> Result<()> {
    let during: Log<Vec<CellId>> = log();
    let recorder = Arc::clone(&during);
    let mover = SystemSpec::synchronous("move", "walker", move |mote| {
        mote.move_to(&[3.0, 2.0])?;
        record(&recorder, mote.occupants("walker", 0)?);
        Ok(())
    });
    let mut world = bounded(vec![mover])?;
    world.spawn("walker", &SpawnInit::at([0.0, 0.0]))?;
    world.spawn("walker", &SpawnInit::at([0.0, 0.0]))?;
    world.step()?;
    assert_eq!(entries(&during), [vec![0, 1], vec![0, 1]]);
    assert_eq!(world.occupants("walker", 0)?, Vec::<CellId>::new());
    assert_eq!(world.occupants("walker", TARGET)?, [0, 1]);
    Ok(())
}

fn counted_terrain(calls: &Log<CellId>) -> Result<World> {
    let recorder = Arc::clone(calls);
    let kind = generated::kind_with(move |cell, space, seed| {
        record(&recorder, cell);
        generated::height(cell, space, seed)
    });
    World::new(WorldSpec {
        space: generated::space()?,
        seed: 1,
        kinds: vec![kind],
        systems: Vec::new(),
    })
}

#[test]
fn generated_fields_are_pure_on_read_and_materialise_only_when_edited() -> Result<()> {
    let calls: Log<CellId> = log();
    let mut world = counted_terrain(&calls)?;
    assert_eq!(entries(&calls), Vec::<CellId>::new());
    world.read("ground", 5, "height")?;
    world.read("ground", 6, "height")?;
    world.read("ground", generated::CHUNK + 1, "height")?;
    assert_eq!(entries(&calls), vec![5, 6, generated::CHUNK + 1]);
    assert_eq!(world.materialised_chunk_count("ground")?, 0);
    assert_eq!(world.read("ground", 0, "mark")?, 0.0);
    assert_eq!(world.materialised_chunk_count("ground")?, 0);
    world.write("ground", 5, "mark", 1.0)?;
    assert_eq!(world.materialised_chunk_count("ground")?, 1);
    Ok(())
}

#[test]
fn generated_fields_round_to_the_quantum_and_keep_edits() -> Result<()> {
    let mut world = World::new(generated::spec_with(Vec::new())?)?;
    let space = generated::space()?;
    for cell in 0..generated::SIDE * generated::SIDE {
        let raw = generated::height(cell, space.as_ref(), generated::TERRAIN_SEED)?;
        let expected = js::round(raw / generated::QUANTUM) * generated::QUANTUM;
        assert_eq!(world.read("ground", cell, "height")?.to_bits(), expected.to_bits());
    }
    let before = world.read("ground", 10, "height")?;
    world.write("ground", 10, "height", before + 4.0)?;
    assert_eq!(world.read("ground", 10, "height")?, before + 4.0);
    let fresh = World::new(generated::spec_with(Vec::new())?)?;
    fresh.read("ground", 0, "height")?;
    let unedited = fresh.serialise()?;
    let mut edited = World::new(generated::spec_with(Vec::new())?)?;
    assert_eq!(
        edited.serialise()?,
        unedited,
        "reading untouched sparse cells leaves snapshots unchanged"
    );
    edited.write("ground", 3, "height", 1234.0)?;
    assert_eq!(
        edited.serialise()?.len(),
        unedited.len() + 16,
        "one edit costs u64 cell + f64 double"
    );
    Ok(())
}

#[test]
fn digging_conserves_the_generated_quantity() -> Result<()> {
    let mut world = World::new(generated::spec()?)?;
    let before: f64 = (0..world.space().cell_count())
        .map(|cell| world.read("ground", cell, "height"))
        .collect::<Result<Vec<_>>>()?
        .into_iter()
        .sum();
    world.run(40)?;
    let after: f64 = (0..world.space().cell_count())
        .map(|cell| world.read("ground", cell, "height"))
        .collect::<Result<Vec<_>>>()?
        .into_iter()
        .sum();
    assert_eq!(before.to_bits(), after.to_bits());
    Ok(())
}

#[test]
fn pass_wake_and_signals_round_trip() -> Result<()> {
    let space = Arc::new(CubicLattice::new(&[Axis::wrapped(32)], Neighbourhood::VonNeumann)?);
    let spec = move || -> Result<WorldSpec> {
        let sys = SystemSpec::active("relay", "node", UpdateMode::Synchronous, 0, |mote| {
            let slot = mote.slot();
            if mote.tick() == 0 && slot == 1 {
                mote.wake(10)?;
                mote.emit(Signal {
                    deliver_tick: 2,
                    source: slot,
                    target: 20,
                    channel: 0,
                    kind: 1,
                    payload: [3.0, 0.0, 0.0, 0.0],
                })?;
            }
            if slot == 10 && mote.tick() == 1 {
                mote.set("seen", 10.0)?;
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
                mote.set("seen", mote.get("seen")? + added)?;
            }
            Ok(())
        });
        Ok(WorldSpec {
            space: space.clone(),
            seed: 9,
            kinds: vec![KindSpec::anchored_sparse("node", 8).field("seen", FieldSpec::f64(0.0))],
            systems: vec![sys],
        })
    };
    let mut straight = World::new(spec()?)?;
    straight.wake_cell(1)?;
    straight.run(4)?;
    assert_eq!(straight.read("node", 10, "seen")?, 10.0);
    assert_eq!(straight.read("node", 20, "seen")?, 3.0);
    assert_eq!(straight.read("node", 25, "seen")?, 0.0);

    // Pause right after tick 0 (while wake(10) and Signal@2 are in-flight) and resume identically.
    let mut paused = World::new(spec()?)?;
    paused.wake_cell(1)?;
    paused.run(1)?;
    let snap = paused.serialise()?;
    let mut restored = World::restore(spec()?, &snap)?;
    restored.run(3)?;
    assert_eq!(restored.serialise()?, straight.serialise()?);
    Ok(())
}

#[test]
fn atlas_mota_v3_round_trip() -> Result<()> {
    let build_atlas = || -> Result<AtlasSpec> {
        let coarse_space =
            Arc::new(CubicLattice::new(&[Axis::bounded(2)], Neighbourhood::VonNeumann)?);
        let fine_space =
            Arc::new(CubicLattice::new(&[Axis::bounded(4)], Neighbourhood::VonNeumann)?);
        let coarse_world = WorldSpec {
            space: coarse_space,
            seed: 1,
            kinds: vec![KindSpec::anchored("sector").field("heat", FieldSpec::f64(4.0))],
            systems: vec![],
        };
        let fine_world = WorldSpec {
            space: fine_space,
            seed: 2,
            kinds: vec![KindSpec::anchored("patch").field("heat", FieldSpec::f64(2.0))],
            systems: vec![SystemSpec::synchronous("cool", "patch", |mote| {
                mote.set("heat", mote.get("heat")? + 0.5)
            })],
        };
        let coupling = TierCoupling {
            name: "sync".to_owned(),
            parent_tier: 0,
            child_tier: 1,
            period_ratio: 1,
            ledgers: vec![],
            sync_down: Box::new(|tiers, watermarks, tick| {
                watermarks.insert((0, 0), tick);
                let val = tiers
                    .first()
                    .ok_or_else(|| Error::OutOfRange("no tier 0".to_owned()))?
                    .read("sector", 0, "heat")?;
                let child =
                    tiers.get_mut(1).ok_or_else(|| Error::OutOfRange("no tier 1".to_owned()))?;
                child.write("patch", 0, "heat", val)?;
                Ok(())
            }),
            sync_up: Box::new(|tiers, _watermarks, _tick| {
                let sum = tiers
                    .get(1)
                    .ok_or_else(|| Error::OutOfRange("no tier 1".to_owned()))?
                    .total("patch", "heat")?;
                let parent =
                    tiers.first_mut().ok_or_else(|| Error::OutOfRange("no tier 0".to_owned()))?;
                parent.write("sector", 1, "heat", sum)?;
                Ok(())
            }),
        };
        Ok(AtlasSpec { tiers: vec![coarse_world, fine_world], couplings: vec![coupling] })
    };
    let mut atlas = Atlas::new(build_atlas()?)?;
    atlas.run(3)?;
    let bytes = atlas.serialise()?;
    let restored_atlas = Atlas::restore(build_atlas()?, &bytes)?;
    assert_eq!(restored_atlas.tick(), 3);
    assert_eq!(restored_atlas.serialise()?, bytes);
    assert_eq!(restored_atlas.watermarks(), &BTreeMap::from([((0_u32, 0_u64), 2_u64)]));
    Ok(())
}
