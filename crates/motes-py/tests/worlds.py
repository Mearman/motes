# Copyright 2026 Joseph Mearman
"""The shared worlds of crates/motes-fixtures, written as Python behaviours."""

from __future__ import annotations

import base64
import math
import struct
from typing import TYPE_CHECKING, Union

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
        | motes.ContinuousSpace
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


RADIUS_KIND = "particle"
RADIUS_CHARGE = "charge"
RADIUS_PARTICLES = 10
RADIUS = 1.75
RADIUS_PROBE_CENTRE = (0.25, 1.5, 4.5)
RADIUS_EXTENTS = (6.0, 4.0, 5.0)
RADIUS_BOUNDED_AXIS = 1
RADIUS_BIN = 1.25
RADIUS_QUANTUM = 0.0625
RADIUS_STEP = 0.375
RADIUS_SHARE = 0.125
RADIUS_SEED = 11
RADIUS_PLACEMENT = (0.625, 0.375, 0.5)
RADIUS_CHARGE_STEP = 2.5


def radius_step(context: motes.Context, value: float, extent: float | None) -> float:
    """Return a coordinate moved a step; a step off the bounded axis is taken the other way."""
    offset = (context.rng.next_int(STEP_CHOICES) - 1.0) * RADIUS_STEP
    moved = value + offset
    if extent is not None and (moved < 0.0 or moved >= extent):
        return value - offset
    return moved


def radius() -> motes.World:
    """Return particles that jostle and share a conserved charge within a radius, at tick 0."""

    def jostle(mote: motes.Mote, context: motes.Context) -> None:
        mote.move_to(
            [
                radius_step(
                    context,
                    value,
                    RADIUS_EXTENTS[axis] if axis == RADIUS_BOUNDED_AXIS else None,
                )
                for axis, value in enumerate(mote.position)
            ],
        )

    def share(mote: motes.Mote, context: motes.Context) -> None:
        slot = mote.slot
        position = mote.position
        own = mote.get(RADIUS_CHARGE)
        for other in context.within_radius(RADIUS_KIND, position, RADIUS):
            if other == slot:
                continue
            there = context.position_of(RADIUS_KIND, other)
            share = RADIUS_SHARE if there[0] > position[0] else RADIUS_SHARE / 2.0
            context.transfer(RADIUS_CHARGE, slot, other, own * share)

    space = motes.ContinuousSpace(
        [
            motes.ContinuousAxis(extent, wrap=axis != RADIUS_BOUNDED_AXIS)
            for axis, extent in enumerate(RADIUS_EXTENTS)
        ],
        RADIUS_BIN,
    )
    world = motes.World(
        motes.WorldSpec(
            space,
            RADIUS_SEED,
            [
                motes.Kind(
                    RADIUS_KIND,
                    fields={RADIUS_CHARGE: motes.Field("f64", quantum=RADIUS_QUANTUM)},
                ),
            ],
            [
                motes.System("jostle", RADIUS_KIND, "sequential", jostle),
                motes.System("share", RADIUS_KIND, "synchronous", share),
            ],
        ),
    )
    x, y, z = RADIUS_PLACEMENT
    for index in range(RADIUS_PARTICLES):
        world.spawn(
            RADIUS_KIND,
            [
                index * x,
                math.fmod(index * y, RADIUS_EXTENTS[RADIUS_BOUNDED_AXIS]),
                index * z,
            ],
            {RADIUS_CHARGE: index * RADIUS_CHARGE_STEP},
        )
    return world


def radius_probe(world: motes.World) -> list[float]:
    """Return the total charge, the slots near the probe's centre and every position."""
    near = world.within_radius(RADIUS_KIND, list(RADIUS_PROBE_CENTRE), RADIUS)
    values = [world.total(RADIUS_KIND, RADIUS_CHARGE), float(len(near))]
    values.extend(float(slot) for slot in near)
    for slot in range(RADIUS_PARTICLES):
        values.extend(world.position_of(RADIUS_KIND, slot))
    return values


DRAWING_KIND = "walker"
DRAWING_TAG = "tag"
DRAWING_WALKERS = 5
DRAWING_ACROSS = 5.0
DRAWING_DOWN = 4.0
DRAWING_BIN = 1.0
DRAWING_SEED = 13
DRAWING_STEP = 0.75
DRAWING_DRIFT = 1.5
DRAWING_TOGGLE_PERIOD = 4
DRAWING_COLOUR_PERIOD = 3
DRAWING_COLOURS = 5
DRAWING_WIDTH_PERIOD = 5
DRAWING_BASE_WIDTH = 0.5
DRAWING_WIDTH_STEP = 0.25
DRAWING_WIDTHS = 3
DRAWING_CLEARER = 1
DRAWING_CLEAR_PERIOD = 13
DRAWING_PLACEMENT = (0.875, 0.625)
DRAWING_LOWERED = 0
DRAWING_COLOURED = 2
DRAWING_START_COLOUR = 4


def drawing() -> motes.World:
    """Return walkers that draw as they wander and drift across a wrapped seam, at tick 0."""

    def wander(mote: motes.Mote, context: motes.Context) -> None:
        slot = mote.slot
        tick = context.tick
        if (tick + slot) % DRAWING_TOGGLE_PERIOD == 0:
            if mote.pen.down:
                mote.pen_up()
            else:
                mote.pen_down()
        if tick % DRAWING_COLOUR_PERIOD == 0:
            mote.set_pen_colour((slot + tick) % DRAWING_COLOURS)
        if tick % DRAWING_WIDTH_PERIOD == 1:
            mote.set_pen_width(DRAWING_BASE_WIDTH + DRAWING_WIDTH_STEP * (slot % DRAWING_WIDTHS))
        x, y = mote.position
        step_x = (context.rng.next_int(STEP_CHOICES) - 1.0) * DRAWING_STEP
        step_y = (context.rng.next_int(STEP_CHOICES) - 1.0) * DRAWING_STEP
        moved_y = y + step_y
        # A step that would leave the bounded axis is taken the other way.
        next_y = moved_y if 0.0 <= moved_y < DRAWING_DOWN else y - step_y
        mote.move_to([x + step_x, next_y])
        if slot == DRAWING_CLEARER and tick % DRAWING_CLEAR_PERIOD == DRAWING_CLEAR_PERIOD - 1:
            mote.clear_drawing()

    def drift(mote: motes.Mote, _context: motes.Context) -> None:
        x, y = mote.position
        mote.move_to([x + DRAWING_DRIFT, y])

    space = motes.ContinuousSpace(
        [
            motes.ContinuousAxis(DRAWING_ACROSS, wrap=True),
            motes.ContinuousAxis(DRAWING_DOWN, wrap=False),
        ],
        DRAWING_BIN,
    )
    world = motes.World(
        motes.WorldSpec(
            space,
            DRAWING_SEED,
            [motes.Kind(DRAWING_KIND, fields={DRAWING_TAG: motes.Field("f64")})],
            [
                motes.System("wander", DRAWING_KIND, "sequential", wander),
                motes.System("drift", DRAWING_KIND, "synchronous", drift),
            ],
        ),
    )
    x, y = DRAWING_PLACEMENT
    for index in range(DRAWING_WALKERS):
        world.spawn(DRAWING_KIND, [index * x, math.fmod(index * y, DRAWING_DOWN)])
    world.pen_down(DRAWING_KIND, DRAWING_LOWERED)
    world.set_pen_colour(DRAWING_KIND, DRAWING_COLOURED, DRAWING_START_COLOUR)
    return world


HEX_COLUMNS = 5
HEX_ROWS = 4
HEX_SEED = 17
HEX_ROW_SPACING = 1.5
HEX_STEP_CHOICES = 6
# How many columns the synchronous pass carries each walker along its row, so it crosses the seam.
HEX_DRIFT_COLUMNS = 2.0
HEX_TOGGLE_PERIOD = 3
HEX_COLOUR_PERIOD = 4
HEX_COLOURS = 5
HEX_LOWERED = 1
SQRT_THREE = math.sqrt(3.0)
HALF_ACROSS = SQRT_THREE * 0.5
# The steps to the centres of the six adjacent hexagons, in the order a draw picks them.
HEX_STEPS = (
    (SQRT_THREE, 0.0),
    (-SQRT_THREE, 0.0),
    (HALF_ACROSS, HEX_ROW_SPACING),
    (-HALF_ACROSS, -HEX_ROW_SPACING),
    (HALF_ACROSS, -HEX_ROW_SPACING),
    (-HALF_ACROSS, HEX_ROW_SPACING),
)


def hex_drawing() -> motes.World:
    """Return walkers that draw as they step between hexagons and drift across both seams."""

    def wander(mote: motes.Mote, context: motes.Context) -> None:
        slot = mote.slot
        tick = context.tick
        if (tick + slot) % HEX_TOGGLE_PERIOD == 0:
            if mote.pen.down:
                mote.pen_up()
            else:
                mote.pen_down()
        if tick % HEX_COLOUR_PERIOD == 0:
            mote.set_pen_colour((slot + tick) % HEX_COLOURS)
        x, y = mote.position
        step_x, step_y = HEX_STEPS[context.rng.next_int(HEX_STEP_CHOICES)]
        mote.move_to([x + step_x, y + step_y])

    def drift(mote: motes.Mote, _context: motes.Context) -> None:
        x, y = mote.position
        mote.move_to([x + HEX_DRIFT_COLUMNS * SQRT_THREE, y])

    space = motes.HexLattice(HEX_COLUMNS, HEX_ROWS, wrap_q=True, wrap_r=True)
    world = motes.World(
        motes.WorldSpec(
            space,
            HEX_SEED,
            [motes.Kind(DRAWING_KIND, fields={DRAWING_TAG: motes.Field("f64")})],
            [
                motes.System("wander", DRAWING_KIND, "sequential", wander),
                motes.System("drift", DRAWING_KIND, "synchronous", drift),
            ],
        ),
    )
    for index in range(DRAWING_WALKERS):
        cell = (index * (HEX_COLUMNS + 1)) % (HEX_COLUMNS * HEX_ROWS)
        world.spawn(DRAWING_KIND, space.centre_of(cell))
    world.pen_down(DRAWING_KIND, HEX_LOWERED)
    return world


# One space of each kind that has no plain set of axes to try every shape of.
SMALL_WORLD_NODES = 16
SMALL_WORLD_REACH = 2
SMALL_WORLD_REWIRING = 0.25
SMALL_WORLD_SEED = 77
SAMPLE_STRANDS = 3
SAMPLE_TWISTS = 2
SAMPLE_SEGMENTS = 12
SAMPLE_SEG_MILES = 560.0
SAMPLE_TUBE_MILES = 56.0
SAMPLE_ORBIT_AU = 1.9
SAMPLE_BRAID_AU = 0.04
SAMPLE_CIRC_CELLS = 4
QUIN_AU = 1.4
QUIN_ANGLE = 0.25
QUIN_OMEGA = 0.005
SECTOR_OMEGA = 0.002
SECTOR0_Z = 0.02
SECTOR1_ANGLE = 2.0
SECTOR1_Z = -0.02
DOCK0_ANGLE = 1.0


def sample_network() -> motes.NetworkSpace:
    """Return a small-world network on a ring in the plane."""
    return motes.NetworkSpace.small_world(
        SMALL_WORLD_NODES,
        SMALL_WORLD_REACH,
        SMALL_WORLD_REWIRING,
        motes.Rng(SMALL_WORLD_SEED),
    )


def sample_topopolis() -> motes.TopopolisSpace:
    """Return a topopolis of one axial cell and one shell a segment."""
    return motes.TopopolisSpace(
        motes.TopopolisSpec(
            strands=SAMPLE_STRANDS,
            twists=SAMPLE_TWISTS,
            segments=SAMPLE_SEGMENTS,
            segment_length_miles=SAMPLE_SEG_MILES,
            tube_radius_miles=SAMPLE_TUBE_MILES,
            orbit_radius_au=SAMPLE_ORBIT_AU,
            braid_radius_au=SAMPLE_BRAID_AU,
            axial_cells=1,
            circumferential_cells=SAMPLE_CIRC_CELLS,
            radial_shells=1,
        ),
    )


def sample_orbital_system() -> motes.OrbitalSystemSpace:
    """Return a star with a planet, two topopolis sectors and a space dock."""
    return motes.OrbitalSystemSpace(
        "Eta Leporis",
        [
            motes.OrbitalBodySpec("Eta Leporis", motes.OrbitalBodyKind.Star, 0.0, 0.0, 0.0, 0.0),
            motes.OrbitalBodySpec(
                "Quin",
                motes.OrbitalBodyKind.RockyDead,
                QUIN_AU,
                QUIN_ANGLE,
                QUIN_OMEGA,
                0.0,
            ),
            motes.OrbitalBodySpec(
                "Sector 0",
                motes.OrbitalBodyKind.TopopolisSector,
                SAMPLE_ORBIT_AU,
                0.0,
                SECTOR_OMEGA,
                SECTOR0_Z,
            ),
            motes.OrbitalBodySpec(
                "Sector 1",
                motes.OrbitalBodyKind.TopopolisSector,
                SAMPLE_ORBIT_AU,
                SECTOR1_ANGLE,
                SECTOR_OMEGA,
                SECTOR1_Z,
            ),
            motes.OrbitalBodySpec(
                "Dock 0",
                motes.OrbitalBodyKind.SpaceDock,
                SAMPLE_ORBIT_AU,
                DOCK0_ANGLE,
                SECTOR_OMEGA,
                0.0,
            ),
        ],
        motes.DEFAULT_SECONDS_PER_TICK,
    )


CellSpace = Union[
    motes.CubicLattice,
    motes.GeodesicSphere,
    motes.NetworkSpace,
    motes.TopopolisSpace,
    motes.OrbitalSystemSpace,
]

CELL_SEED = 19
# How many cells apart the walkers are placed, folded into the space.
CELL_PLACEMENT_STRIDE = 7
CELL_TOGGLE_PERIOD = 3
CELL_COLOUR_PERIOD = 4
CELL_COLOURS = 5
CELL_CLEAR_PERIOD = 11
CELL_LOWERED = 1
CUBIC_DRAWING_SHAPE = (4, 3)
GEODESIC_DRAWING_FREQUENCY = 2


def cell_drawing(space: CellSpace) -> motes.World:
    """Return walkers that draw as they step between neighbouring cells of a space, at tick 0."""

    def neighbours(mote: motes.Mote) -> list[int]:
        cell = space.cell_containing(mote.position)
        if cell is None:
            message = "a walker stands outside every cell"
            raise ValueError(message)
        return space.neighbours(cell)

    def wander(mote: motes.Mote, context: motes.Context) -> None:
        slot = mote.slot
        tick = context.tick
        if (tick + slot) % CELL_CLEAR_PERIOD == CELL_CLEAR_PERIOD - 1:
            mote.clear_drawing()
        if (tick + slot) % CELL_TOGGLE_PERIOD == 0:
            if mote.pen.down:
                mote.pen_up()
            else:
                mote.pen_down()
        if tick % CELL_COLOUR_PERIOD == 0:
            mote.set_pen_colour((slot + tick) % CELL_COLOURS)
        cells = neighbours(mote)
        mote.move_to(space.centre_of(cells[context.rng.next_int(len(cells))]))

    def follow(mote: motes.Mote, _context: motes.Context) -> None:
        cells = neighbours(mote)
        mote.move_to(space.centre_of(cells[mote.slot % len(cells)]))

    world = motes.World(
        motes.WorldSpec(
            space,
            CELL_SEED,
            [motes.Kind(DRAWING_KIND, fields={DRAWING_TAG: motes.Field("f64")})],
            [
                motes.System("wander", DRAWING_KIND, "sequential", wander),
                motes.System("follow", DRAWING_KIND, "synchronous", follow),
            ],
        ),
    )
    for index in range(DRAWING_WALKERS):
        cell = (index * CELL_PLACEMENT_STRIDE) % space.cell_count
        world.spawn(DRAWING_KIND, space.centre_of(cell))
    world.pen_down(DRAWING_KIND, CELL_LOWERED)
    return world


def cubic_drawing() -> motes.World:
    """Return the cell drawing on a lattice that wraps on one axis, so strokes split at its seam."""
    columns, rows = CUBIC_DRAWING_SHAPE
    axes = [motes.Axis(columns, wrap=True), motes.Axis(rows, wrap=False)]
    return cell_drawing(motes.CubicLattice(axes, "moore"))


def drawing_probe(world: motes.World) -> list[float]:
    """Return every pen, the stroke count and each stroke drawn in the last tick computed."""
    values: list[float] = []
    for slot in range(DRAWING_WALKERS):
        pen = world.pen(DRAWING_KIND, slot)
        values.extend([1.0 if pen.down else 0.0, float(pen.colour), pen.width])
    strokes = world.strokes()
    values.append(float(len(strokes)))
    last = max(world.tick - 1, 0)
    for stroke in strokes:
        if stroke.tick == last:
            values.extend(
                [float(stroke.mote), float(stroke.tick), float(stroke.colour), stroke.width]
            )
            values.extend(stroke.start)
            values.extend(stroke.end)
    return values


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
        "cubic drawing": entry(cubic_drawing, drawing_probe),
        "drawing": entry(drawing, drawing_probe),
        "generated": entry(generated, generated_probe),
        "occupants": entry(occupants, occupants_probe),
        "geodesic drawing": entry(
            lambda: cell_drawing(motes.GeodesicSphere(GEODESIC_DRAWING_FREQUENCY)), drawing_probe
        ),
        "hex drawing": entry(hex_drawing, drawing_probe),
        "network drawing": entry(lambda: cell_drawing(sample_network()), drawing_probe),
        "orbital drawing": entry(lambda: cell_drawing(sample_orbital_system()), drawing_probe),
        "topopolis drawing": entry(lambda: cell_drawing(sample_topopolis()), drawing_probe),
        "radius": entry(radius, radius_probe),
        "rich seed 1": entry(lambda: rich(1), rich_probe),
        "rich seed 7": entry(lambda: rich(SECOND_RICH_SEED), rich_probe),
        "sparse signals": entry(sparse_signals, sparse_signals_probe),
    }
