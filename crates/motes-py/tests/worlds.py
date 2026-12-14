# Copyright 2026 Joseph Mearman
"""The shared worlds of crates/motes-fixtures, written as Python behaviours."""

from __future__ import annotations

import base64
import math
import struct
from typing import TYPE_CHECKING

import motes

if TYPE_CHECKING:
    from collections.abc import Callable

PROBED_TICKS = 60
MIDDLE_TICKS = 7
TICK_COUNTS = (0, 1, MIDDLE_TICKS, PROBED_TICKS)
SNAPSHOT_DIGITS = 3
STEP_CHOICES = 3


def bits(value: float) -> str:
    """Return a float's IEEE 754 bit pattern in 16 hex digits, or NaN."""
    if math.isnan(value):
        return "NaN"
    return struct.pack(">d", value).hex()


def torus(side: int, neighbourhood: str) -> motes.CubicLattice:
    """Return a square torus of a side with a neighbourhood, "moore" or "von-neumann"."""
    return motes.CubicLattice(
        [motes.Axis(side, wrap=True), motes.Axis(side, wrap=True)],
        neighbourhood,
    )


def wander_on_torus(mote: motes.Mote, context: motes.Context, side: float) -> None:
    """Move a mote one random step, folding the point back into the torus."""
    x, y = mote.position[:2]
    step_x = context.rng.next_int(STEP_CHOICES)
    step_y = context.rng.next_int(STEP_CHOICES)
    mote.move_to([(x + step_x - 1.0 + side) % side, (y + step_y - 1.0 + side) % side])


RICH_SIDE = 8
WATER_QUANTUM = 0.0625
DIFFUSION_SHARE = 8.0
BREED_ENERGY = 6.0
NEWBORN_ENERGY = 3.0
GROWTH_CHOICES = 4
GROW_PERIOD = 3
INITIAL_WATER = 100.0
SECOND_WATER_CELL = 27
SECOND_WATER_AMOUNT = 50.5
WALKER_COUNT = 5
WALKER_ENERGY = 4.0
SECOND_RICH_SEED = 7


def rich(seed: int) -> motes.World:
    """Return the rich world of a seed at tick 0, its water and walkers placed."""
    space = torus(RICH_SIDE, "moore")

    def diffuse(mote: motes.Mote, context: motes.Context) -> None:
        amount = mote.get("water") / DIFFUSION_SHARE
        for neighbour in space.neighbours(mote.slot):
            context.transfer("water", mote.slot, neighbour, amount)

    def wander(mote: motes.Mote, context: motes.Context) -> None:
        x, y = mote.position[:2]
        step_x = context.rng.next_int(STEP_CHOICES)
        step_y = context.rng.next_int(STEP_CHOICES)
        mote.move_to([x + step_x - 1.0, y + step_y - 1.0])
        energy = mote.get("energy") - 1.0
        gain = context.rng.next_int(STEP_CHOICES)
        mote.set("energy", energy + gain)
        if mote.get("energy") > BREED_ENERGY:
            context.spawn("walker", [x, y], {"energy": NEWBORN_ENERGY})
            mote.set("energy", NEWBORN_ENERGY)
        elif mote.get("energy") <= 0.0:
            mote.kill()

    def grow(mote: motes.Mote, context: motes.Context) -> None:
        mote.set("soil", mote.get("soil") + context.rng.next_int(GROWTH_CHOICES))

    world = motes.World(
        motes.WorldSpec(
            space,
            seed,
            [
                motes.Kind(
                    "cell",
                    anchored=True,
                    fields={
                        "soil": motes.Field("i32"),
                        "water": motes.Field("f64", quantum=WATER_QUANTUM),
                    },
                ),
                motes.Kind("walker", fields={"energy": motes.Field("f64", WALKER_ENERGY)}),
            ],
            [
                motes.System("diffuse", "cell", "synchronous", diffuse),
                motes.System("wander", "walker", "sequential", wander),
                motes.System("grow", "cell", "sequential", grow, period=GROW_PERIOD),
            ],
        ),
    )
    world.write("cell", 0, "water", INITIAL_WATER)
    world.write("cell", SECOND_WATER_CELL, "water", SECOND_WATER_AMOUNT)
    for index in range(WALKER_COUNT):
        world.spawn("walker", [float(index), float(index)])
    return world


TERRAIN_SIDE = 40
CHUNK = 64
TERRAIN_SEED = 99
NOISE_SCALE = 9.0
HEIGHT_RANGE = 100.0
OCTAVES = 3
HEIGHT_QUANTUM = 0.125
MARK_CHOICES = 3
DROP_THRESHOLD = 20.0
DIG_AMOUNT = 0.5
DIG_PERIOD = 5
PROBED_HEIGHT_CELL = 5
PROBED_MARK_CELL = 777


def height(
    cell: int,
    space: (
        motes.CubicLattice
        | motes.HexLattice
        | motes.GeodesicSphere
        | motes.SmallWorld
        | motes.NetworkSpace
        | motes.TopopolisSpace
        | motes.OrbitalSystemSpace
    ),
    seed: int,
) -> float:
    """Return the generated height of a cell: fractal noise over its centre."""
    x, y = space.centre_of(cell)[:2]
    return motes.fractal_noise(seed, [x / NOISE_SCALE, y / NOISE_SCALE], OCTAVES) * HEIGHT_RANGE


def generated() -> motes.World:
    """Return a generated terrain at tick 0, dug every fifth tick."""
    space = torus(TERRAIN_SIDE, "von-neumann")

    def dig(mote: motes.Mote, context: motes.Context) -> None:
        mote.set("mark", mote.get("mark") + context.rng.next_int(MARK_CHOICES))
        neighbours = space.neighbours(mote.slot)
        lowest = neighbours[0]
        for cell in neighbours:
            if context.read("ground", cell, "height") < context.read("ground", lowest, "height"):
                lowest = cell
        if context.read("ground", lowest, "height") < mote.get("height") - DROP_THRESHOLD:
            context.transfer("height", mote.slot, lowest, DIG_AMOUNT)

    terrain = motes.Generator(TERRAIN_SEED, CHUNK, height)
    ground = motes.Kind(
        "ground",
        anchored=True,
        chunk_size=CHUNK,
        fields={
            "height": motes.Field("f64", quantum=HEIGHT_QUANTUM, generator=terrain),
            "mark": motes.Field("i32"),
        },
    )
    mark = motes.System("mark", "ground", "synchronous", dig, period=DIG_PERIOD)
    return motes.World(motes.WorldSpec(space, 1, [ground], [mark]))


OCCUPANTS_SIDE = 5
OCCUPANTS_WALKERS = 12
OCCUPANTS_SEED = 4


def occupants() -> motes.World:
    """Return walkers that count the crowd in their cell, at tick 0."""

    def wander(mote: motes.Mote, context: motes.Context) -> None:
        wander_on_torus(mote, context, float(OCCUPANTS_SIDE))
        crowd = len(context.occupants("walker", mote.cell or 0))
        mote.set("tag", mote.get("tag") + crowd)

    world = motes.World(
        motes.WorldSpec(
            torus(OCCUPANTS_SIDE, "von-neumann"),
            OCCUPANTS_SEED,
            [motes.Kind("walker", fields={"tag": motes.Field("i32")})],
            [motes.System("wander", "walker", "sequential", wander)],
        ),
    )
    for index in range(OCCUPANTS_WALKERS):
        world.spawn("walker", [float(index % OCCUPANTS_SIDE), float(index // OCCUPANTS_SIDE)])
    return world


CROSS_SIDE = 4
CROSS_WALKERS = 6
CROSS_SEED = 6
CROSS_WATER_QUANTUM = 0.5


def cross_writes() -> motes.World:
    """Return walkers that trample the patches they stand on, at tick 0."""

    def trample(mote: motes.Mote, context: motes.Context) -> None:
        wander_on_torus(mote, context, float(CROSS_SIDE))
        cell = mote.cell or 0
        context.write("patch", cell, "mud", context.read("patch", cell, "mud") + 1.0)

    world = motes.World(
        motes.WorldSpec(
            torus(CROSS_SIDE, "von-neumann"),
            CROSS_SEED,
            [
                motes.Kind(
                    "patch",
                    anchored=True,
                    fields={
                        "mud": motes.Field("i32"),
                        "water": motes.Field("f64", quantum=CROSS_WATER_QUANTUM),
                    },
                ),
                motes.Kind("walker", fields={"life": motes.Field("i32", 1.0)}),
            ],
            [motes.System("trample", "walker", "sequential", trample)],
        ),
    )
    for index in range(CROSS_WALKERS):
        world.spawn("walker", [float(index % CROSS_SIDE), float(index // CROSS_SIDE)])
    return world


def entry(
    make: Callable[[], motes.World],
    probe: Callable[[motes.World], list[float]],
) -> dict[str, object]:
    """Return snapshots after each tick count and probes after every tick of a run."""
    snapshots: dict[str, str] = {}
    for ticks in TICK_COUNTS:
        world = make()
        world.run(ticks)
        key = str(ticks).zfill(SNAPSHOT_DIGITS)
        snapshots[key] = base64.b64encode(world.serialise()).decode("ascii")
    world = make()
    probes: list[list[str]] = []
    for _ in range(PROBED_TICKS):
        world.step()
        probes.append([bits(value) for value in probe(world)])
    return {"probesAfterEachTick": probes, "snapshots": snapshots}


def rich_probe(world: motes.World) -> list[float]:
    """Return water and soil totals, the walker count and their energy."""
    return [
        world.total("cell", "water"),
        world.total("cell", "soil"),
        float(world.count("walker")),
        world.total("walker", "energy"),
    ]


def generated_probe(world: motes.World) -> list[float]:
    """Return height and mark totals and one cell of each."""
    return [
        world.total("ground", "height"),
        world.total("ground", "mark"),
        world.read("ground", PROBED_HEIGHT_CELL, "height"),
        world.read("ground", PROBED_MARK_CELL, "mark"),
    ]


def occupants_probe(world: motes.World) -> list[float]:
    """Return the tag total and the crowd of every cell."""
    cells = OCCUPANTS_SIDE * OCCUPANTS_SIDE
    crowds = [float(len(world.occupants("walker", cell))) for cell in range(cells)]
    return [world.total("walker", "tag"), *crowds]


def cross_probe(world: motes.World) -> list[float]:
    """Return the mud total, the walker count and every walker's position."""
    values = [world.total("patch", "mud"), float(world.count("walker"))]
    for slot in range(CROSS_WALKERS):
        values.extend(world.position_of("walker", slot))
    return values


SPARSE_SIDE = 128
SPARSE_CHUNK = 16
SPARSE_GEN_SEED = 42
SPARSE_WORLD_SEED = 5
SPARSE_ENERGY_QUANTUM = 0.125
SPARSE_MOD = 8
SPARSE_HALF = 0.5
SPARSE_ACTIVE_SLOT = 10
SPARSE_TARGET_SLOT = 90
SPARSE_TRANSFER_AMOUNT = 0.25
SPARSE_DELIVER_TICK = 2
SPARSE_ALERT_PAYLOAD = 1.5


def sparse_energy(cell: int, _space: object, _seed: int) -> float:
    """Return initial sparse segment energy for the sparse-signals golden world."""
    return float((cell % SPARSE_MOD) + 1) * SPARSE_HALF


def sparse_signals() -> motes.World:
    """Return a 1D sparse-kind world using active scoping, focus regions, and delayed signals."""
    space = motes.CubicLattice([motes.Axis(SPARSE_SIDE, wrap=True)], "von-neumann")

    def ping(mote: motes.Mote, context: motes.Context) -> None:
        slot = mote.slot
        if context.tick == 0 and slot == SPARSE_ACTIVE_SLOT:
            context.emit(
                motes.Signal(
                    SPARSE_DELIVER_TICK,
                    slot,
                    SPARSE_TARGET_SLOT,
                    channel=0,
                    kind=1,
                    payload=[SPARSE_ALERT_PAYLOAD, 0.0, 0.0, 0.0],
                ),
            )
        added = sum(sig.payload[0] for sig in context.signals_here())
        if added != 0.0:
            mote.set("alert", mote.get("alert") + added)
        if slot == SPARSE_ACTIVE_SLOT:
            next_cell = (slot + 1) % SPARSE_SIDE
            context.transfer("energy", slot, next_cell, SPARSE_TRANSFER_AMOUNT)

    seg = motes.Kind(
        "seg",
        anchored=True,
        chunk_size=SPARSE_CHUNK,
        fields={
            "energy": motes.Field(
                "f64",
                quantum=SPARSE_ENERGY_QUANTUM,
                generator=motes.Generator(SPARSE_GEN_SEED, SPARSE_CHUNK, sparse_energy),
            ),
            "alert": motes.Field("f64"),
        },
    )
    ping_system = motes.System.active("ping", "seg", "synchronous", 1, ping)
    world = motes.World(motes.WorldSpec(space, SPARSE_WORLD_SEED, [seg], [ping_system]))
    world.add_focus(0, SPARSE_ACTIVE_SLOT, 1)
    return world


def sparse_signals_probe(world: motes.World) -> list[float]:
    """Return active-cell energies, delayed-signal alert, and chunk count."""
    return [
        world.read("seg", SPARSE_ACTIVE_SLOT, "energy"),
        world.read("seg", SPARSE_ACTIVE_SLOT + 1, "energy"),
        world.read("seg", SPARSE_TARGET_SLOT, "alert"),
        float(world.materialised_chunk_count("seg")),
    ]


def golden_worlds() -> dict[str, dict[str, object]]:
    """Return every golden world entry, computed with Python behaviours."""
    return {
        "cross writes": entry(cross_writes, cross_probe),
        "generated": entry(generated, generated_probe),
        "occupants": entry(occupants, occupants_probe),
        "rich seed 1": entry(lambda: rich(1), rich_probe),
        "rich seed 7": entry(lambda: rich(SECOND_RICH_SEED), rich_probe),
        "sparse signals": entry(sparse_signals, sparse_signals_probe),
    }
