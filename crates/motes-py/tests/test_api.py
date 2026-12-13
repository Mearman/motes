# Copyright 2026 Joseph Mearman
"""The Python glue: callbacks, errors, the reused mote object, snapshots and the README example."""

from __future__ import annotations

import importlib
import threading
from pathlib import Path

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
