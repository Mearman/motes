# Copyright 2026 Joseph Mearman
"""The model API's members, one case per member of the table the WebAssembly tests share."""

from __future__ import annotations

import json
import math
from functools import partial
from pathlib import Path
from typing import TYPE_CHECKING, Literal

import motes
import pytest
from motes import model as api

from . import expect
from .model_tier_cases import TIER_CASES, Tiered, check_projection_refusals

if TYPE_CHECKING:
    from collections.abc import Callable, Sequence

TABLE = Path(__file__).resolve().parents[3] / "test" / "fixtures" / "model-api-members.json"
SEED = 7
SALT = 0x51
SIDE = 4
CELLS = SIDE * SIDE
MASK = 0xFFFFFFFF
MOORE_NEIGHBOURS = 8
VON_NEUMANN_NEIGHBOURS = 4
TICKS = 3
PICKS = [7.0, 8.0, 9.0]
HALF = 0.5
DUG = 3
PASSES_BEFORE_TRUE = 3
# The results a JSON table writes as text, and the `repr` of each in Python.
SPECIAL_RESULTS = {"-0": "-0.0", "-Infinity": "-inf", "Infinity": "inf", "NaN": "nan"}
# The numbers a JSON table writes as text, as the floats they name.
SPECIAL_NUMBERS = {"-0": -0.0, "-Infinity": -math.inf, "Infinity": math.inf, "NaN": math.nan}
PAIR = 2
Mode = Literal["sequential", "synchronous"]
Kind = api.PatchKind | api.AgentKind


class Probe:
    """A small model: `cell` patches (`heat`, `mark`, a conserved `store`) and free `walker`s."""

    def __init__(self) -> None:
        """Declare the model, its parameters `rate`, `size` and `shape`, and its two kinds."""
        self.m = api.model("probe")
        self.rate = self.m.real("rate", initial=0.5, minimum=0, maximum=1)
        self.size = self.m.integer("size", initial=SIDE, minimum=2, maximum=8, unit="cells")
        self.shape = self.m.choice("shape", initial="moore", choices=["moore", "von-neumann"])
        self.m.torus([self.size, self.size], self.shape)
        self.cell = self.m.patches(
            "cell",
            heat=api.f64(1),
            mark=api.u8(0),
            store=api.conserved(8, -4),
        )
        self.walker = self.m.agents("walker", energy=api.f64(2))

    def setup(self, run: Callable[[], object]) -> None:
        """Declare the setup."""
        self.m.setup(SALT)(run)

    def rule(
        self,
        name: str,
        kind: Kind,
        mode: Mode,
        run: Callable[[api.ModelMote], object],
    ) -> None:
        """Declare a rule."""
        self.m.rule(name, kind, mode)(run)

    def metric_of(self, name: str, run: Callable[[], float]) -> None:
        """Declare a metric."""
        self.m.metric(name, run)


def with_walkers(points: list[list[float]]) -> Probe:
    """Return the probe with walkers spawned by its setup at the points."""
    probe = Probe()

    def setup() -> None:
        for point in points:
            api.spawn(probe.walker, {}, point)

    probe.setup(setup)
    return probe


def cells(world: api.Simulation, name: str) -> list[float]:
    """Return a field of every cell, in slot order."""
    return world.layer("cell", name)["values"]


def capture(box: list[object], value: object) -> float:
    """Store a value for the test to read, and report a metric of 0."""
    box.append(value)
    return 0.0


def raises(error: type[Exception], run: Callable[[], object]) -> None:
    """Fail unless the call raises."""
    with pytest.raises(error):
        run()


def case_kind_all() -> None:
    """Check that a patch kind lists every cell and a free kind its living motes."""
    probe = with_walkers([[0, 0], [1, 1]])
    seen: list[object] = []

    def report() -> float:
        patches = [each.slot for each in probe.cell.all()]
        agents = [each.slot for each in probe.walker.all()]
        return capture(seen, (patches, agents))

    probe.metric_of("seen", report)
    probe.m.build(SEED).metrics()
    expect.equal(seen, [(list(range(CELLS)), [0, 1])])


def case_kind_by_cell() -> None:
    """Check that a kind lists its living motes by cell and then slot."""
    probe = with_walkers([[2.5, 2.5], [0.5, 0.5], [1.5, 0.5], [0.5, 0.5]])
    seen: list[object] = []

    def report() -> float:
        patches = [each.slot for each in probe.cell.by_cell()]
        agents = [each.slot for each in probe.walker.by_cell()]
        return capture(seen, (patches, agents))

    probe.metric_of("seen", report)
    probe.m.build(SEED).metrics()
    expect.equal(seen, [(list(range(CELLS)), [1, 3, 2, 0])])


def case_kind_anchored() -> None:
    """Check that patches are anchored and agents are not."""
    probe = Probe()
    expect.equal((probe.cell.anchored, probe.walker.anchored), (True, False))


def case_kind_at() -> None:
    """Check that a kind gives the mote in a slot."""
    probe = Probe()
    seen: list[object] = []
    probe.metric_of("heat", lambda: capture(seen, probe.cell.at(5).heat))
    probe.m.build(SEED).metrics()
    expect.equal(seen, [1.0])


def case_kind_name() -> None:
    """Check that a kind has its name."""
    probe = Probe()
    expect.equal((probe.cell.name, probe.walker.name), ("cell", "walker"))


def case_list_at() -> None:
    """Check that a list gives the mote at an index, counting back from the end."""
    probe = Probe()
    seen: list[object] = []

    def report() -> float:
        everyone = probe.cell.all()
        slots = [everyone.at(0), everyone.at(-1), everyone.at(CELLS)]
        return capture(seen, [None if each is None else each.slot for each in slots])

    probe.metric_of("seen", report)
    probe.m.build(SEED).metrics()
    expect.equal(seen, [[0, CELLS - 1, None]])


def case_list_best() -> None:
    """Check that a list keeps the ties for the greatest value."""
    probe = Probe()

    def setup() -> None:
        probe.cell.at(3).set(probe.cell.heat, 5)
        probe.cell.at(9).set(probe.cell.heat, 5)
        probe.cell.at(4).set(probe.cell.heat, 2)

    probe.setup(setup)
    seen: list[object] = []
    probe.metric_of(
        "best",
        lambda: capture(seen, [m.slot for m in probe.cell.all().best(probe.cell.heat)]),
    )
    probe.m.build(SEED).metrics()
    expect.equal(seen, [[3, 9]])


def case_list_count_where() -> None:
    """Check that a list counts the motes whose field equals a value."""
    probe = Probe()

    def setup() -> None:
        probe.cell.at(1).set(probe.cell.mark, 2)
        probe.cell.at(2).set(probe.cell.mark, 2)

    probe.setup(setup)
    probe.metric_of("twos", lambda: probe.cell.all().count_where(probe.cell.mark, 2))
    expect.equal(probe.m.build(SEED).metrics()["twos"], 2)


def case_list_length() -> None:
    """Check that a list has a length."""
    probe = Probe()
    probe.metric_of("length", lambda: len(probe.cell.all()))
    expect.equal(probe.m.build(SEED).metrics()["length"], CELLS)


def case_list_sum() -> None:
    """Check that a list sums a field."""
    probe = Probe()
    probe.metric_of("sum", lambda: probe.cell.all().sum(probe.cell.heat))
    expect.equal(probe.m.build(SEED).metrics()["sum"], CELLS)


def case_model_agent_layer() -> None:
    """Check that an agent layer is declared by class or by colour field, and refused otherwise."""
    probe = Probe()
    probe.m.agent_layer(probe.walker, "Walkers", class_=1, size_by="energy")
    probe.m.agent_layer(
        probe.walker,
        "Energy",
        colour_by="energy",
        colour_range=(0, 4),
        heading=["energy"],
        palette="diverging",
    )
    expect.equal(
        probe.m.definition()["agentLayers"],
        [
            {
                "colour": {"by": "class", "class": 1},
                "kind": "walker",
                "label": "Walkers",
                "size": {"field": "energy", "range": "auto"},
            },
            {
                "colour": {
                    "by": "field",
                    "field": "energy",
                    "palette": "diverging",
                    "range": (0, 4),
                },
                "heading": ["energy"],
                "kind": "walker",
                "label": "Energy",
            },
        ],
    )
    raises(ValueError, lambda: probe.m.agent_layer(probe.walker, "None"))
    raises(
        ValueError,
        lambda: probe.m.agent_layer(probe.walker, "Both", class_=1, colour_by="energy"),
    )
    raises(
        ValueError,
        lambda: probe.m.agent_layer(probe.walker, "Missing", class_=1, size_by="mass"),
    )


def test_an_agent_layer_scales_with_the_parameters() -> None:
    """Check that an agent layer's ranges are evaluated for the world that is built."""
    scaled = Probe()
    scaled.m.agent_layer(
        scaled.walker,
        "Scaled",
        colour_by="energy",
        colour_range=(0, scaled.size),
        size_by="energy",
        size_range=(scaled.rate, lambda: scaled.size.value + 1),
    )

    def ranges(values: dict[str, float]) -> list[object]:
        layer = scaled.m.build(SEED, values).agent_layers[0]
        colour = layer["colour"]
        return [colour["range"] if colour["by"] == "field" else None, layer["size"]["range"]]

    expect.equal(ranges({}), [(0, SIDE), (0.5, SIDE + 1)])
    expect.equal(ranges({"rate": 0, "size": SIDE + 1}), [(0, SIDE + 1), (0, SIDE + 2)])
    expect.equal(scaled.m.definition()["agentLayers"][0]["size"]["range"], (0.5, SIDE + 1))
    inverted = Probe()
    inverted.m.agent_layer(
        inverted.walker,
        "Inverted",
        class_=1,
        size_by="energy",
        size_range=(inverted.size, inverted.rate),
    )
    raises(ValueError, lambda: inverted.m.build(SEED))


def case_model_agents() -> None:
    """Check that a kind name is used once and a field may not be named for a member."""
    probe = Probe()
    raises(ValueError, lambda: probe.m.agents("walker"))
    raises(ValueError, lambda: probe.m.agents("thing", slot=api.f64()))


def case_model_bounded() -> None:
    """Check that a bounded space has open edges."""
    m = api.model("open")
    m.bounded([SIDE, SIDE], "von-neumann")
    m.patches("cell", mark=api.u8())
    world = m.build(SEED)
    expect.equal(world.cell_containing([SIDE, 0]), None)
    expect.equal(world.cell_containing([SIDE - 1, 0]), SIDE - 1)
    expect.equal(world.space()["axisSizes"], [SIDE, SIDE])


def case_model_build() -> None:
    """Check that a world is built from values over the defaults, each checked."""
    probe = Probe()
    world = probe.m.build(SEED, {"size": 6})
    expect.equal(world.space()["cellCount"], 36)
    expect.equal(world.values, {"rate": 0.5, "shape": "moore", "size": 6.0})
    raises(ValueError, lambda: probe.m.build(SEED, {"size": 9}))
    raises(ValueError, lambda: probe.m.build(SEED, {"size": 2.5}))
    raises(ValueError, lambda: probe.m.build(SEED, {"shape": "hex"}))
    raises(ValueError, lambda: probe.m.build(SEED, {"nothing": 1}))
    raises(RuntimeError, lambda: api.model("bare").build(SEED))
    detached = probe.m.build
    expect.equal(detached(SEED).seed, SEED)


def case_model_choice() -> None:
    """Check that a choice parameter has its choices and a default that is one of them."""
    probe = Probe()
    expect.equal(
        probe.m.definition()["parameters"]["shape"],
        {"kind": "choice", "choices": ["moore", "von-neumann"]},
    )
    raises(ValueError, lambda: probe.m.choice("other", initial="x", choices=["y"]))


def case_model_constant() -> None:
    """Check that a constant is worked out for the world that reads it, and is no parameter."""
    probe = Probe()
    half = probe.m.constant("half", 0.5)
    same = probe.m.constant("same", probe.size)
    side = probe.m.constant("side", lambda: same.value + half.value * 2)
    expect.equal(side.name, "side")
    raises(RuntimeError, lambda: side.value)
    for taken in ("half", "size"):
        raises(ValueError, partial(probe.m.constant, taken, 1))
    raises(ValueError, lambda: probe.m.real("half", initial=0, minimum=0, maximum=1))
    raises(ValueError, lambda: probe.m.constant("half-way", 1))
    probe.m.layer(probe.cell.heat, "Heat", "sequential", (half, side))
    probe.m.metric("side", lambda: side.value)
    definition = probe.m.definition()
    expect.equal(set(definition["parameters"]) & {"half", "same", "side"}, set())
    expect.equal(definition["layers"][0]["range"], (0.5, SIDE + 1))
    world = probe.m.build(SEED, {"size": 6})
    expect.equal(world.metrics()["side"], 7.0)
    expect.equal(world.layers[0]["range"], (0.5, 7.0))
    expect.equal(set(world.values) & {"half", "same", "side"}, set())
    m = api.model("sized")
    rows = m.integer("rows", initial=SIDE, minimum=1, maximum=6)
    ring = m.constant("ring", lambda: rows.value + 2)
    m.bounded([ring, SIDE])
    m.patches("cell", mark=api.f64(0))
    expect.equal(m.build(SEED).space()["axisSizes"], [6, SIDE])
    expect.equal(m.build(SEED, {"rows": 1}).space()["axisSizes"], [3, SIDE])


def case_model_definition() -> None:
    """Check that the definition is the model as plain data, and a copy."""
    probe = Probe()
    probe.m.layer(probe.cell.heat, "Heat", "sequential")
    definition = probe.m.definition()
    expect.equal(
        definition,
        {
            # No layer draws the walkers, so they have one of their own.
            "agentLayers": [
                {"kind": "walker", "label": "walker", "colour": {"by": "class", "class": 0}},
            ],
            "baselineTicks": api.DEFAULT_BASELINE_TICKS,
            "category": "showcase",
            "defaults": {"rate": 0.5, "shape": "moore", "size": SIDE},
            "id": "probe",
            "layers": [
                {
                    "field": "heat",
                    "kind": "cell",
                    "label": "Heat",
                    "palette": "sequential",
                    "range": "auto",
                },
            ],
            "parameters": {
                "rate": {"kind": "real", "max": 1, "min": 0},
                "shape": {"choices": ["moore", "von-neumann"], "kind": "choice"},
                "size": {"kind": "integer", "max": 8, "min": 2, "unit": "cells"},
            },
            "summary": "",
            "title": "probe",
        },
    )
    expect.true(definition["layers"] is not probe.m.definition()["layers"], "a fresh list")


def case_model_id() -> None:
    """Check that a model has its id."""
    expect.equal(Probe().m.id, "probe")


def case_model_integer() -> None:
    """Check that an integer parameter has its range, unit and default."""
    probe = Probe()
    expect.equal(
        probe.m.definition()["parameters"]["size"],
        {"kind": "integer", "max": 8, "min": 2, "unit": "cells"},
    )
    expect.equal(probe.m.definition()["defaults"]["size"], SIDE)
    raises(ValueError, lambda: probe.m.integer("big", initial=9, minimum=2, maximum=8))
    raises(ValueError, lambda: probe.m.integer("size", initial=3, minimum=2, maximum=8))


def case_model_layer() -> None:
    """Check that a layer draws a field, with a range that may read the parameters."""
    probe = Probe()
    probe.m.layer(probe.cell.mark, "Mark", "categorical", (0, 2))
    expect.equal(
        probe.m.definition()["layers"],
        [
            {
                "field": "mark",
                "kind": "cell",
                "label": "Mark",
                "palette": "categorical",
                "range": (0, 2),
            },
        ],
    )
    probe.m.layer(probe.walker.energy, "Energy", "binary")
    probe.m.layer(probe.cell.heat, "Heat", "sequential", (probe.rate, lambda: probe.size.value + 1))
    probe.m.layer(probe.cell.store, "Store", "water", (0, probe.size))
    ranges = [layer["range"] for layer in probe.m.definition()["layers"]]
    expect.equal(ranges, [(0, 2), "auto", (HALF, SIDE + 1), (0, SIDE)])
    chosen = probe.m.build(SEED, {"size": SIDE + 2})
    expect.equal(
        [layer["range"] for layer in chosen.layers],
        [(0, 2), "auto", (HALF, SIDE + 3), (0, SIDE + 2)],
    )
    inverted = Probe()
    inverted.m.layer(inverted.cell.heat, "Heat", "sequential", (inverted.size, inverted.rate))
    raises(ValueError, inverted.m.definition)
    raises(ValueError, lambda: inverted.m.build(SEED))
    unordered = Probe()
    unordered.m.layer(unordered.cell.heat, "Heat", "sequential", (0, lambda: math.nan))
    raises(ValueError, lambda: unordered.m.build(SEED))


def case_model_metric() -> None:
    """Check that metrics are reported in declaration order, each named once."""
    probe = Probe()
    probe.metric_of("second", lambda: 2.0)
    probe.metric_of("first", lambda: 1.0)
    expect.equal(list(probe.m.build(SEED).metrics().items()), [("second", 2.0), ("first", 1.0)])
    raises(ValueError, lambda: probe.metric_of("second", lambda: 3.0))
    raises(ValueError, lambda: probe.metric_of("Not A Name", lambda: 3.0))
    probe.metric_of("totalMass", lambda: 3.0)
    raises(ValueError, lambda: probe.metric_of("total-mass", lambda: 3.0))

    @probe.m.metric("withBody")
    def with_body() -> float:
        grown = 0.0
        for each in probe.cell.all():
            grown += each.heat
        return grown

    expect.equal(probe.m.build(SEED).metrics()["withBody"], CELLS)
    raises(ValueError, lambda: probe.m.metric("withBody"))


def case_model_patches() -> None:
    """Check that a kind name is used once and names are lower case."""
    probe = Probe()
    raises(ValueError, lambda: probe.m.patches("cell"))
    raises(ValueError, lambda: probe.m.patches("other", neighbours=api.f64()))
    raises(ValueError, lambda: probe.m.patches("Other"))


def case_model_real() -> None:
    """Check that a real parameter may be logarithmic and have a unit."""
    probe = Probe()
    probe.m.real("decay", initial=0.1, minimum=0.01, maximum=1, scale="log", unit="per tick")
    expect.equal(
        probe.m.definition()["parameters"]["decay"],
        {"kind": "real", "max": 1, "min": 0.01, "scale": "log", "unit": "per tick"},
    )
    raises(ValueError, lambda: probe.m.real("loud", initial=2, minimum=0, maximum=1))
    probe.m.real("trailDecay", initial=0.5, minimum=0, maximum=1)
    expect.equal(list(probe.m.definition()["parameters"]).count("trailDecay"), 1)
    raises(ValueError, lambda: probe.m.real("trail-decay", initial=0.5, minimum=0, maximum=1))
    raises(ValueError, lambda: probe.m.real("Trail", initial=0.5, minimum=0, maximum=1))


def case_model_rule() -> None:
    """Check that a rule runs on the ticks of its period."""
    probe = Probe()

    def warm(me: api.ModelMote) -> None:
        me.set(probe.cell.heat, me.heat + 1)

    def cool(me: api.ModelMote) -> None:
        me.set(probe.cell.mark, me.mark + 1)

    probe.m.rule("warm", probe.cell, "synchronous", period=2)(warm)
    probe.rule("cool", probe.cell, "sequential", cool)
    world = probe.m.build(SEED)
    world.run(4)
    expect.equal(set(cells(world, "heat")), {3.0})
    expect.equal(set(cells(world, "mark")), {4.0})


def case_model_setup() -> None:
    """Check that a model has one setup."""
    probe = Probe()
    probe.setup(lambda: probe.cell.at(0).set(probe.cell.mark, 9))
    raises(RuntimeError, lambda: probe.setup(lambda: None))
    expect.equal(cells(probe.m.build(SEED), "mark")[0], 9)


def case_model_small_world() -> None:
    """Check that a network is wired from the world's seed combined with the salt."""
    salt = 0x51
    rewiring = 0.5
    m = api.model("ring")
    nodes = m.integer("nodes", initial=12, minimum=3, maximum=40)
    m.small_world(nodes, 2, lambda: rewiring, salt)
    node = m.patches("node", mark=api.u8())
    links: list[float] = []

    @m.metric("links")
    def links_metric() -> float:
        links.extend(api.cell_index(each) for each in api.item_at(node.all(), 0).neighbours())
        return float(len(links))

    expected = motes.SmallWorld(12, 2, rewiring, SEED ^ salt)
    world = m.build(SEED)
    world.metrics()
    expect.equal(links, [float(cell) for cell in expected.neighbours(0)])
    expect.equal(world.space()["cellCount"], 12)
    expect.equal(world.space()["dimensions"], 1)
    expect.equal(world.space()["axisSizes"], [])
    expect.equal(world.cell_containing([6]), 6)
    expect.equal(m.build(SEED, {"nodes": 6}).space()["cellCount"], 6)
    raises(ValueError, lambda: m.build(SEED, {"nodes": 5}))
    with pytest.raises(ValueError, match="ring of 5 nodes cannot hold 2 links on each side"):
        m.build(SEED, {"nodes": 5})
    raises(RuntimeError, lambda: m.small_world(12, 2, 0, 0))


CONTINUOUS_EXTENT = 10.0
CONTINUOUS_BIN = 1.0
# Where the continuous probe's particles start (the first two coordinates; the rest are 1):
# two a wrapped step apart across the seam, one far off and one exactly the radius away.
CONTINUOUS_PARTICLES = ((0.5, 1.0), (9.5, 1.0), (6.0, 1.0), (0.5, 2.5))
CONTINUOUS_RADIUS = 1.5
# The particles within the radius of the first, itself included, and where they start.
NEAR_FIRST = [0, 1, 3]
NEAR_FIRST_POINTS = ((0.5, 1.0), (9.5, 1.0), (0.5, 2.5))
CONTINUOUS_DIMENSIONS = (2, 3, 4)
CONTINUOUS_BAD = (
    (0, CONTINUOUS_EXTENT, CONTINUOUS_BIN),
    (1.5, CONTINUOUS_EXTENT, CONTINUOUS_BIN),
    (2, 0.0, CONTINUOUS_BIN),
    (2, CONTINUOUS_EXTENT, 0.0),
    (2, math.inf, CONTINUOUS_BIN),
)
FIVE = 5.0


def point_in(first: Sequence[float], dimensions: int) -> list[float]:
    """Return a point of the continuous probe: its first two coordinates, then 1s."""
    return [*first, *([1.0] * (dimensions - 2))]


class ContinuousProbe:
    """A model in a wrapped continuous space whose dimensions are a parameter."""

    def __init__(self) -> None:
        """Declare the space, a `particle` and a `bin` kind, and place the particles."""
        self.m = api.model("particles")
        dimensions = self.m.integer("dimensions", initial=2, minimum=2, maximum=4)
        self.m.continuous(dimensions, CONTINUOUS_EXTENT, CONTINUOUS_BIN)
        self.particle = self.m.agents("particle", seen=api.f64(0))
        self.bin = self.m.patches("bin", mark=api.u8())

        def place() -> None:
            for first in CONTINUOUS_PARTICLES:
                api.spawn(self.particle, {}, point_in(first, int(dimensions.value)))

        self.m.setup(1)(place)


def case_model_continuous() -> None:
    """Check that a continuous space is the engine's in each dimension, its edge a parameter's."""
    m = ContinuousProbe().m
    for dimensions in CONTINUOUS_DIMENSIONS:
        expected = motes.ContinuousSpace(
            [motes.ContinuousAxis(CONTINUOUS_EXTENT, wrap=True)] * dimensions,
            CONTINUOUS_BIN,
        )
        space = m.build(SEED, {"dimensions": dimensions}).space()
        expect.equal(space["dimensions"], dimensions)
        expect.equal(space["cellCount"], expected.cell_count)
        expect.equal(space["axisSizes"], [])
        expect.equal(space["spaceKind"], expected.kind.to_dict())
    expect.equal(m.build(SEED).cell_containing([CONTINUOUS_EXTENT, 0.0]), 0)
    edges = api.model("edges")
    boundary = edges.choice("boundary", choices=["periodic", "open"], initial="open")
    extent = edges.real("extent", initial=CONTINUOUS_EXTENT, minimum=1, maximum=20)
    edges.continuous(
        1,
        lambda: extent.value / 2,
        lambda: extent.value / FIVE,
        wrapped=lambda: boundary.value == "periodic",
    )
    edges.patches("bin", mark=api.u8())
    opened = edges.build(SEED)
    expect.equal(
        opened.space()["spaceKind"],
        {
            "kind": "continuous",
            "axes": [{"extent": CONTINUOUS_EXTENT / 2, "wrap": False}],
            "bin": CONTINUOUS_EXTENT / FIVE,
        },
    )
    expect.equal(opened.cell_containing([CONTINUOUS_EXTENT / 2]), None)
    expect.equal(
        edges.build(SEED, {"boundary": "periodic"}).cell_containing([CONTINUOUS_EXTENT / 2]),
        0,
    )
    raises(RuntimeError, lambda: m.continuous(2, CONTINUOUS_EXTENT, CONTINUOUS_BIN))
    for dimensions_given, length, side in CONTINUOUS_BAD:
        bad = api.model("bad")
        bad.continuous(dimensions_given, length, side)
        bad.patches("bin", mark=api.u8())
        raises(ValueError, partial(bad.build, SEED))


def case_mote_near() -> None:
    """Check that a mote lists the free motes within a radius in a rule, a metric and a tier."""
    probe = ContinuousProbe()
    particle = probe.particle
    from_rule: list[tuple[list[int], list[list[float]]]] = []

    @probe.m.rule("look", particle, "synchronous")
    def look(me: api.ModelMote) -> None:
        if me.slot == 0:
            near = list(me.near(particle, CONTINUOUS_RADIUS))
            from_rule.append(([each.slot for each in near], [each.position for each in near]))

    seen: dict[str, list[int]] = {}

    @probe.m.metric("seen")
    def report() -> float:
        seen["metric"] = [m.slot for m in particle.at(0).near(particle, CONTINUOUS_RADIUS)]
        seen["bin"] = [m.slot for m in probe.bin.at(0).near(particle, 1)]
        return 0.0

    for dimensions in CONTINUOUS_DIMENSIONS:
        from_rule.clear()
        world = probe.m.build(SEED, {"dimensions": dimensions})
        world.metrics()
        expect.equal(seen, {"metric": NEAR_FIRST, "bin": [0]})
        world.step(1)
        expect.equal(
            from_rule,
            [(NEAR_FIRST, [point_in(first, dimensions) for first in NEAR_FIRST_POINTS])],
        )
    lattice = with_walkers([[0, 0]])
    lattice.metric_of("near", lambda: float(len(lattice.walker.at(0).near(lattice.walker, 1))))
    raises(ValueError, lambda: lattice.m.build(SEED).metrics())
    tiers = api.model("tiers")
    cloud = tiers.tier("cloud")
    cloud.continuous(2, CONTINUOUS_EXTENT, CONTINUOUS_BIN)
    drop = cloud.agents("drop", seen=api.f64(0))

    def rain() -> None:
        for first in CONTINUOUS_PARTICLES:
            api.spawn(drop, {}, list(first))

    cloud.setup(1)(rain)
    ground = tiers.tier("ground")
    ground.torus([4])
    ground.patches("plot", mark=api.u8())
    from_tier: list[int] = []

    @tiers.metric("near")
    def near_metric() -> float:
        from_tier.extend(m.slot for m in drop.at(0).near(drop, CONTINUOUS_RADIUS))
        return 0.0

    tiers.build(SEED).metrics()
    expect.equal(from_tier, NEAR_FIRST)


def case_model_sphere() -> None:
    """Check that a sphere is the engine's, its cells and neighbours those of the same frequency."""
    m = api.model("globe")
    frequency = m.integer("frequency", initial=3, minimum=1, maximum=5)
    m.sphere(frequency)
    node = m.patches("node", mark=api.u8())
    links: list[float] = []
    centre: list[float] = []

    @m.metric("links")
    def links_metric() -> float:
        first = api.item_at(node.all(), 0)
        links.extend(api.cell_index(each) for each in first.neighbours())
        centre.extend(first.position)
        return float(len(links))

    expected = motes.GeodesicSphere(3)
    world = m.build(SEED)
    world.metrics()
    expect.equal(links, [float(cell) for cell in expected.neighbours(0)])
    expect.equal(centre, expected.centre_of(0))
    expect.equal(world.space()["cellCount"], expected.cell_count)
    expect.equal(world.space()["dimensions"], 3)
    expect.equal(world.space()["axisSizes"], [])
    expect.equal(
        m.build(SEED, {"frequency": 5}).space()["cellCount"],
        motes.GeodesicSphere(5).cell_count,
    )
    raises(RuntimeError, lambda: m.sphere(3))


def case_model_hex() -> None:
    """Check that a hexagonal lattice is the engine's, with its cells, centres and neighbours."""
    m = api.model("honeycomb")
    columns = m.integer("columns", initial=5, minimum=1, maximum=40)
    edges = m.choice("edges", initial="wrapped", choices=["wrapped", "open"])
    m.hex(columns, lambda: 4, wrapped=lambda: edges.value == "wrapped")
    cell = m.patches("cell", mark=api.u8())
    links: list[float] = []
    centre: list[float] = []

    @m.metric("links")
    def links_metric() -> float:
        sixth = api.item_at(cell.all(), 6)
        links.extend(api.cell_index(each) for each in sixth.neighbours())
        centre.extend(sixth.position)
        return float(len(links))

    expected = motes.HexLattice(5, 4, wrap_q=True, wrap_r=True)
    world = m.build(SEED)
    world.metrics()
    expect.equal(links, [float(each) for each in expected.neighbours(6)])
    expect.equal(len(links), 6)
    expect.equal(centre, expected.centre_of(6))
    expect.equal(world.space()["spaceKind"], expected.kind.to_dict())
    expect.equal(world.space()["dimensions"], 2)
    expect.equal(world.space()["axisSizes"], [])
    # Axial (0, -1), a row before the first, folds onto the last row; the open lattice has none.
    beyond = [-math.sqrt(3) * HALF, -1.5]
    expect.equal(expected.cell_at(0, -1), 15)
    expect.equal(world.cell_containing(beyond), 15)
    expect.equal(m.build(SEED, {"edges": "open"}).cell_containing(beyond), None)
    expect.equal(m.build(SEED, {"columns": 6}).space()["cellCount"], 24)
    for across, down in ((0, 4), (1.5, 4), (5, 0)):
        bad = api.model("bad")
        bad.hex(across, down)
        bad.patches("cell", mark=api.u8())
        raises(ValueError, partial(bad.build, SEED))
    raises(RuntimeError, lambda: m.hex(5, 4))


def case_model_space() -> None:
    """Check that a function of the parameters says whether the space wraps, for each world."""
    m = api.model("chosen")
    boundary = m.choice("boundary", initial="periodic", choices=["periodic", "insulating"])
    m.space(lambda: boundary.value == "periodic", [SIDE, SIDE], "von-neumann")
    m.patches("cell", mark=api.u8())
    expect.equal(m.build(SEED).cell_containing([SIDE, 0]), 0)
    expect.equal(m.build(SEED, {"boundary": "insulating"}).cell_containing([SIDE, 0]), None)


def case_model_torus() -> None:
    """Check that a torus wraps."""
    probe = Probe()
    world = probe.m.build(SEED)
    expect.equal(world.cell_containing([SIDE, 0]), 0)
    expect.equal(world.space()["dimensions"], 2)
    raises(RuntimeError, lambda: probe.m.torus([SIDE]))


def case_module_below() -> None:
    """Check that `below` draws from the setup's stream."""
    probe = Probe()

    def setup() -> None:
        for each in probe.cell.all():
            each.set(probe.cell.heat, api.below(10))

    probe.setup(setup)
    rng = motes.Rng((SEED ^ SALT) & MASK)
    expect.equal(cells(probe.m.build(SEED), "heat"), [rng.next_int(10) for _ in range(CELLS)])


def case_module_chance() -> None:
    """Check that `chance` is a draw below a probability."""
    probe = Probe()

    def setup() -> None:
        for each in probe.cell.all():
            each.set(probe.cell.mark, 1 if api.chance(0.5) else 0)

    probe.setup(setup)
    rng = motes.Rng((SEED ^ SALT) & MASK)
    expect.equal(
        cells(probe.m.build(SEED), "mark"),
        [1 if rng.next_float() < HALF else 0 for _ in range(CELLS)],
    )


def case_module_count() -> None:
    """Check that `count` is the number of living motes of a kind."""
    probe = with_walkers([[0, 0], [1, 1], [1, 1]])
    probe.metric_of("walkers", lambda: api.count(probe.walker))
    probe.metric_of("cells", lambda: api.count(probe.cell))
    expect.equal(probe.m.build(SEED).metrics(), {"walkers": 3, "cells": CELLS})


def case_module_model() -> None:
    """Check that a model has an id and what a registered model says about itself."""
    m = api.model("probe", baseline_ticks=7, category="lattice", summary="S", title="T")
    expect.equal(m.id, "probe")
    definition = m.definition()
    expect.equal(
        (
            definition["baselineTicks"],
            definition["category"],
            definition["summary"],
            definition["title"],
        ),
        (7, "lattice", "S", "T"),
    )
    raises(ValueError, lambda: api.model("Bad Name"))


def case_module_pick() -> None:
    """Check that `pick` is one draw of `below(length)`."""
    probe = Probe()

    def setup() -> None:
        for each in probe.cell.all():
            each.set(probe.cell.heat, api.pick(PICKS))

    probe.setup(setup)
    rng = motes.Rng((SEED ^ SALT) & MASK)
    expect.equal(cells(probe.m.build(SEED), "heat"), [PICKS[rng.next_int(3)] for _ in range(CELLS)])
    probe.metric_of("empty", lambda: float(api.pick([])))
    with pytest.raises(ValueError, match="pick needs a non-empty list"):
        probe.m.build(SEED).metrics()


def case_module_random() -> None:
    """Check that `random` draws from the setup's stream and is refused outside a callback."""
    probe = Probe()

    def setup() -> None:
        for each in probe.cell.all():
            each.set(probe.cell.heat, api.random())

    probe.setup(setup)
    rng = motes.Rng((SEED ^ SALT) & MASK)
    expect.equal(cells(probe.m.build(SEED), "heat"), [rng.next_float() for _ in range(CELLS)])
    raises(RuntimeError, api.random)


def case_module_spawn() -> None:
    """Check that `spawn` creates a free mote at a point or a patch's centre."""
    probe = Probe()

    def setup() -> None:
        api.spawn(probe.walker, {"energy": 5}, api.position(1, 1))
        api.spawn(probe.walker, {}, probe.cell.at(0))

    probe.setup(setup)
    data = probe.m.build(SEED).layer("walker", "energy")
    expect.equal(data["values"], [5, 2])
    expect.equal(data["positions"], [1, 1, 0, 0])


def case_module_infinity() -> None:
    """Check that `INFINITY` is positive infinity, whose negation is negative infinity."""
    expect.equal(api.INFINITY, math.inf)
    expect.equal(-api.INFINITY, -math.inf)


def case_module_attempts() -> None:
    """Check that `attempts` tests the condition before each pass and errs after `limit` passes."""
    tests = [0]

    def after_three() -> bool:
        tests[0] += 1
        return tests[0] > PASSES_BEFORE_TRUE

    expect.equal(list(api.attempts(5, after_three)), [0.0, 1.0, 2.0])
    expect.equal(tests[0], 4)
    expect.equal(list(api.attempts(1, lambda: True)), [])
    always = [0]

    def never() -> bool:
        always[0] += 1
        return False

    raises(ValueError, lambda: list(api.attempts(3, never)))
    expect.equal(always[0], 4)
    for limit in (0, -1, HALF, math.nan):
        raises(ValueError, partial(lambda lim: list(api.attempts(lim, lambda: True)), limit))


def run_metric(probe: Probe, read: Callable[[], float]) -> None:
    """Build the probe's world and run a metric that reads the world with `read`."""
    probe.metric_of("read", read)
    probe.m.build(SEED).metrics()


def case_kind_occupants_at() -> None:
    """Check that a kind lists its motes in a cell, a patch kind its own patch."""
    probe = with_walkers([[1, 2], [3, 0]])
    seen: list[float] = []

    def read() -> float:
        seen.append(len(probe.walker.occupants_at(2 * SIDE + 1)))
        seen.append(sum(each.slot for each in probe.walker.occupants_at(3)))
        seen.append(len(probe.walker.occupants_at(0)))
        seen.append(sum(each.slot for each in probe.cell.occupants_at(5)))
        return 0.0

    run_metric(probe, read)
    expect.equal(seen, [1, 1, 0, 5])
    probe.metric_of("outside", lambda: len(probe.walker.occupants_at(CELLS)))
    raises(ValueError, lambda: probe.m.build(SEED).metrics())


def case_module_cell_of() -> None:
    """Check that `cell_of` is the cell holding a point, wrapping on a torus."""
    probe = with_walkers([])
    seen: list[float] = []

    def read() -> float:
        seen.extend([api.cell_of([1, 2]), api.cell_of([SIDE, 0]), api.cell_of([-1, 0])])
        return 0.0

    run_metric(probe, read)
    expect.equal(seen, [2 * SIDE + 1, 0, SIDE - 1])
    open_model = api.model("open")
    open_model.bounded([SIDE, SIDE])
    open_model.patches("cell", mark=api.u8())
    open_model.metric("outside", lambda: api.cell_of([SIDE, 0]))
    raises(ValueError, lambda: open_model.build(SEED).metrics())


def case_module_cells_within() -> None:
    """Check that `cells_within` lists a cell and then the cells within some steps of it."""
    probe = with_walkers([])
    seen: list[list[float]] = []

    def read() -> float:
        seen.extend([api.cells_within(0, 0), api.cells_within(0, 1)])
        return 0.0

    run_metric(probe, read)
    expect.equal(seen[0], [0])
    expect.equal(seen[1][0], 0)
    expect.equal(sorted(seen[1]), [0, 1, 3, 4, 5, 7, 12, 13, 15])
    probe.metric_of("fraction", lambda: len(api.cells_within(0, 1.5)))
    raises(ValueError, lambda: probe.m.build(SEED).metrics())


def case_module_centre_of() -> None:
    """Check that `centre_of` is the position at the centre of a cell."""
    probe = with_walkers([])
    seen: list[list[float]] = []

    def read() -> float:
        seen.extend([api.centre_of(5), api.centre_of(CELLS - 1)])
        return 0.0

    run_metric(probe, read)
    expect.equal(seen, [[1, 1], [3, 3]])
    probe.metric_of("outside", lambda: len(api.centre_of(CELLS)))
    raises(ValueError, lambda: probe.m.build(SEED).metrics())


def case_module_group_sizes() -> None:
    """Check that `group_sizes` groups motes linked within a distance on a torus."""
    probe = with_walkers([[1, 2], [3, 0]])
    seen: list[list[float]] = []

    def read() -> float:
        seen.extend(
            [
                api.group_sizes(probe.walker.all(), 4, 3),
                api.group_sizes(probe.walker.all(), 4, 1),
                api.group_sizes(probe.walker.by_cell(), 4, 3),
            ],
        )
        return 0.0

    run_metric(probe, read)
    expect.equal(seen, [[2], [1, 1], [2]])


def case_module_mean_nearest_neighbour() -> None:
    """Check that `mean_nearest_neighbour` is the mean distance to the nearest other mote."""
    probe = with_walkers([[1, 2], [3, 0]])
    seen: list[float] = []

    def read() -> float:
        seen.extend(
            [
                api.mean_nearest_neighbour(probe.walker.all(), 4),
                api.mean_nearest_neighbour(probe.walker.occupants_at(0), 4),
            ],
        )
        return 0.0

    run_metric(probe, read)
    expect.equal(seen, [api.hypot(2, 2), 0])


def case_module_neighbours_of() -> None:
    """Check that `neighbours_of` lists a cell's neighbours in ascending order."""
    probe = with_walkers([])
    seen: list[list[float]] = []

    def read() -> float:
        seen.append(api.neighbours_of(0))
        return 0.0

    run_metric(probe, read)
    expect.equal(seen, [[1, 3, 4, 5, 7, 12, 13, 15]])
    probe.metric_of("outside", lambda: len(api.neighbours_of(-1)))
    raises(ValueError, lambda: probe.m.build(SEED).metrics())


def case_module_cell_index() -> None:
    """Check that `cell_index` is the patch's slot and the cell holding a free mote."""
    probe = with_walkers([[1, 2], [3, 0]])
    seen: list[float] = []

    def read() -> float:
        seen.append(api.cell_index(probe.cell.at(5)))
        seen.extend(api.cell_index(walker) for walker in probe.walker.all())
        return 0.0

    probe.metric_of("seen", read)
    probe.m.build(SEED).metrics()
    expect.equal(seen, [5, 2 * SIDE + 1, 3])


def case_module_empty_motes() -> None:
    """Check the lists of motes a model builds, indexes, cuts, subtracts and picks from."""
    probe = Probe()
    seen: list[list[float]] = []

    def slots(motes: Sequence[api.ModelMote]) -> list[float]:
        return [mote.slot for mote in motes]

    def setup() -> None:
        evens = api.empty_motes(probe.cell)
        expect.equal(len(evens), 0)
        raises(Exception, lambda: api.pick(evens))
        for cell in probe.cell.all():
            if cell.slot % 2 == 0:
                evens = api.with_appended(evens, cell)
        seen.append(slots(evens))
        seen.append([api.item_at(evens, 0).slot, api.item_at(evens, 2).slot])
        seen.append(slots(api.take_first(evens, 3)))
        seen.append(slots(api.take_first(evens, CELLS)))
        seen.append(slots(api.without(probe.cell.all(), evens)))
        seen.append([evens.sum(probe.cell.heat)])
        for index in (-1, 0.5, len(evens), math.nan):
            raises(ValueError, partial(api.item_at, evens, index))
        raises(ValueError, lambda: api.take_first(evens, -1))
        swapped = api.with_item_at(evens, 1, probe.cell.at(5))
        expect.equal(slots(swapped)[:3], [0, 5, 4])
        expect.equal(swapped.sum(probe.cell.heat), float(len(evens)))
        held = [api.includes_value(motes, probe.cell.at(5)) for motes in (swapped, evens)]
        expect.equal(held, [True, False])
        raises(ValueError, partial(api.with_item_at, evens, len(evens), probe.cell.at(0)))
        expect.equal(slots(evens), seen[0])
        only = api.with_appended(api.empty_motes(probe.cell), probe.cell.at(5))
        expect.equal(api.pick(only).slot, 5)
        seen.append([api.random()])

    probe.setup(setup)
    probe.m.build(SEED)
    evens = [float(cell) for cell in range(CELLS) if cell % 2 == 0]
    expect.equal(
        seen[:6],
        [
            evens,
            [0, 4],
            [0, 2, 4],
            evens,
            [float(cell) for cell in range(CELLS) if cell % 2 == 1],
            [float(len(evens))],
        ],
    )
    control = Probe()
    drawn: list[float] = []

    def control_setup() -> None:
        api.below(1)
        drawn.append(api.random())

    control.setup(control_setup)
    control.m.build(SEED)
    expect.equal(seen[6], drawn)


def case_module_generated() -> None:
    """Check that a generated field holds the engine's noise until a write replaces a cell."""
    m = api.model("terrain")
    m.bounded([SIDE, SIDE])
    ground = m.patches(
        "ground",
        height=api.generated(
            5,
            lambda me: api.fractal_noise(api.seed(), [me.position[0] / 4, me.position[1] / 4], 3),
        ),
    )

    def dig(me: api.ModelMote) -> None:
        if me.slot == DUG:
            me.set(ground.height, -1)

    m.rule("dig", ground, "sequential")(dig)

    def generated_at(cell: int) -> float:
        point = [(cell % SIDE) / 4, (cell // SIDE) / 4]
        return motes.fractal_noise(SEED, point, 3)

    world = m.build(SEED)
    expect.equal(
        world.layer("ground", "height")["values"],
        [generated_at(cell) for cell in range(CELLS)],
    )
    world.run(1)
    after = [-1.0 if cell == DUG else generated_at(cell) for cell in range(CELLS)]
    expect.equal(world.layer("ground", "height")["values"], after)
    restored = m.build(SEED)
    restored.restore(world.serialise())
    expect.equal(restored.layer("ground", "height")["values"], after)


def case_module_seed() -> None:
    """Check that `seed` is the world's seed as an unsigned 32-bit integer."""
    probe = Probe()
    probe.metric_of("seed", api.seed)
    expect.equal(probe.m.build(SEED).metrics()["seed"], SEED)
    expect.equal(probe.m.build(2**32 + SEED).metrics()["seed"], SEED)


def case_module_tick() -> None:
    """Check that `tick` is the tick being computed."""
    probe = Probe()

    def clock(me: api.ModelMote) -> None:
        me.set(probe.cell.heat, api.tick())

    probe.rule("clock", probe.cell, "synchronous", clock)
    probe.metric_of("tick", api.tick)
    world = probe.m.build(SEED)
    world.run(TICKS)
    expect.equal(set(cells(world, "heat")), {float(TICKS - 1)})
    expect.equal(world.metrics()["tick"], TICKS)


def test_the_numbers_the_api_gives_back_are_floats() -> None:
    """Check that ticks, counts and draws are floats, so arithmetic on them is IEEE arithmetic."""
    probe = Probe()
    seen: list[type] = []

    def draw() -> None:
        seen.append(type(api.below(3.0)))

    def look() -> float:
        seen.extend(
            [
                type(api.tick()),
                type(api.count(probe.cell)),
                type(api.seed()),
                type(api.cell_index(probe.cell.at(0))),
            ],
        )
        return 0.0

    probe.setup(draw)
    probe.metric_of("look", look)
    probe.m.build(SEED).metrics()
    expect.equal(seen, [float, float, float, float, float])


def case_module_total() -> None:
    """Check that `total` is the sum of a field in slot order."""
    probe = Probe()
    probe.metric_of("heat", lambda: api.total(probe.cell.heat))
    expect.equal(probe.m.build(SEED).metrics()["heat"], CELLS)


def case_module_transfer() -> None:
    """Check that `transfer` moves a conserved field, keeping the total."""
    probe = Probe()

    def give(me: api.ModelMote) -> None:
        api.transfer(probe.cell.store, me, probe.cell.at((me.slot + 1) % CELLS), 1)

    probe.rule("give", probe.cell, "synchronous", give)
    probe.metric_of("store", lambda: api.total(probe.cell.store))
    world = probe.m.build(SEED)
    world.run(TICKS)
    expect.equal(world.metrics()["store"], 8 * CELLS)
    expect.equal(set(cells(world, "store")), {8.0})


def case_mote_cell() -> None:
    """Check that a free mote's cell is the patch under it."""
    probe = with_walkers([[2, 1]])
    seen: list[object] = []

    def find(me: api.ModelMote) -> None:
        seen.append([me.cell.slot, probe.cell.at(0).cell.slot])

    probe.rule("find", probe.walker, "sequential", find)
    probe.m.build(SEED).step()
    expect.equal(seen, [[2 + SIDE, 0]])


def case_mote_count() -> None:
    """Check that a patch counts the free motes on it."""
    probe = with_walkers([[0, 0], [0, 0], [1, 0]])
    seen: list[float] = []

    def look(me: api.ModelMote) -> None:
        if me.slot < PAIR:
            seen.append(me.count(probe.walker))

    probe.rule("look", probe.cell, "synchronous", look)
    probe.m.build(SEED).step()
    expect.equal(seen, [2, 1])


def case_mote_die() -> None:
    """Check that a rule removes a mote."""
    probe = with_walkers([[0, 0], [1, 1]])

    def reap(me: api.ModelMote) -> None:
        if me.slot == 0:
            me.die()

    probe.rule("reap", probe.walker, "sequential", reap)
    world = probe.m.build(SEED)
    world.step()
    expect.equal(world.layer("walker", "energy")["slots"], [1])


def case_mote_first() -> None:
    """Check that a patch gives the first free mote on it, or None."""
    probe = with_walkers([[0, 0], [0, 0]])
    seen: list[int | None] = []

    def look(me: api.ModelMote) -> None:
        if me.slot < PAIR:
            first = me.first(probe.walker)
            seen.append(None if first is None else first.slot)

    probe.rule("look", probe.cell, "synchronous", look)
    probe.m.build(SEED).step()
    expect.equal(seen, [0, None])


def case_mote_first_occupant() -> None:
    """Check that a patch gives the first free mote on it, and refuses a patch with none."""
    probe = with_walkers([[0, 0], [0, 0]])
    seen: list[int] = []
    refused: list[bool] = []

    def look(me: api.ModelMote) -> None:
        if me.slot == 0:
            seen.append(me.first_occupant(probe.walker).slot)
        elif me.slot == 1:
            try:
                me.first_occupant(probe.walker)
            except ValueError:
                refused.append(True)

    probe.rule("look", probe.cell, "synchronous", look)
    probe.m.build(SEED).step()
    expect.equal(seen, [0])
    expect.equal(refused, [True])


def case_mote_move_to() -> None:
    """Check that a free mote moves to a point or a patch."""
    probe = with_walkers([[0, 0], [1, 1]])

    def go(me: api.ModelMote) -> None:
        me.move_to([3, 3] if me.slot == 0 else probe.cell.at(2))

    probe.rule("go", probe.walker, "sequential", go)
    world = probe.m.build(SEED)
    world.step()
    expect.equal(world.layer("walker", "energy")["positions"], [3, 3, 2, 0])


def case_mote_neighbours() -> None:
    """Check that a patch has the neighbours of its neighbourhood."""
    probe = Probe()
    seen: list[int] = []

    def report() -> float:
        seen.append(len(probe.cell.at(0).neighbours()))
        return 0.0

    probe.metric_of("seen", report)
    probe.m.build(SEED).metrics()
    probe.m.build(SEED, {"shape": "von-neumann"}).metrics()
    expect.equal(seen, [MOORE_NEIGHBOURS, VON_NEUMANN_NEIGHBOURS])


def case_mote_occupants() -> None:
    """Check that a patch lists the free motes on it in slot order."""
    probe = with_walkers([[1, 0], [0, 0], [1, 0]])
    seen: list[object] = []
    probe.metric_of(
        "seen",
        lambda: capture(seen, [m.slot for m in probe.cell.at(1).occupants(probe.walker)]),
    )
    probe.m.build(SEED).metrics()
    expect.equal(seen, [[0, 2]])


def case_mote_position() -> None:
    """Check that a patch's position is its centre and a free mote's its place."""
    probe = with_walkers([[2, 3]])
    seen: list[object] = []
    probe.metric_of(
        "seen",
        lambda: capture(seen, [probe.cell.at(5).position, probe.walker.at(0).position]),
    )
    probe.m.build(SEED).metrics()
    expect.equal(seen, [[[1, 1], [2, 3]]])


def case_mote_set() -> None:
    """Check that `set` writes a field of the mote and refuses another kind's field."""
    probe = Probe()
    probe.setup(lambda: probe.cell.at(2).set(probe.cell.mark, 6))
    expect.equal(cells(probe.m.build(SEED), "mark")[2], 6)

    def wrong() -> float:
        probe.cell.at(0).set(probe.walker.energy, 1)
        return 0.0

    probe.metric_of("wrong", wrong)
    raises(ValueError, lambda: probe.m.build(SEED).metrics())


def case_mote_slot() -> None:
    """Check that a mote has its slot."""
    expect.equal(Probe().cell.at(6).slot, 6)


def case_mote_within() -> None:
    """Check that a patch lists the patches within some steps, itself first."""
    probe = Probe()
    seen: list[int] = []

    def report() -> float:
        seen.extend(m.slot for m in probe.cell.at(0).within(1))
        return 0.0

    probe.metric_of("seen", report)
    probe.m.build(SEED).metrics()
    expect.equal(seen[0], 0)
    expect.equal(len(seen), MOORE_NEIGHBOURS + 1)
    expect.equal(len(set(seen)), MOORE_NEIGHBOURS + 1)


def case_parameter_name() -> None:
    """Check that a parameter has its name."""
    expect.equal(Probe().size.name, "size")


def case_parameter_value() -> None:
    """Check that a parameter's value is the chosen one in a callback and refused outside."""
    probe = Probe()
    raises(RuntimeError, lambda: probe.size.value)
    seen: list[object] = []
    probe.metric_of(
        "seen",
        lambda: capture(seen, [probe.size.value, probe.rate.value, probe.shape.value]),
    )
    probe.m.build(SEED, {"rate": 0.25, "size": 6, "shape": "von-neumann"}).metrics()
    expect.equal(seen, [[6, 0.25, "von-neumann"]])


def case_world_agent_data() -> None:
    """Check that agent data is one array per quantity aligned by mote."""
    probe = with_walkers([[1, 2], [3, 0]])
    probe.m.agent_layer(
        probe.walker,
        "Energy",
        colour_by="energy",
        heading=["energy", "energy"],
        size_by="energy",
    )
    data = probe.m.build(SEED).agents(0)
    expect.equal(data["slots"], [0, 1])
    expect.equal(data["positions"], [1, 2, 3, 0])
    expect.equal(data["colour"], [2, 2])
    expect.equal(data["size"], [2, 2])
    expect.equal(data["heading"], [2, 2, 2, 2])
    raises(ValueError, lambda: probe.m.build(SEED).agents(1))


def case_world_agent_layers() -> None:
    """Check that a world has its model's agent layers."""
    probe = Probe()
    probe.m.agent_layer(probe.walker, "Walkers", class_=0)
    expect.equal(probe.m.build(SEED).agent_layers, probe.m.definition()["agentLayers"])


def case_world_cell_containing() -> None:
    """Check that a world finds the cell containing a point."""
    expect.equal(Probe().m.build(SEED).cell_containing([1, 2]), 1 + 2 * SIDE)


def case_world_centre_of() -> None:
    """Check that a world gives the centre of a cell."""
    world = Probe().m.build(SEED)
    expect.equal(world.centre_of(1 + 2 * SIDE), [1.0, 2.0])


def case_world_dispose() -> None:
    """Check that a closed world refuses further use."""
    world = Probe().m.build(SEED)
    world.close()
    raises(RuntimeError, world.step)


def case_world_id() -> None:
    """Check that a world has its model's id."""
    expect.equal(Probe().m.build(SEED).id, "probe")


def case_world_layer_bytes() -> None:
    """Check that a `u8` field reads as bytes."""
    probe = Probe()
    probe.setup(lambda: probe.cell.at(2).set(probe.cell.mark, 7))
    data = probe.m.build(SEED).layer_bytes("cell", "mark")
    expect.equal(len(data), CELLS)
    expect.equal(data[2], 7)


def case_world_layer_data() -> None:
    """Check that layer data has slots, values and the positions of free motes."""
    world = with_walkers([[1, 1]]).m.build(SEED)
    patches = world.layer("cell", "heat")
    expect.true(patches["anchored"], "a patch kind to be anchored")
    expect.equal(patches["slots"], list(range(CELLS)))
    expect.equal(patches["positions"], [])
    walkers = world.layer("walker", "energy")
    expect.true(not walkers["anchored"], "a free kind not to be anchored")
    expect.equal(walkers["positions"], [1, 1])


def case_world_layers() -> None:
    """Check that a world has its model's layers."""
    probe = Probe()
    probe.m.layer(probe.cell.heat, "Heat", "sequential", (0, 4))
    expect.equal(probe.m.build(SEED).layers, probe.m.definition()["layers"])


def case_world_metrics() -> None:
    """Check that a world reports its metrics."""
    probe = Probe()
    probe.metric_of("cells", lambda: api.count(probe.cell))
    expect.equal(probe.m.build(SEED).metrics(), {"cells": CELLS})


def case_world_restore() -> None:
    """Check that a snapshot restores the state."""
    probe = Probe()

    def warm(me: api.ModelMote) -> None:
        me.set(probe.cell.heat, me.heat + 1)

    probe.rule("warm", probe.cell, "synchronous", warm)
    world = probe.m.build(SEED)
    world.run(2)
    snapshot = world.serialise()
    world.run(3)
    world.restore(snapshot)
    expect.equal(world.tick, 2)
    expect.equal(set(cells(world, "heat")), {3.0})


def case_world_run() -> None:
    """Check that a world runs ticks."""
    world = Probe().m.build(SEED)
    world.run(TICKS)
    expect.equal(world.tick, TICKS)


def case_world_seed() -> None:
    """Check that the seed is converted to 32 bits."""
    expect.equal(Probe().m.build(-1).seed, MASK)


def case_world_serialise() -> None:
    """Check that a world's snapshot is deterministic."""
    probe = Probe()
    first = probe.m.build(SEED).serialise()
    expect.equal(first, probe.m.build(SEED).serialise())
    expect.true(len(first) > 0, "bytes")


def case_world_space() -> None:
    """Check that a world describes its space."""
    space = Probe().m.build(SEED).space()
    expect.equal(space["cellCount"], CELLS)
    expect.equal(space["dimensions"], 2)
    expect.equal(len(space["centres"]), 2 * CELLS)
    expect.equal(space["centres"][:4], [0, 0, 1, 0])
    expect.equal(space["axisSizes"], [SIDE, SIDE])
    expect.equal(space["spaceKind"]["kind"], "cubic")


def case_world_step() -> None:
    """Check that a world steps one tick or several."""
    world = Probe().m.build(SEED)
    world.step()
    world.step(2)
    expect.equal(world.tick, TICKS)


def case_world_tick() -> None:
    """Check that a world starts at tick 0."""
    expect.equal(Probe().m.build(SEED).tick, 0)


def case_world_tier_count() -> None:
    """Check that a model world built from motes.model has tier_count == 1."""
    expect.equal(Probe().m.build(SEED).tier_count, 1)


def case_world_tier_space() -> None:
    """Check that tier_space(0) matches space() and out-of-range tiers raise ValueError."""
    world = Probe().m.build(SEED)
    expect.equal(world.tier_space(0), world.space())
    with pytest.raises(ValueError, match="out of range"):
        world.tier_space(1)


def case_world_orbital_frame() -> None:
    """Check that orbital_frame returns None for single-tier models."""
    expect.true(Probe().m.build(SEED).orbital_frame() is None, "single-tier orbital frame")


def case_world_segment_frame() -> None:
    """Check that segment_frame returns None for single-tier models."""
    expect.true(
        Probe().m.build(SEED).segment_frame(0, "heat") is None,
        "single-tier segment frame",
    )


def case_world_inspect_segment_cell() -> None:
    """Check that inspect_segment_cell raises ValueError for single-tier models."""
    with pytest.raises(ValueError, match="does not support segment inspection"):
        Probe().m.build(SEED).inspect_segment_cell(0, "heat", 0)


def case_world_values() -> None:
    """Check that a world has a value for every parameter."""
    expect.equal(Probe().m.build(SEED).values, {"rate": 0.5, "shape": "moore", "size": SIDE})


PEN_STARTS = [[0.0, 0.0], [1.0, 1.0]]
PEN_COLOUR = 2
PEN_WIDTH = 0.5
PEN_FRACTION = 1.5
# The tick on which the second walker crosses the seam of the probe's torus.
PEN_CROSSING_TICK = 2
# A stroke reduced to the parts a case compares: start, end, colour and width.
Drawn = tuple[list[float], list[float], int, float]


def _stepping(
    before: Callable[[api.ModelMote], None],
    pens: Callable[[Probe], None],
) -> Probe:
    """Return the probe with two walkers that each step a cell across every tick, after `before`."""
    probe = Probe()

    def setup() -> None:
        for start in PEN_STARTS:
            api.spawn(probe.walker, {}, start)
        pens(probe)

    probe.setup(setup)

    def step(me: api.ModelMote) -> None:
        before(me)
        me.move_to([api.coordinate(me.position, 0) + 1, api.coordinate(me.position, 1)])

    probe.rule("step", probe.walker, "synchronous", step)
    return probe


def _keep_pens(_probe: Probe) -> None:
    """Leave the walkers' pens as they start."""


def _drawn(world: api.Simulation) -> list[Drawn]:
    return [(s.start, s.end, s.colour, s.width) for s in world.strokes()]


def _across(start: list[float], colour: int = 0, width: float = 1.0) -> Drawn:
    """Return a stroke one cell across from a cell centre."""
    return (start, [start[0] + 1, start[1]], colour, width)


def case_mote_pen_down() -> None:
    """Check that a rule lowers the visited mote's pen, the setup any mote's, and no other."""

    def lower_first(me: api.ModelMote) -> None:
        if me.slot == 0:
            me.pen_down()

    def lower_second(probe: Probe) -> None:
        probe.walker.at(1).pen_down()

    world = _stepping(lower_first, lower_second).m.build(SEED)
    expect.equal(world.strokes(), [])
    world.step()
    expect.equal(_drawn(world), [_across([0.0, 0.0]), _across([1.0, 1.0])])
    other = with_walkers(PEN_STARTS)

    def reach(_me: api.ModelMote) -> None:
        other.walker.at(1).pen_down()

    other.rule("reach", other.walker, "sequential", reach)
    raises(RuntimeError, lambda: other.m.build(SEED).step())


def case_mote_pen_up() -> None:
    """Check that a raised pen draws nothing."""

    def raise_second(me: api.ModelMote) -> None:
        if me.slot == 1:
            me.pen_up()

    def lower_both(probe: Probe) -> None:
        probe.walker.at(0).pen_down()
        probe.walker.at(1).pen_down()

    world = _stepping(raise_second, lower_both).m.build(SEED)
    world.step()
    expect.equal(_drawn(world), [_across([0.0, 0.0])])


def case_mote_set_pen_colour() -> None:
    """Check that a stroke takes its pen's colour and a colour that is not whole is refused."""

    def colour(me: api.ModelMote) -> None:
        me.pen_down()
        me.set_pen_colour(PEN_COLOUR + me.slot)

    world = _stepping(colour, _keep_pens).m.build(SEED)
    world.step()
    expect.equal(
        _drawn(world),
        [_across([0.0, 0.0], PEN_COLOUR), _across([1.0, 1.0], PEN_COLOUR + 1)],
    )

    def fraction(me: api.ModelMote) -> None:
        me.set_pen_colour(PEN_FRACTION)

    raises(ValueError, lambda: _stepping(fraction, _keep_pens).m.build(SEED).step())


def case_mote_set_pen_width() -> None:
    """Check that a stroke takes its pen's width and a width that is not positive is refused."""

    def widen(me: api.ModelMote) -> None:
        me.pen_down()
        me.set_pen_width(PEN_WIDTH + me.slot)

    world = _stepping(widen, _keep_pens).m.build(SEED)
    world.step()
    expect.equal(
        _drawn(world),
        [_across([0.0, 0.0], 0, PEN_WIDTH), _across([1.0, 1.0], 0, PEN_WIDTH + 1)],
    )

    def flatten(me: api.ModelMote) -> None:
        me.set_pen_width(0.0)

    raises(ValueError, lambda: _stepping(flatten, _keep_pens).m.build(SEED).step())


def case_mote_clear_drawing() -> None:
    """Check that a synchronous clear removes the mote's earlier strokes as the pass ends."""

    def clear_first(me: api.ModelMote) -> None:
        me.pen_down()
        if api.tick() == 1 and me.slot == 0:
            me.clear_drawing()

    probe = _stepping(clear_first, _keep_pens)
    world = probe.m.build(SEED)
    world.step(2)
    expect.equal(
        _drawn(world),
        [_across([1.0, 1.0]), _across([1.0, 0.0]), _across([2.0, 1.0])],
    )

    def clear_in_metric() -> float:
        probe.walker.at(0).clear_drawing()
        return 0.0

    probe.metric_of("cleared", clear_in_metric)
    raises(RuntimeError, lambda: probe.m.build(SEED).metrics())


def case_world_strokes() -> None:
    """Check a world's drawing: split at the torus's seam, kept by a snapshot, empty unused."""

    def lower(me: api.ModelMote) -> None:
        me.pen_down()

    world = _stepping(lower, _keep_pens).m.build(SEED)
    world.step()
    first = world.strokes()[0]
    expect.equal((first.tick, first.start), (0, [0.0, 0.0]))
    world.step(2)
    crossing = [(s.start, s.end) for s in world.strokes() if s.tick == PEN_CROSSING_TICK]
    expect.equal(
        crossing,
        [([2.0, 0.0], [3.0, 0.0]), ([3.0, 1.0], [3.5, 1.0]), ([-0.5, 1.0], [0.0, 1.0])],
    )
    restored = _stepping(lower, _keep_pens).m.build(SEED)
    restored.restore(world.serialise())
    expect.equal(restored.strokes(), world.strokes())
    registered = motes.ModelWorld("life", {}, SEED)
    registered.run(1)
    expect.equal(registered.strokes(), [])


CASES: dict[str, Callable[[], None]] = {
    **TIER_CASES,
    "kind.all": case_kind_all,
    "kind.byCell": case_kind_by_cell,
    "kind.anchored": case_kind_anchored,
    "kind.at": case_kind_at,
    "kind.name": case_kind_name,
    "list.at": case_list_at,
    "list.best": case_list_best,
    "list.countWhere": case_list_count_where,
    "list.length": case_list_length,
    "list.sum": case_list_sum,
    "model.agentLayer": case_model_agent_layer,
    "model.agents": case_model_agents,
    "model.bounded": case_model_bounded,
    "model.build": case_model_build,
    "model.choice": case_model_choice,
    "model.constant": case_model_constant,
    "model.definition": case_model_definition,
    "model.id": case_model_id,
    "model.integer": case_model_integer,
    "model.layer": case_model_layer,
    "model.metric": case_model_metric,
    "model.patches": case_model_patches,
    "model.real": case_model_real,
    "model.rule": case_model_rule,
    "model.setup": case_model_setup,
    "model.smallWorld": case_model_small_world,
    "model.continuous": case_model_continuous,
    "model.sphere": case_model_sphere,
    "model.hex": case_model_hex,
    "model.space": case_model_space,
    "model.torus": case_model_torus,
    "module.INFINITY": case_module_infinity,
    "module.below": case_module_below,
    "module.attempts": case_module_attempts,
    "kind.occupantsAt": case_kind_occupants_at,
    "module.cellIndex": case_module_cell_index,
    "module.cellOf": case_module_cell_of,
    "module.cellsWithin": case_module_cells_within,
    "module.centreOf": case_module_centre_of,
    "module.groupSizes": case_module_group_sizes,
    "module.meanNearestNeighbour": case_module_mean_nearest_neighbour,
    "module.neighboursOf": case_module_neighbours_of,
    "module.emptyMotes": case_module_empty_motes,
    "module.generated": case_module_generated,
    "module.seed": case_module_seed,
    "module.chance": case_module_chance,
    "module.count": case_module_count,
    "module.model": case_module_model,
    "module.pick": case_module_pick,
    "module.random": case_module_random,
    "module.spawn": case_module_spawn,
    "module.tick": case_module_tick,
    "module.total": case_module_total,
    "module.transfer": case_module_transfer,
    "mote.cell": case_mote_cell,
    "mote.count": case_mote_count,
    "mote.die": case_mote_die,
    "mote.first": case_mote_first,
    "mote.firstOccupant": case_mote_first_occupant,
    "mote.moveTo": case_mote_move_to,
    "mote.penDown": case_mote_pen_down,
    "mote.penUp": case_mote_pen_up,
    "mote.setPenColour": case_mote_set_pen_colour,
    "mote.setPenWidth": case_mote_set_pen_width,
    "mote.clearDrawing": case_mote_clear_drawing,
    "mote.near": case_mote_near,
    "mote.neighbours": case_mote_neighbours,
    "mote.occupants": case_mote_occupants,
    "mote.position": case_mote_position,
    "mote.set": case_mote_set,
    "mote.slot": case_mote_slot,
    "mote.within": case_mote_within,
    "parameter.name": case_parameter_name,
    "parameter.value": case_parameter_value,
    "world.agentData": case_world_agent_data,
    "world.agentLayers": case_world_agent_layers,
    "world.cellContaining": case_world_cell_containing,
    "world.centreOf": case_world_centre_of,
    "world.dispose": case_world_dispose,
    "world.id": case_world_id,
    "world.inspectSegmentCell": case_world_inspect_segment_cell,
    "world.layerBytes": case_world_layer_bytes,
    "world.layerData": case_world_layer_data,
    "world.layers": case_world_layers,
    "world.metrics": case_world_metrics,
    "world.orbitalFrame": case_world_orbital_frame,
    "world.restore": case_world_restore,
    "world.run": case_world_run,
    "world.seed": case_world_seed,
    "world.segmentFrame": case_world_segment_frame,
    "world.serialise": case_world_serialise,
    "world.space": case_world_space,
    "world.strokes": case_world_strokes,
    "world.step": case_world_step,
    "world.tick": case_world_tick,
    "world.tierCount": case_world_tier_count,
    "world.tierSpace": case_world_tier_space,
    "world.values": case_world_values,
}


def read_table() -> dict[str, object]:
    """Read the table of members the WebAssembly package's tests share."""
    table: dict[str, object] = json.loads(TABLE.read_text(encoding="utf-8"))
    return table


def present(scope: str) -> set[str]:
    """Return the names the Python API has under a scope."""
    public = {
        "model": lambda: dir(api.Model),
        "kind": lambda: dir(api.PatchKind),
        "mote": lambda: dir(api.ModelMote),
        "parameter": lambda: dir(api.Parameter("x")),
        "world": lambda: dir(api.Simulation),
    }
    if scope == "module":
        return {name for name in api.__all__ if not isinstance(getattr(api, name), type)}
    if scope == "list":
        own = set(dir(api.MoteList)) - set(dir(list))
        return {name for name in own if not name.startswith("_")} | {"__len__"}
    return {name for name in public[scope]() if not name.startswith("_")}


def rows() -> list[dict[str, str]]:
    """Return the table's members."""
    members = read_table()["members"]
    if not isinstance(members, list):
        message = "the table has no members"
        raise TypeError(message)
    return members


def pure_cases() -> dict[str, list[dict[str, object]]]:
    """Return the table's pure function cases."""
    pure = read_table()["pure"]
    if not isinstance(pure, dict):
        message = "the table has no pure cases"
        raise TypeError(message)
    return pure


def constants() -> dict[str, float]:
    """Return the table's constants."""
    found = read_table()["constants"]
    if not isinstance(found, dict):
        message = "the table has no constants"
        raise TypeError(message)
    return found


@pytest.mark.parametrize("scope", sorted({row["scope"] for row in rows()}))
def test_a_scope_has_exactly_the_members_the_table_lists(scope: str) -> None:
    """A member added to the API in one language without the other fails here."""
    listed = {row["python"] for row in rows() if row["scope"] == scope}
    expect.equal(present(scope), listed)


def test_every_member_has_one_case_and_no_case_is_extra() -> None:
    """Members that are neither pure functions nor constants have a hand-written case."""
    pure = pure_cases()
    fixed = constants()
    hand_written = {
        f"{row['scope']}.{row['typescript']}"
        for row in rows()
        if f"{row['scope']}.{row['typescript']}" not in pure
        and f"{row['scope']}.{row['typescript']}" not in fixed
    }
    expect.equal(set(CASES), hand_written)
    listed = {f"{row['scope']}.{row['typescript']}" for row in rows()}
    expect.true(set(pure) | set(fixed) <= listed, "every pure case and constant to be a member")


def decoded(value: object) -> object:
    """Return a table value with its numbers written as text given as floats, at any depth."""
    if isinstance(value, list):
        return [decoded(each) for each in value]
    if isinstance(value, str) and value in SPECIAL_NUMBERS:
        return SPECIAL_NUMBERS[value]
    if isinstance(value, int) and not isinstance(value, bool):
        return float(value)
    return value


def normal(value: object) -> object:
    """Describe a field declaration as the table does."""
    if isinstance(value, motes.Field):
        described: dict[str, object] = {"type": value.type, "initial": value.initial}
        if value.quantum is not None:
            described["quantum"] = value.quantum
        return described
    return value


@pytest.mark.parametrize("row", rows(), ids=lambda row: f"{row['scope']}.{row['typescript']}")
def test_a_member(row: dict[str, str]) -> None:
    """Each member behaves as its case says, in this language's names."""
    key = f"{row['scope']}.{row['typescript']}"
    if key in constants():
        expect.equal(getattr(api, row["python"]), constants()[key])
        return
    if key in pure_cases():
        function = getattr(api, row["python"])
        for each in pure_cases()[key]:
            args = each["args"]
            if not isinstance(args, list):
                message = "a pure case has arguments"
                raise TypeError(message)
            decoded_args = [decoded(arg) for arg in args]
            if each.get("throws") is True:
                raises(ValueError, partial(function, *decoded_args))
                continue
            if any(isinstance(arg, (list, str)) for arg in args):
                expect.equal(repr(function(*decoded_args)), repr(decoded(each["result"])))
                continue
            result = function(*args)
            if isinstance(each["result"], str) and each["result"] in SPECIAL_RESULTS:
                expect.equal(repr(result), SPECIAL_RESULTS[str(each["result"])])
            else:
                expect.equal(normal(result), each["result"])
        return
    CASES[key]()


def test_a_projection_refuses_what_is_not_of_the_tier_it_is_read_from() -> None:
    """A projection names topopolis tiers, patches of the right ones and an integer parameter."""
    check_projection_refusals()


def test_a_star_system_drawn_first_is_shown_about_its_ring() -> None:
    """A model with no projection whose first layer is of a star system's kind shows its ring."""
    probe = Tiered()
    probe.m.layer(probe.body.heat, "Heat", "sequential")
    world = probe.m.build(SEED)
    expect.equal(world.space(), world.tier_space(1))
    frame = world.orbital_frame()
    if frame is None:
        pytest.fail("a model with a ring draws an orbital frame")
    expect.true("focusSegment" not in frame, "no segment is simulated in more detail")
    expect.equal(world.inspect_segment_cell(2, "heat", 0), 1.0)


def test_a_size_may_be_a_function_of_the_parameters() -> None:
    """A size that is a function reads the parameters when a world is built."""
    m = api.model("sized")
    size = m.integer("size", initial=3, minimum=1, maximum=10)
    m.bounded([lambda: size.value + 2, size, 4])
    m.patches("cell", alive=api.u8())
    expect.equal(m.build(SEED).space()["axisSizes"], [5, 3, 4])
    expect.equal(m.build(SEED, {"size": 6}).space()["axisSizes"], [8, 6, 4])


@pytest.mark.parametrize("value", [0, -1, 2.5, math.nan])
def test_a_size_that_is_not_a_whole_number_of_at_least_one_is_refused(value: float) -> None:
    """A computed size is checked when the world is built."""
    m = api.model("sized")
    m.bounded([lambda: value])
    m.patches("cell", alive=api.u8())
    raises(ValueError, lambda: m.build(SEED))
