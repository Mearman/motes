# Copyright 2026 Joseph Mearman
"""Pens and the drawing: pens from the world and a behaviour, strokes, clearing and snapshots."""

from __future__ import annotations

import math

import motes
import pytest

from . import expect

ACROSS = 4.0
DOWN = 3.0
START = 0.5
STEP = 1.25
WIDTH = 0.75
COLOUR = 3
TICKS = 3
CLEAR_TICK = 2


def _strip_spec(systems: list[motes.System]) -> motes.WorldSpec:
    space = motes.ContinuousSpace(
        [motes.ContinuousAxis(ACROSS, wrap=True), motes.ContinuousAxis(DOWN, wrap=False)],
        1.0,
    )
    return motes.WorldSpec(space, 1, [motes.Kind("walker")], systems)


def _stepping() -> motes.World:
    def step(mote: motes.Mote, _context: motes.Context) -> None:
        x, y = mote.position
        mote.move_to([x + STEP, y])

    world = motes.World(_strip_spec([motes.System("step", "walker", "synchronous", step)]))
    world.spawn("walker", [START, 1.0])
    world.spawn("walker", [START, 2.0])
    return world


def _pen(pen: motes.Pen) -> tuple[bool, int, float]:
    return (pen.down, pen.colour, pen.width)


def test_a_mote_starts_with_its_pen_up_and_the_world_changes_it() -> None:
    """A pen starts up, in colour 0 and of width 1, and the world changes it."""
    world = _stepping()
    expect.equal(_pen(world.pen("walker", 0)), (False, 0, 1.0))
    world.pen_down("walker", 0)
    world.set_pen_colour("walker", 0, COLOUR)
    world.set_pen_width("walker", 0, WIDTH)
    expect.equal(_pen(world.pen("walker", 0)), (True, COLOUR, WIDTH))
    world.pen_up("walker", 0)
    expect.true(not world.pen("walker", 0).down, "the raised pen is up")
    with pytest.raises(motes.InvalidArgumentError):
        world.set_pen_width("walker", 0, 0.0)
    with pytest.raises(motes.InvalidArgumentError):
        world.set_pen_width("walker", 0, math.nan)
    with pytest.raises(OverflowError):
        world.set_pen_colour("walker", 0, -1)
    with pytest.raises(motes.OutOfRangeError):
        world.pen("walker", 2)
    with pytest.raises(motes.UnknownKindError):
        world.pen("nothing", 0)
    expect.equal(world.strokes(), [])


def test_a_pen_down_draws_each_move_split_at_the_seam_and_clearing_is_per_mote() -> None:
    """Each move draws a stroke, one across the seam two, and clearing is per mote."""
    world = _stepping()
    world.pen_down("walker", 0)
    world.pen_down("walker", 1)
    world.set_pen_colour("walker", 1, COLOUR)
    world.run(TICKS)
    strokes = world.strokes()
    # Each walker crosses the seam on its third step, from 3 to 4.25, so that move draws two pieces.
    expect.equal(
        [(stroke.mote, stroke.tick) for stroke in strokes],
        [(0, 0), (1, 0), (0, 1), (1, 1), (0, 2), (0, 2), (1, 2), (1, 2)],
    )
    first = strokes[0]
    expect.equal(
        (first.mote, first.tick, first.colour, first.width, first.start, first.end),
        (0, 0, 0, 1.0, [START, 1.0], [START + STEP, 1.0]),
    )
    expect.equal(strokes[4].end, [ACROSS, 1.0])
    expect.equal(strokes[5].start, [0.0, 1.0])
    expect.equal(strokes[6].colour, COLOUR)
    world.clear_drawing("walker", 0)
    expect.equal([stroke.mote for stroke in world.strokes()], [1, 1, 1, 1])


def test_a_behaviour_draws_with_its_own_pen_and_a_snapshot_keeps_the_drawing() -> None:
    """A behaviour changes its own pen and clears its strokes; a snapshot keeps them."""
    seen: list[tuple[bool, int, float]] = []

    def draw(mote: motes.Mote, context: motes.Context) -> None:
        if context.tick == 0:
            mote.pen_down()
            mote.set_pen_colour(COLOUR)
            mote.set_pen_width(WIDTH)
        if context.tick == CLEAR_TICK:
            mote.clear_drawing()
            mote.pen_up()
        seen.append(_pen(mote.pen))
        x, y = mote.position
        mote.move_to([x + 1.0, y])

    world = motes.World(_strip_spec([motes.System("draw", "walker", "synchronous", draw)]))
    world.spawn("walker", [START, 1.0])
    world.run(CLEAR_TICK)
    expect.equal(len(world.strokes()), CLEAR_TICK)
    restored = motes.World.restore(_strip_spec([]), world.serialise())
    expect.equal(restored.strokes(), world.strokes())
    expect.equal(_pen(restored.pen("walker", 0)), (True, COLOUR, WIDTH))
    world.step()
    # The clear lands as the synchronous pass ends, and the move made with the pen up draws nothing.
    expect.equal(world.strokes(), [])
    expect.equal(
        seen,
        [(True, COLOUR, WIDTH), (True, COLOUR, WIDTH), (False, COLOUR, WIDTH)],
    )


def test_a_behaviours_pen_width_that_is_not_positive_is_refused() -> None:
    """A behaviour's pen width must be finite and positive."""

    def bad(mote: motes.Mote, _context: motes.Context) -> None:
        mote.set_pen_width(-1.0)

    world = motes.World(_strip_spec([motes.System("bad", "walker", "sequential", bad)]))
    world.spawn("walker", [START, 1.0])
    with pytest.raises(motes.InvalidArgumentError):
        world.step()
