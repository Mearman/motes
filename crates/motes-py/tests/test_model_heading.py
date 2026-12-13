# Copyright 2026 Joseph Mearman
"""An agent layer's heading lists the components of each mote together, as the engine's does."""

from __future__ import annotations

from motes import model as api

from . import expect

SIDE = 4
SEED = 1
SALT = 7
HEADINGS = [(1.0, 2.0), (3.0, 4.0)]


def test_the_heading_lists_the_components_of_each_mote_together() -> None:
    """Two motes with two heading fields read as x, y, x, y."""
    m = api.model("heading")
    m.torus([SIDE, SIDE], "moore")
    walker = m.agents("walker", dx=api.f64(0), dy=api.f64(0))

    @m.setup(SALT)
    def setup() -> None:
        for dx, dy in HEADINGS:
            api.spawn(walker, {"dx": dx, "dy": dy}, api.position(0, 0))

    m.agent_layer(walker, "Walkers", class_=0, heading=["dx", "dy"])
    world = m.build(SEED)
    expect.equal(world.agents(0)["heading"], [value for pair in HEADINGS for value in pair])
