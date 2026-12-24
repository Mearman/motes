# Copyright 2026 Joseph Mearman
"""Where a mote is, asked in every callback, is a place in the space of the mote's own tier."""

from __future__ import annotations

from typing import TYPE_CHECKING

import pytest
from motes import model as api

from . import expect
from ._manifest import load_manifest

if TYPE_CHECKING:
    from collections.abc import Callable

SEED = 7
SALT = 3
SIDE = 4
# The fewest segments a topopolis has.
SEGMENTS = 3
# The cell a walker of each space starts in.
WALKED = 2


def star_system(tier: api.Tier, m: api.Model) -> None:
    """Declare a star system with three bodies at the star's own place."""
    ring = m.tier("strand")
    tier.ring_system(
        star="Sun",
        bodies=[
            {"name": name, "kind": "star", "au": 0.0, "angle": 0.0, "speed": 0.0}
            for name in ("Sun", "Twin", "Third")
        ],
        ring=ring,
        sectors=2,
        spin=0.0,
    )
    ring.topopolis(SEGMENTS, 1, 1, 1)


# For every kind of space, how a tier declares one.
SPACES: dict[str, Callable[[api.Tier, api.Model], None]] = {
    "continuous": lambda tier, _: tier.continuous(2, SIDE, 1),
    "cubic": lambda tier, _: tier.bounded([SIDE, SIDE]),
    "geodesic": lambda tier, _: tier.sphere(2),
    "hex": lambda tier, _: tier.hex(SIDE, SIDE),
    "network": lambda tier, _: tier.small_world(SIDE * 2, 1, 0, 1),
    "orbitalSystem": star_system,
    "topopolis": lambda tier, _: tier.topopolis(SEGMENTS, 1, 1, 1),
}


class Looked:
    """What the callbacks of a model saw of the motes of one tier."""

    def __init__(self, *, before: bool, declare: Callable[[api.Tier, api.Model], None]) -> None:
        """Declare the model: the tier, after a tier of a single cell when `before`."""
        self.m = m = api.model("places")
        self.patches: dict[str, dict[str, list[object]]] = {}
        self.walkers: dict[str, float] = {}
        self.made: dict[int, float] = {}
        self.visited: list[tuple[int, float]] = []
        self.occupants: list[int] = []
        if before:
            dot = m.tier("dot")
            dot.bounded([1, 1])
            dot.patches("point", mark=api.f64(0))
        tier = m.tier("tier")
        declare(tier, m)
        self.patch = tier.patches("patch", made=api.generated(1, self.make), mark=api.f64(0))
        self.walker = tier.agents("walker")
        child = m.tier("child")
        child.bounded([1, 1])
        child.patches("spot", mark=api.f64(0))
        tier.setup(SALT)(self.start)
        tier.rule("visit", self.patch, "sequential")(self.visit)
        m.coupling("tie", parent=tier, child=child, period=1, ledgers=[])
        # A coupling lists no free motes, so it is asked of the patches alone.
        m.down("tie")(lambda: self.look("a coupling"))
        m.metric("made", lambda: api.total(self.patch.made))
        m.metric("look", self.measure)

    def make(self, me: api.ModelMote) -> float:
        """Record the index a generated field is given."""
        self.made[me.slot] = api.cell_index(me)
        return 0.0

    def start(self) -> None:
        """Place the walker, and look."""
        api.spawn(self.walker, {}, api.centre_of(WALKED))
        self.look("the setup")
        self.find("the setup")

    def visit(self, me: api.ModelMote) -> None:
        """Record the index a rule is given."""
        self.visited.append((me.slot, api.cell_index(me)))

    def measure(self) -> float:
        """Look, and read the walker's cell and who is in it."""
        self.look("a metric")
        self.find("a metric")
        cell = api.item_at(self.walker.all(), 0).cell.slot
        self.walkers["its cell in a metric"] = cell
        self.occupants.extend(mote.slot for mote in self.walker.occupants_at(cell))
        return 0.0

    def look(self, place: str) -> None:
        """Read where every patch is, each way a mote can be asked."""
        patches = self.patch.all()
        self.patches[place] = {
            "cells": [api.cell_index(patch) for patch in patches],
            "centres": [patch.position for patch in patches],
            "neighbours": [[each.slot for each in patch.neighbours()] for patch in patches],
            "own": [patch.cell.slot for patch in patches],
            "within": [[each.slot for each in patch.within(1)] for patch in patches],
        }

    def find(self, place: str) -> None:
        """Read the cell the walker is in."""
        self.walkers[place] = api.cell_index(api.item_at(self.walker.all(), 0))


def test_covers_every_kind_the_golden_spaces_hold() -> None:
    """Check that the table covers exactly the kinds of the engine's golden spaces."""
    kinds = {entry["kind"]["kind"] for entry in load_manifest()["spaces"].values()}
    expect.equal(sorted(kinds), sorted(SPACES))


@pytest.mark.parametrize("before", [False, True], ids=["first tier", "later tier"])
@pytest.mark.parametrize("kind", sorted(SPACES))
def test_reads_a_mote_in_its_own_tiers_space(kind: str, *, before: bool) -> None:
    """Check every callback reads a patch's slot, and the cell a free mote's position is in."""
    looked = Looked(before=before, declare=SPACES[kind])
    world = looked.m.build(SEED)
    world.step()
    world.metrics()

    space = world.tier_space(1 if before else 0)
    expect.equal(space["spaceKind"]["kind"], kind)
    cells = list(range(space["cellCount"]))
    view = world.tier_view("patch")
    expect.equal(sorted(looked.patches), ["a coupling", "a metric", "the setup"])
    # The setup acts in the tier itself, so its neighbours are the space's own.
    inside = looked.patches["the setup"]
    for found in looked.patches.values():
        expect.equal(found["cells"], cells)
        expect.equal(found["own"], cells)
        expect.equal(found["centres"], [view.centre_of(cell) for cell in cells])
        expect.equal(found["neighbours"], inside["neighbours"])
        expect.equal(found["within"], inside["within"])
    expect.equal(sorted(looked.visited), [(cell, cell) for cell in cells])
    expect.equal(looked.made, {cell: cell for cell in cells})
    standing = view.cell_containing(view.centre_of(WALKED))
    expect.equal(set(looked.walkers.values()), {standing})
    expect.equal(looked.occupants, [0])
    if kind == "orbitalSystem":
        # Bodies do share a place here, and the free mote among them is in the first.
        expect.equal(standing, 0)
