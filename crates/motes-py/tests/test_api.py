# Copyright 2026 Joseph Mearman
"""The Python glue: callbacks, errors, the reused mote object, snapshots and the README example."""

from __future__ import annotations

import importlib
import threading
from collections.abc import Callable, Iterator, Mapping
from pathlib import Path
from typing import cast

import motes
import pytest

from . import expect

SIDE = 4
HEAT = 64.0
TICKS = 3
README_HEAT = 100.0
FIRST_SLOT = 0
THIRD_SLOT = 2
FIRST_DEATH_TICK = 0
SECOND_DEATH_TICK = 1
EXPECTED_MAX_CELL_ID = (1 << 53) - 1
OVERFLOW_CELL_ID = 1 << 100
NETWORK_NODES = 3
SMALL_WORLD_COUNT = 12
SMALL_WORLD_SEED = 9
DELAY_TICKS = 4
CANONICAL_SEGMENTS = 1_800_000
SPARSE_CHUNK = 256
PROBE_CELL = 1_234_567
FOCUS_REGION_ID = 7
TOPOPOLIS_STRANDS = 5
TOPOPOLIS_SEGMENTS = 12
TOPOPOLIS_PARAMETER_COUNT = 10
REMOTE_CELL = 900_000
SIGNAL_PAYLOAD = 3.25
TRANSFER_AMOUNT = 0.25
SAMPLE_SEGMENT_POS = 123.5
SAMPLE_THETA = 0.5
SAMPLE_RADIAL = 10.0
ORBITAL_AU = 1.9
ORBITAL_TICK = 50
MOTA_MAGIC_BYTES = 4
MOTA_MAGIC = (0x4D4F_5441).to_bytes(MOTA_MAGIC_BYTES, "little")


class _DictMapping(Mapping[int, float]):
    """Minimal custom Mapping verifying settle_transfers_sparse accepts any Mapping."""

    def __init__(self, data: dict[int, float]) -> None:
        self._data = data

    def __getitem__(self, key: int) -> float:
        return self._data[key]

    def __iter__(self) -> Iterator[int]:
        return iter(self._data)

    def __len__(self) -> int:
        return len(self._data)


def cells_with(*systems: motes.System) -> motes.WorldSpec:
    """Return a ring of anchored cells with a conserved and a plain field, and the systems."""
    cell = motes.Kind(
        "cell",
        anchored=True,
        fields={"heat": motes.Field("f64", quantum=1.0), "mark": motes.Field("i32")},
    )
    return motes.WorldSpec(
        motes.CubicLattice([motes.Axis(SIDE, wrap=True)]),
        1,
        [cell],
        list(systems),
    )


class BehaviourError(Exception):
    """Raised by a behaviour under test."""


def test_an_exception_a_behaviour_raises_reaches_the_caller_unchanged() -> None:
    """The original exception object, not a description of it, comes out of step."""
    raised = BehaviourError("from the behaviour")

    def fail(_mote: motes.Mote, _context: motes.Context) -> None:
        raise raised

    world = motes.World(cells_with(motes.System("fail", "cell", "sequential", fail)))
    with pytest.raises(BehaviourError) as caught:
        world.step()
    expect.true(caught.value is raised, "the same exception object")


def test_a_conserved_field_cannot_be_written() -> None:
    """Writing a conserved field from a behaviour raises NotAllowedError and changes nothing."""

    def cheat(mote: motes.Mote, _context: motes.Context) -> None:
        mote.set("heat", HEAT)

    world = motes.World(cells_with(motes.System("cheat", "cell", "sequential", cheat)))
    with pytest.raises(motes.NotAllowedError, match="conserved"):
        world.step()
    expect.equal(world.total("cell", "heat"), 0.0)


def test_a_synchronous_pass_cannot_write_another_mote() -> None:
    """Context.write is refused in a synchronous pass and allowed in a sequential one."""

    def write(mote: motes.Mote, context: motes.Context) -> None:
        context.write("cell", (mote.slot + 1) % SIDE, "mark", 1.0)

    synchronous = motes.World(cells_with(motes.System("write", "cell", "synchronous", write)))
    with pytest.raises(motes.NotAllowedError):
        synchronous.step()
    sequential = motes.World(cells_with(motes.System("write", "cell", "sequential", write)))
    sequential.step()
    expect.equal(sequential.total("cell", "mark"), float(SIDE))


def test_the_mote_object_is_valid_only_during_its_call() -> None:
    """One mote object stands for each visited mote in turn and refuses use after its call."""
    seen: list[int] = []
    kept: list[motes.Mote] = []

    def record(mote: motes.Mote, _context: motes.Context) -> None:
        seen.append(mote.slot)
        mote.set("mark", float(mote.slot + 1))
        kept.append(mote)

    world = motes.World(cells_with(motes.System("record", "cell", "synchronous", record)))
    world.step()
    expect.equal(seen, list(range(SIDE)))
    expect.equal(
        [world.read("cell", slot, "mark") for slot in range(SIDE)],
        [float(slot + 1) for slot in range(SIDE)],
    )
    expect.true(all(mote is kept[0] for mote in kept), "one mote object for the whole pass")
    with pytest.raises(RuntimeError, match="valid only during the behaviour call"):
        _ = kept[0].slot


def test_a_behaviour_cannot_act_through_another_worlds_mote() -> None:
    """A mote kept from an outer world is refused inside a behaviour of an inner world."""
    outer: list[motes.Mote] = []

    def reach(_mote: motes.Mote, _context: motes.Context) -> None:
        outer[0].get("mark")

    inner = motes.World(cells_with(motes.System("reach", "cell", "sequential", reach)))

    def nest(mote: motes.Mote, _context: motes.Context) -> None:
        outer.append(mote)
        inner.step()

    world = motes.World(cells_with(motes.System("nest", "cell", "sequential", nest)))
    with pytest.raises(RuntimeError, match="of their own world"):
        world.step()


def test_a_behaviour_cannot_reenter_its_own_world() -> None:
    """A behaviour calling its own world raises instead of deadlocking."""
    holder: list[motes.World] = []

    def reenter(_mote: motes.Mote, _context: motes.Context) -> None:
        holder[0].count("cell")

    holder.append(motes.World(cells_with(motes.System("reenter", "cell", "sequential", reenter))))
    with pytest.raises(RuntimeError, match="busy"):
        holder[0].step()


def test_errors_map_to_their_exception_classes() -> None:
    """Each engine refusal is a subclass of MotesError, itself a ValueError."""
    world = motes.World(cells_with())
    with pytest.raises(motes.UnknownKindError, match="unknown kind nothing"):
        world.count("nothing")
    with pytest.raises(motes.UnknownFieldError, match="cell has no field nothing"):
        world.read("cell", 0, "nothing")
    with pytest.raises(motes.SnapshotError):
        world.load(b"not a snapshot")
    expect.true(issubclass(motes.SnapshotError, ValueError), "engine errors to be ValueErrors")


def test_a_free_kind_lists_its_living_slots_and_a_spawn_takes_the_lowest_free_slot() -> None:
    """Slots ascend, the killed are absent and a spawn takes the lowest free slot."""

    def reap(mote: motes.Mote, context: motes.Context) -> None:
        # Slot 0 dies first and slot 2 a tick later, so last-freed-first-reused would give slot 2.
        deaths = {(FIRST_SLOT, FIRST_DEATH_TICK), (THIRD_SLOT, SECOND_DEATH_TICK)}
        if (mote.slot, context.tick) in deaths:
            mote.kill()

    walker = motes.Kind("walker")
    world = motes.World(
        motes.WorldSpec(
            motes.CubicLattice([motes.Axis(SIDE, wrap=True)]),
            1,
            [walker],
            [motes.System("reap", "walker", "sequential", reap)],
        ),
    )
    expect.equal(world.slots("walker"), [])
    for x in range(3):
        world.spawn("walker", [float(x)])
    expect.equal(world.slots("walker"), [0, 1, 2])
    world.step()
    expect.equal(world.slots("walker"), [1, 2])
    world.step()
    expect.equal(world.slots("walker"), [1])
    expect.equal(world.count("walker"), len(world.slots("walker")))
    born = world.spawn("walker", [0.0])
    expect.equal(world.slot_of("walker", born), 0)
    expect.equal(world.slots("walker"), [0, 1])


def test_an_anchored_kind_lists_every_cell_and_an_unknown_kind_is_refused() -> None:
    """An anchored kind's living slots are its cells."""
    world = motes.World(cells_with())
    expect.equal(world.slots("cell"), list(range(SIDE)))
    with pytest.raises(motes.UnknownKindError):
        world.slots("nothing")


def test_a_restored_world_continues_the_identical_run() -> None:
    """Restoring a snapshot and running on gives the same bytes as running straight through."""

    def spread(mote: motes.Mote, context: motes.Context) -> None:
        context.transfer("heat", mote.slot, (mote.slot + 1) % SIDE, mote.get("heat") / 2)
        context.rng.next_int(SIDE)

    spec = cells_with(motes.System("spread", "cell", "synchronous", spread))
    world = motes.World(spec)
    world.write("cell", 0, "heat", HEAT)
    world.run(TICKS)
    restored = motes.World.restore(spec, world.serialise())
    world.run(TICKS)
    restored.run(TICKS)
    expect.equal(restored.serialise(), world.serialise())
    expect.equal(restored.tick, TICKS + TICKS)


def test_other_threads_run_while_a_world_steps() -> None:
    """A run releases the interpreter lock, and a second thread's call on the busy world raises."""
    started = threading.Event()
    release = threading.Event()
    outcome: list[BaseException] = []

    def wait(mote: motes.Mote, _context: motes.Context) -> None:
        if mote.slot == 0:
            started.set()
            release.wait()

    world = motes.World(cells_with(motes.System("wait", "cell", "sequential", wait)))
    runner = threading.Thread(target=world.step)
    runner.start()
    started.wait()
    try:
        world.count("cell")
    except RuntimeError as error:
        outcome.append(error)
    release.set()
    runner.join()
    expect.equal(len(outcome), 1)
    expect.equal(world.tick, 1)


def test_the_readme_example_runs_as_it_says() -> None:
    """The README's example is readme_example.py, and its results are as its comments state."""
    example = Path(__file__).with_name("readme_example.py").read_text(encoding="utf-8")
    readme = (Path(__file__).resolve().parents[1] / "README.md").read_text(encoding="utf-8")
    body = example.split('"""', 2)[2].lstrip("\n")
    expect.true(f"```python\n{body}```" in readme, "the README to hold the example verbatim")
    module = importlib.import_module(".readme_example", __package__)
    expect.equal(module.total, README_HEAT)
    expect.true(module.identical, "the restored world to match")


def test_the_functions_round_as_the_engine() -> None:
    """The deterministic functions and the generator are the engine's."""
    expect.equal(motes.DEFAULT_QUANTUM, motes.exact_power_of_two(-20))
    with pytest.raises(motes.InvalidArgumentError):
        motes.sin(motes.MAX_TRIG_ARGUMENT * 2)
    rng = motes.Rng(1)
    state = rng.state()
    first = rng.next_u32()
    expect.equal(motes.Rng.from_state(state).next_u32(), first)
    expect.equal(motes.seed_state(1), state)
    expect.equal(motes.settle_transfers([1.0, 0.0], [(0, 1, 1.0)], 1.0), [-1.0, 1.0])


def test_focus_region_identifier_keyword_is_region_id() -> None:
    """FocusRegion, add_focus and remove_focus take and expose the identifier as region_id."""
    region = motes.FocusRegion(region_id=FOCUS_REGION_ID, center=PROBE_CELL, radius=1)
    expect.equal(region.region_id, FOCUS_REGION_ID)
    expect.equal(
        repr(region), f"FocusRegion(region_id={FOCUS_REGION_ID}, center={PROBE_CELL}, radius=1)"
    )
    world = motes.World(
        motes.WorldSpec(
            motes.TopopolisSpace.canonical_macro(),
            1,
            [
                motes.Kind(
                    "seg",
                    anchored=True,
                    chunk_size=SPARSE_CHUNK,
                    fields={"energy": motes.Field("f64")},
                )
            ],
            [],
        )
    )
    world.add_focus(region_id=FOCUS_REGION_ID, center=PROBE_CELL, radius=1)
    expect.equal(world.focus_regions(), [motes.FocusRegion(FOCUS_REGION_ID, PROBE_CELL, 1)])
    expect.true(world.remove_focus(region_id=FOCUS_REGION_ID), "remove_focus accepts region_id")


def test_topopolis_spec_binds_arguments_as_python_does() -> None:
    """TopopolisSpec binds ten defaulted parameters by position or keyword and refuses misuse."""
    build: Callable[..., object] = motes.TopopolisSpec
    default = motes.TopopolisSpec()
    expect.equal(default.segments, CANONICAL_SEGMENTS)
    expect.equal(motes.TopopolisSpec(TOPOPOLIS_STRANDS).strands, TOPOPOLIS_STRANDS)
    expect.equal(
        motes.TopopolisSpec(TOPOPOLIS_STRANDS, segments=TOPOPOLIS_SEGMENTS),
        motes.TopopolisSpec(strands=TOPOPOLIS_STRANDS, segments=TOPOPOLIS_SEGMENTS),
    )
    with pytest.raises(TypeError, match="multiple values for argument 'strands'"):
        build(TOPOPOLIS_STRANDS, strands=TOPOPOLIS_STRANDS)
    with pytest.raises(TypeError, match="unexpected keyword argument 'sides'"):
        build(sides=1)
    with pytest.raises(TypeError, match="takes at most"):
        build(*range(TOPOPOLIS_PARAMETER_COUNT + 1))
    with pytest.raises(TypeError, match="argument 'twists'"):
        build(twists="two")
    with pytest.raises(motes.OutOfRangeError, match="argument 'segments'"):
        build(segments=-1)


def test_cell_id_validation_rejects_bools_negatives_and_values_above_max_cell_id() -> None:
    """64-bit CellId inputs validate 0 <= id < 2^53 and reject bools, negatives, and overflow."""
    expect.equal(motes.MAX_CELL_ID, EXPECTED_MAX_CELL_ID)
    expect.equal(motes.Link(motes.MAX_CELL_ID).target, EXPECTED_MAX_CELL_ID)
    expect.equal(motes.FocusRegion(0, motes.MAX_CELL_ID, 1).center, EXPECTED_MAX_CELL_ID)
    expect.equal(motes.TopopolisCoord(motes.MAX_CELL_ID).segment, EXPECTED_MAX_CELL_ID)

    for bad_bool in (True, False):
        with pytest.raises(TypeError):
            motes.Link(bad_bool)
        with pytest.raises(TypeError):
            motes.settle_transfers_sparse({bad_bool: 1.0}, [], 1.0)

    for bad_int in (-1, motes.MAX_CELL_ID + 1, OVERFLOW_CELL_ID):
        with pytest.raises(motes.OutOfRangeError):
            motes.Link(bad_int)
        with pytest.raises(motes.OutOfRangeError):
            motes.FocusRegion(0, bad_int, 1)
        with pytest.raises(motes.OutOfRangeError):
            motes.settle_transfers_sparse({bad_int: 1.0}, [], 1.0)


def test_network_space_links_and_topology() -> None:
    """NetworkSpace supports explicit topology, small-world generation, and multi-channel links."""
    net = motes.NetworkSpace([[1], [0, 2], [1]], 2, [0.0, 0.0, 1.0, 0.0, 2.0, 0.0])
    linked = net.with_links([(0, motes.Link(2, motes.CH_COMMS, DELAY_TICKS))])
    expect.equal(linked.cell_count, NETWORK_NODES)
    expect.equal(linked.kind.kind, "network")
    expect.equal(linked.kind.node_count, NETWORK_NODES)
    expect.equal(linked.links(0, motes.CH_COMMS), [motes.Link(2, motes.CH_COMMS, DELAY_TICKS)])
    expect.equal(linked.links(0), [motes.Link(2, motes.CH_COMMS, DELAY_TICKS)])
    expect.equal(linked.neighbours(0), [1])
    rebuilt = motes.NetworkSpace.from_topology(
        net.topology,
        2,
        [0.0, 0.0, 1.0, 0.0, 2.0, 0.0],
    )
    expect.equal(rebuilt.neighbours(1), [0, 2])
    sw = motes.NetworkSpace.small_world(
        SMALL_WORLD_COUNT,
        2,
        0.25,
        motes.Rng(SMALL_WORLD_SEED),
    )
    expect.equal(sw.cell_count, SMALL_WORLD_COUNT)
    expect.equal(sw.kind.kind, "network")


def test_topopolis_canonical_1_8m_space_geometry() -> None:
    """Canonical 1.8M TopopolisSpace answers coordinates, 3D frames, links, and light delays."""
    topo = motes.TopopolisSpace.canonical_macro()
    expect.equal(topo.cell_count, CANONICAL_SEGMENTS)
    expect.equal(topo.segment_stride, 1)
    expect.equal(topo.kind.kind, "topopolis")
    expect.true(topo.total_length_miles > 0.0, "positive topopolis length")
    expect.true(topo.total_surface_sq_miles > 0.0, "positive interior surface area")

    coord = topo.decode(PROBE_CELL)
    expect.equal(topo.cell_id(coord), PROBE_CELL)
    center = topo.centerline_au(SAMPLE_SEGMENT_POS)
    tangent, normal_1, normal_2 = topo.frame_at(SAMPLE_SEGMENT_POS)
    surface = topo.point_3d_au(SAMPLE_SEGMENT_POS, SAMPLE_THETA, SAMPLE_RADIAL)
    lengths = (len(center), len(tangent), len(normal_1), len(normal_2), len(surface))
    expect.equal(lengths, (3, 3, 3, 3, 3))
    dock = topo.dock_segment(0)
    expect.true(topo.along_tube_miles(0, dock) >= 0.0, "finite along-tube distance")
    expect.true(topo.light_delay_ticks(0, REMOTE_CELL) > 0, "positive cross-knot light delay")
    expect.true(len(topo.neighbours(PROBE_CELL)) > 0, "topopolis neighbours present")
    expect.true(
        any(link.channel == motes.CH_RIVER for link in topo.links(PROBE_CELL)),
        "topopolis links include river channel",
    )


def test_topopolis_sparse_chunks_focus_and_delayed_signals() -> None:
    """1.8M TopopolisSpace runs sparse chunks, active focus, and delayed signals in O(1)."""
    topo = motes.TopopolisSpace.canonical_macro()

    def propagate(mote: motes.Mote, context: motes.Context) -> None:
        slot = mote.slot
        if context.tick == 0 and slot == PROBE_CELL:
            context.emit(
                motes.Signal(
                    2,
                    slot,
                    REMOTE_CELL,
                    channel=motes.CH_COMMS,
                    kind=1,
                    payload=[SIGNAL_PAYLOAD, 0.0, 0.0, 0.0],
                ),
            )
        delta = sum(sig.payload[0] for sig in context.signals_here())
        if delta != 0.0:
            mote.set("alert", mote.get("alert") + delta)
        if slot == PROBE_CELL:
            next_seg = (slot + 1) % CANONICAL_SEGMENTS
            context.transfer("energy", slot, next_seg, TRANSFER_AMOUNT)

    seg = motes.Kind(
        "seg",
        anchored=True,
        chunk_size=SPARSE_CHUNK,
        fields={
            "energy": motes.Field("f64", 1.0, quantum=0.125),
            "alert": motes.Field("f64"),
        },
    )
    spec = motes.WorldSpec(
        topo,
        1,
        [seg],
        [motes.System.active("propagate", "seg", "synchronous", 1, propagate)],
    )
    world = motes.World(spec)
    expect.true(world.is_anchored("seg"), "sparse anchored kind reports anchored")
    world.add_focus(1, PROBE_CELL, 1)
    expect.equal(world.focus_regions(), [motes.FocusRegion(1, PROBE_CELL, 1)])
    world.step()
    expect.equal(world.pending_signal_count(), 1)
    expect.equal(len(world.pending_signals()), 1)
    expect.true(world.materialised_chunk_count("seg") > 0, "active focus materialised chunks")
    expect.true(len(world.materialised_cells("seg")) < CANONICAL_SEGMENTS, "sparse stay small")
    expect.equal(world.read_cells("seg", "energy", [PROBE_CELL, PROBE_CELL + 1]), [0.75, 1.25])

    world.step()
    expect.equal(world.read("seg", REMOTE_CELL, "alert"), 0.0)
    world.step()
    expect.equal(world.read("seg", REMOTE_CELL, "alert"), SIGNAL_PAYLOAD)
    expect.true(world.remove_focus(1), "remove_focus returns True when present")
    world.wake_cell(REMOTE_CELL)
    expect.equal(world.woken_cells(), [REMOTE_CELL])
    expect.equal(dict(world.edited_cells("seg", "alert")), {REMOTE_CELL: SIGNAL_PAYLOAD})
    expect.true(world.materialised_total("seg", "alert") == SIGNAL_PAYLOAD, "sparse total matches")
    _ = world.compact_kind("seg")

    restored = motes.World.restore(spec, world.serialise())
    expect.equal(restored.serialise(), world.serialise())


def test_orbital_system_space_positions_and_light_delay() -> None:
    """OrbitalSystemSpace tracks bodies, Keplerian positions, and light-speed delays."""
    bodies = [
        motes.OrbitalBodySpec("Eta Leporis", motes.OrbitalBodyKind.Star, 0.0, 0.0, 0.0, 0.0),
        motes.OrbitalBodySpec("Quin", motes.OrbitalBodyKind.RockyDead, ORBITAL_AU, 0.0, 0.01, 0.0),
        motes.OrbitalBodySpec(
            "Sector 0",
            motes.OrbitalBodyKind.TopopolisSector,
            ORBITAL_AU,
            1.0,
            0.002,
            0.02,
        ),
        motes.OrbitalBodySpec(
            "Dock 0",
            motes.OrbitalBodyKind.SpaceDock,
            ORBITAL_AU,
            2.0,
            0.002,
            0.0,
        ),
    ]
    orbital = motes.OrbitalSystemSpace("Eta Leporis", bodies)
    expect.equal(orbital.star_name, "Eta Leporis")
    expect.equal(len(orbital.bodies), 4)
    expect.equal(orbital.sector_start, 2)
    expect.equal(orbital.sector_count, 1)
    expect.equal(orbital.dock_start, 3)
    expect.equal(orbital.dock_count, 1)
    expect.equal(orbital.kind.kind, "orbitalSystem")
    pos = orbital.position_at_tick(1, ORBITAL_TICK)
    expect.equal(len(pos), 3)
    expect.true(orbital.light_delay_ticks(0, 2, ORBITAL_TICK) > 0, "positive orbital delay")


def test_settle_transfers_sparse_supports_64bit_cells_and_mappings() -> None:
    """settle_transfers_sparse accepts arbitrary Mapping[int, float] including 2^53 - 1 cells."""
    balances = _DictMapping({motes.MAX_CELL_ID: 10.0, 5: 1.0})
    settled = motes.settle_transfers_sparse(balances, [(motes.MAX_CELL_ID, 5, 2.5)], 0.5)
    expect.equal(settled, {motes.MAX_CELL_ID: -2.5, 5: 2.5})
    with pytest.raises(TypeError):
        motes.settle_transfers_sparse(cast("Mapping[int, float]", [1.0, 2.0]), [], 1.0)


def test_atlas_multi_tier_stepping_coupling_hooks_and_mota_snapshot() -> None:
    """Atlas couples tiers via LedgerBinding, Python TierCoupling hooks, and MOTA snapshots."""
    events: list[tuple[str, int]] = []

    def sync_down(
        tiers: list[motes.CouplingTier],
        watermarks: motes.CouplingWatermarks,
        tick: int,
    ) -> None:
        events.append(("down", tick))
        watermarks[(1, 0)] = tick
        expect.equal(watermarks.get((1, 0)), tick)
        expect.true((1, 0) in watermarks, "watermark present after insert")
        tiers[1].write("fine", 0, "note", float(tick + 1))

    def sync_up(
        tiers: list[motes.CouplingTier],
        watermarks: motes.CouplingWatermarks,
        tick: int,
    ) -> None:
        events.append(("up", tick))
        child_val = tiers[1].read("fine", 0, "note")
        tiers[0].write("coarse", 0, "summary", child_val)
        expect.equal(watermarks[(1, 0)], tick - 1)
        del watermarks[(1, 0)]
        expect.equal(len(watermarks), 0)

    coarse_spec = motes.WorldSpec(
        motes.CubicLattice([motes.Axis(2, wrap=True)]),
        1,
        [
            motes.Kind(
                "coarse",
                anchored=True,
                fields={
                    "heat": motes.Field("f64", 10.0, quantum=0.5),
                    "summary": motes.Field("f64"),
                },
            ),
        ],
    )
    fine_spec = motes.WorldSpec(
        motes.CubicLattice([motes.Axis(4, wrap=True)]),
        2,
        [
            motes.Kind(
                "fine",
                anchored=True,
                chunk_size=2,
                fields={
                    "heat": motes.Field("f64", 5.0, quantum=0.5),
                    "note": motes.Field("f64"),
                },
            ),
        ],
    )
    ledger = motes.LedgerBinding("coarse", "heat", "fine", "heat", 0.5)
    coupling = motes.TierCoupling(
        "coarse_fine",
        0,
        1,
        period_ratio=2,
        ledgers=[ledger],
        sync_down=sync_down,
        sync_up=sync_up,
    )
    atlas = motes.Atlas(motes.AtlasSpec([coarse_spec, fine_spec], [coupling]))
    expect.equal(atlas.tier_count, 2)
    atlas.run(2)
    expect.equal(events, [("down", 0), ("up", 1)])
    expect.equal(atlas.tick, 2)
    expect.equal(atlas.tier(0).read("coarse", 0, "summary"), 1.0)
    expect.equal(atlas.watermarks(), {})

    snap = atlas.serialise()
    expect.equal(snap[:MOTA_MAGIC_BYTES], MOTA_MAGIC)
    restored = motes.Atlas.restore(atlas.spec, snap)
    atlas.run(2)
    restored.run(2)
    expect.equal(restored.serialise(), atlas.serialise())

    def failing_down(
        _tiers: list[motes.CouplingTier],
        _watermarks: motes.CouplingWatermarks,
        _tick: int,
    ) -> None:
        failure = BehaviourError("coupling failed")
        raise failure

    failing_atlas = motes.Atlas(
        motes.AtlasSpec(
            [coarse_spec, fine_spec],
            [motes.TierCoupling("fail", 0, 1, sync_down=failing_down)],
        ),
    )
    with pytest.raises(BehaviourError, match="coupling failed"):
        failing_atlas.step()


CONTINUOUS_LONG = 10.0
CONTINUOUS_SHORT = 4.5
CONTINUOUS_CELLS = 50
CONTINUOUS_NEAR_END = 9.5
CONTINUOUS_INSIDE = 4.25
CONTINUOUS_HALF = 0.5
CONTINUOUS_SPLIT = 0.75
CONTINUOUS_RADIUS = 1.5
CONTINUOUS_FAR = 6.0


def _strip() -> motes.ContinuousSpace:
    return motes.ContinuousSpace(
        [
            motes.ContinuousAxis(CONTINUOUS_LONG, wrap=True),
            motes.ContinuousAxis(CONTINUOUS_SHORT),
        ],
        1.0,
    )


def test_a_continuous_space_folds_refuses_and_describes_itself() -> None:
    """A continuous space folds wrapped axes, refuses points off a bounded one, and its kind has a dict form."""
    space = _strip()
    expect.equal(space.cell_count, CONTINUOUS_CELLS)
    expect.equal(space.dimensions, 2)
    expect.equal(space.bin, 1.0)
    expect.equal(
        space.axes,
        [
            motes.ContinuousAxis(CONTINUOUS_LONG, wrap=True),
            motes.ContinuousAxis(CONTINUOUS_SHORT, wrap=False),
        ],
    )
    expect.equal(space.kind.kind, "continuous")
    expect.equal(
        space.kind,
        motes.SpaceKind.continuous(
            [
                motes.ContinuousAxis(CONTINUOUS_LONG, wrap=True),
                motes.ContinuousAxis(CONTINUOUS_SHORT),
            ],
            1.0,
        ),
    )
    expect.equal(
        space.kind.to_dict(),
        {
            "kind": "continuous",
            "axes": [
                {"extent": CONTINUOUS_LONG, "wrap": True},
                {"extent": CONTINUOUS_SHORT, "wrap": False},
            ],
            "bin": 1.0,
        },
    )
    expect.equal(
        space.fold_point([-CONTINUOUS_HALF, CONTINUOUS_INSIDE]),
        [CONTINUOUS_NEAR_END, CONTINUOUS_INSIDE],
    )
    with pytest.raises(motes.InvalidArgumentError):
        space.fold_point([0.0, CONTINUOUS_SHORT])
    with pytest.raises(motes.InvalidArgumentError):
        space.fold_point([float("nan"), 0.0])
    expect.equal(
        space.squared_distance([CONTINUOUS_HALF, 1.0], [CONTINUOUS_NEAR_END, 1.0]),
        1.0,
    )
    expect.equal(space.cell_containing([0.0, CONTINUOUS_SHORT]), None)
    with pytest.raises(motes.InvalidSpecError):
        motes.ContinuousSpace([], 1.0)
    with pytest.raises(motes.InvalidSpecError):
        motes.ContinuousSpace([motes.ContinuousAxis(1.0, wrap=True)], 0.0)


def test_the_world_and_a_behaviour_find_free_motes_within_a_radius() -> None:
    """Radius queries go the short way round a wrapped axis, include the boundary, and positions of others are readable."""
    seen: list[tuple[list[int], list[list[float]]]] = []

    def look(mote: motes.Mote, context: motes.Context) -> None:
        if mote.slot == 0:
            near = context.within_radius("particle", mote.position, CONTINUOUS_RADIUS)
            seen.append((near, [context.position_of("particle", slot) for slot in near]))

    world = motes.World(
        motes.WorldSpec(
            _strip(),
            1,
            [motes.Kind("particle")],
            [motes.System("look", "particle", "synchronous", look)],
        ),
    )
    world.spawn("particle", [CONTINUOUS_HALF, 1.0])
    world.spawn("particle", [CONTINUOUS_NEAR_END, 1.0])
    world.spawn("particle", [CONTINUOUS_FAR, 1.0])
    world.spawn("particle", [CONTINUOUS_HALF, 1.0 + CONTINUOUS_RADIUS])
    expect.equal(
        world.within_radius("particle", [CONTINUOUS_HALF, 1.0], CONTINUOUS_RADIUS),
        [0, 1, 3],
    )
    expect.equal(
        world.within_radius("particle", [-CONTINUOUS_SPLIT, 1.0], CONTINUOUS_HALF),
        [1],
    )
    expect.equal(world.within_radius("particle", [CONTINUOUS_HALF, 1.0], 0.0), [0])
    with pytest.raises(motes.InvalidArgumentError):
        world.within_radius("particle", [CONTINUOUS_HALF, 1.0], -1.0)
    world.step()
    expect.equal(
        seen,
        [
            (
                [0, 1, 3],
                [
                    [CONTINUOUS_HALF, 1.0],
                    [CONTINUOUS_NEAR_END, 1.0],
                    [CONTINUOUS_HALF, 1.0 + CONTINUOUS_RADIUS],
                ],
            ),
        ],
    )


def test_a_radius_query_is_refused_for_an_anchored_kind_and_on_discrete_cells() -> None:
    """An anchored kind and a space of discrete cells have no radius query."""
    anchored = motes.World(cells_with())
    with pytest.raises(motes.NotAllowedError):
        anchored.within_radius("cell", [0.0], 1.0)
    lattice = motes.World(
        motes.WorldSpec(
            motes.CubicLattice([motes.Axis(SIDE, wrap=True)]),
            1,
            [motes.Kind("walker")],
            [],
        ),
    )
    lattice.spawn("walker", [0.0])
    with pytest.raises(motes.NotAllowedError):
        lattice.within_radius("walker", [0.0], 1.0)
