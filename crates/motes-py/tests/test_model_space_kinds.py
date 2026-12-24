# Copyright 2026 Joseph Mearman
"""Every kind of space the engine defines can be declared with the model API."""

from __future__ import annotations

from typing import TYPE_CHECKING

import pytest
from motes import model as api

from . import expect
from ._manifest import load_manifest

if TYPE_CHECKING:
    from collections.abc import Callable

SEED = 7
SIDE = 4
# The fewest segments a topopolis has.
SEGMENTS = 3

Declared = tuple[api.Model, int]


def one_world(space: Callable[[api.Model], None]) -> Declared:
    """Return a model of one world whose space `space` declares, with a patch kind so it builds."""
    m = api.model("probe")
    space(m)
    m.patches("cell", mark=api.u8())
    return m, 0


def orbital_system() -> Declared:
    """Return a model whose first tier is the star system of the second tier's topopolis."""
    m = api.model("system")
    sky = m.tier("sky")
    ring = m.tier("ring")
    sky.ring_system(
        star="Sun",
        bodies=[{"name": "Sun", "kind": "star", "au": 0.0, "angle": 0.0, "speed": 0.0}],
        ring=ring,
        sectors=2,
        spin=0.0,
    )
    ring.topopolis(SEGMENTS, 1, 1, 1)
    sky.patches("body", mark=api.u8())
    ring.patches("segment", mark=api.u8())
    return m, 0


# For every kind of space, a model whose world, or the tier given with it, has a space of that kind.
DECLARED: dict[str, Callable[[], Declared]] = {
    "continuous": lambda: one_world(lambda m: m.continuous(2, SIDE, 1)),
    "cubic": lambda: one_world(lambda m: m.torus([SIDE, SIDE])),
    "geodesic": lambda: one_world(lambda m: m.sphere(2)),
    "hex": lambda: one_world(lambda m: m.hex(SIDE, SIDE)),
    "network": lambda: one_world(lambda m: m.small_world(SIDE * 2, 1, 0, 1)),
    "orbitalSystem": orbital_system,
    "topopolis": lambda: one_world(lambda m: m.topopolis(SEGMENTS, 1, 1, 1)),
}


def test_declares_every_kind_the_golden_spaces_hold() -> None:
    """Check that the table covers exactly the kinds of the engine's golden spaces."""
    kinds = {entry["kind"]["kind"] for entry in load_manifest()["spaces"].values()}
    expect.equal(sorted(kinds), sorted(DECLARED))


@pytest.mark.parametrize("kind", sorted(DECLARED))
def test_declares_a_space_of_each_kind(kind: str) -> None:
    """Check that the model listed under a kind builds a world whose space is of that kind."""
    m, tier = DECLARED[kind]()
    expect.equal(m.build(SEED).tier_space(tier)["spaceKind"]["kind"], kind)
