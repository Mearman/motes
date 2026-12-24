# Copyright 2026 Joseph Mearman
"""The cases of the model API's members that declare tiers, couplings and signals."""

from __future__ import annotations

import math
from typing import TYPE_CHECKING

import motes
import pytest
from motes import model as api

from . import expect

if TYPE_CHECKING:
    from collections.abc import Callable

SEED = 7
TICKS = 3
# The probe's ring's segments, the sectors its star system places, and its bodies' turn a tick.
SEGMENTS = 12
SECTORS = 4
SPIN = 0.01
QUANTUM_EXPONENT = -4
STAR: api.Body = {"name": "Sun", "kind": "star", "au": 0.0, "angle": 0.0, "speed": 0.0}
# The channel the probe's signals travel on, and the channel of a topopolis's monorail links.
CHANNEL = 5
MONORAIL = 3
# The focus region's centre segment and radius, which keep three segments woken.
FOCUS_CENTRE = 3
FOCUS_RADIUS = 1
# The lattice of the tier views' probe, across and down, its last cell, and its window's heat.
FLAT = [3, 2]
LAST_FLAT = 5
PATCH_HEAT = 8.0
# The ring's segment a mote of the ring stands in, past those its window simulates.
RIDDEN = 6
# The cells of that window's segments, along and around.
ALONG = 2
AROUND = 4


class Tiered:
    """A model of two tiers: a star system around a ring of segments, each with a patches kind."""

    def __init__(self) -> None:
        """Declare the model."""
        self.m = api.model("tiers")
        self.sky = self.m.tier("sky")
        self.ring = self.m.tier("ring")
        self.sky.ring_system(star="Sun", bodies=[STAR], ring=self.ring, sectors=SECTORS, spin=SPIN)
        self.ring.topopolis(SEGMENTS, 1, 1, 1)
        self.body = self.sky.patches(
            "body",
            heat=api.conserved(1, QUANTUM_EXPONENT),
            seen=api.f64(0),
        )
        self.segment = self.ring.patches(
            "segment",
            heat=api.conserved(1, QUANTUM_EXPONENT),
            seen=api.f64(0),
        )

    def flow(self) -> None:
        """Couple the star system to the ring with no ledger."""
        self.m.coupling("flow", parent=self.sky, child=self.ring, period=1, ledgers=[])


def engine_ring() -> motes.TopopolisSpace:
    """Return the probe's ring as the engine builds it."""
    return motes.TopopolisSpace(motes.TopopolisSpec(segments=SEGMENTS))


def engine_sky() -> motes.OrbitalSystemSpace:
    """Return the probe's star system as the engine builds it."""
    star = motes.OrbitalBodySpec("Sun", motes.OrbitalBodyKind.Star)
    return motes.OrbitalSystemSpace.around_ring("Sun", [star], engine_ring(), SECTORS, SPIN)


def case_model_coupling() -> None:
    """Check that a ledger keeps the total of its fields across the two tiers."""
    probe = Tiered()
    probe.m.coupling(
        "flow",
        parent=probe.sky,
        child=probe.ring,
        period=1,
        ledgers=[(probe.body.heat, probe.segment.heat)],
    )
    probe.m.metric("heat", lambda: api.total(probe.body.heat) + api.total(probe.segment.heat))
    world = probe.m.build(SEED)
    before = world.metrics()["heat"]
    world.run(TICKS)
    expect.equal(world.metrics()["heat"], before)
    with pytest.raises(ValueError, match="already has a coupling"):
        probe.flow()


def case_model_down() -> None:
    """Check that a down hook runs before the child steps, once declared."""
    probe = Tiered()
    probe.flow()

    @probe.m.down("flow")
    def down() -> None:
        probe.segment.at(0).set(probe.segment.seen, api.tick() + 1)

    probe.m.metric("seen", lambda: probe.segment.at(0).seen)
    world = probe.m.build(SEED)
    world.run(TICKS)
    expect.true(world.metrics()["seen"] > 0, "the down hook wrote the segment")
    with pytest.raises(RuntimeError, match="already has its down hook"):
        probe.m.down("flow")(down)
    with pytest.raises(RuntimeError, match="no coupling"):
        probe.m.down("none")(down)


def case_model_up() -> None:
    """Check that an up hook runs after the child steps."""
    probe = Tiered()
    probe.flow()

    @probe.m.down("flow")
    def down() -> None:
        probe.segment.at(0).set(probe.segment.seen, api.tick() + 1)

    @probe.m.up("flow")
    def up() -> None:
        probe.body.at(0).set(probe.body.seen, probe.segment.at(0).seen)

    probe.m.metric("same", lambda: 1.0 if probe.body.at(0).seen == probe.segment.at(0).seen else 0)
    world = probe.m.build(SEED)
    world.run(TICKS)
    expect.equal(world.metrics()["same"], 1.0)
    _ = (down, up)


def case_model_ring_system() -> None:
    """Check that a ring system is the engine's star system of the ring."""
    world = Tiered().m.build(SEED)
    expected = engine_sky()
    expect.equal(world.tier_space(0)["cellCount"], expected.cell_count)
    expect.equal(
        world.tier_space(0)["centres"],
        [value for cell in range(expected.cell_count) for value in expected.centre_of(cell)],
    )


def case_model_projection() -> None:
    """Check that a projection draws its ring's segments, its window's and the bodies' readings."""
    probe = Tiered()
    chosen = probe.m.integer("chosen", initial=5, minimum=0, maximum=SEGMENTS - 1)
    window = probe.m.tier("window")
    window.topopolis(3, 4, 1, 1)
    patch = window.patches("patch", water=api.f64(7), heat=api.f64(8))
    probe.m.layer(patch.water, "Water", "water")

    def segment(local: float) -> float:
        return api.fmod(chosen.value + local - 1 + SEGMENTS, SEGMENTS)

    def water(ring: float, axial: float, circ: float, shell: float) -> float:
        return 1000 * ring + 100 * axial + 10 * circ + shell

    probe.m.projection(
        ring=probe.ring,
        window=window,
        segment=segment,
        focus=chosen,
        temperature=probe.body.heat,
        day=lambda ring: ring / 2,
        elsewhere=[(patch.water, water)],
    )
    world = probe.m.build(SEED)
    expect.equal(world.space(), world.tier_space(1))
    orbital = world.orbital_frame()
    if orbital is None:
        pytest.fail("a projection draws an orbital frame")
    expect.equal(orbital["focusSegment"], 5)
    expect.equal(orbital["focusParameter"], "chosen")
    expect.equal(orbital["bodies"][0]["tempK"], 1.0)
    expect.true("alert" not in orbital["bodies"][0], "a reading not declared is absent")
    near = world.segment_frame(6, "water")
    far = world.segment_frame(9, "water")
    if near is None or far is None:
        pytest.fail("a projection draws every segment")
    expect.equal((near["isFocused"], near["values"]), (True, [7.0] * 4))
    expect.equal((far["isFocused"], far["values"]), (False, [9000.0, 9100.0, 9200.0, 9300.0]))
    expect.equal((far["dayPhase"], "climateZone" in far), (4.5, False))
    expect.equal(world.inspect_segment_cell(9, "water", 3), 9300.0)
    # The window's own field of a name is drawn before the ring's, unless the ring's kind is named.
    expect.equal(world.inspect_segment_cell(6, "heat", 0), 8.0)
    expect.equal(world.inspect_segment_cell(6, "heat", 0, "segment"), 1.0)
    expect.true(math.isnan(world.inspect_segment_cell(9, "heat", 0)), "nothing is known elsewhere")
    with pytest.raises(ValueError, match="out of range"):
        world.segment_frame(SEGMENTS, "water")
    with pytest.raises(ValueError, match="has no field"):
        world.segment_frame(0, "none")
    with pytest.raises(RuntimeError, match="already has a projection"):
        probe.m.projection(ring=probe.ring)


def check_projection_refusals() -> None:
    """Check that a projection refuses what is not of the tier it is read from."""
    probe = Tiered()
    rate = probe.m.real("rate", initial=1, minimum=0, maximum=2)
    window = probe.m.tier("window")
    window.topopolis(3, 4, 1, 1)
    patch = window.patches("patch", water=api.f64(7))
    water = patch.water

    def same(segment: float) -> float:
        return segment

    def zero(_segment: float, _axial: float, _circ: float, _shell: float) -> float:
        return 0.0

    stranger = api.model("stranger").tier("stranger")
    refused: list[tuple[api.Tier, api.ProjectionOptions]] = [
        (stranger, {}),
        (probe.sky, {}),
        (probe.ring, {"window": window}),
        (probe.ring, {"segment": same}),
        (probe.ring, {"elsewhere": [(water, zero)]}),
        (probe.ring, {"window": window, "segment": same, "focus": rate}),
        (probe.ring, {"temperature": probe.segment.heat}),
        (probe.ring, {"window": window, "segment": same, "elsewhere": [(water, zero)] * 2}),
        (
            probe.ring,
            {"window": window, "segment": same, "elsewhere": [(probe.body.heat, zero)]},
        ),
    ]
    for ring, options in refused:
        with pytest.raises(ValueError, match=r"projection|has no|not a field|given twice"):
            probe.m.projection(ring=ring, **options)


def case_model_tier() -> None:
    """Check that tiers build an atlas, and that a model is one world or tiers, never both."""
    probe = Tiered()
    world = probe.m.build(SEED)
    expect.equal(world.tier_count, 2)
    expect.true(probe.m.definition().get("multiTier"), "the definition is of several tiers")
    with pytest.raises(RuntimeError, match="has tiers"):
        probe.m.patches("stray", mark=api.u8())
    single = api.model("single")
    single.torus([3, 3])
    with pytest.raises(RuntimeError, match="one world"):
        single.tier("late")


def case_model_topopolis() -> None:
    """Check that a topopolis is the engine's ring of the declared counts."""
    world = Tiered().m.build(SEED)
    expect.equal(world.tier_space(1)["cellCount"], engine_ring().cell_count)
    expect.equal(world.tier_space(1)["dimensions"], 3)


def case_module_emit() -> None:
    """Check that an emitted signal arrives at its target on the tick it names."""
    probe = Tiered()

    @probe.sky.rule("signal", probe.body, "synchronous")
    def signal(me: api.ModelMote) -> None:
        cell = api.cell_index(me)
        api.emit(channel=CHANNEL, kind=1, source=cell, target=cell, arrives=api.tick() + 1, value=1)
        me.set(probe.body.seen, len(api.received(CHANNEL)))

    probe.m.metric("seen", lambda: api.total(probe.body.seen))
    world = probe.m.build(SEED)
    world.run(2)
    expect.equal(world.metrics()["seen"], float(world.tier_space(0)["cellCount"]))
    _ = signal


def case_module_received() -> None:
    """Check that only the signals of the channel asked for are received."""
    probe = Tiered()

    @probe.sky.rule("signal", probe.body, "synchronous")
    def signal(me: api.ModelMote) -> None:
        cell = api.cell_index(me)
        api.emit(channel=CHANNEL, kind=1, source=cell, target=cell, arrives=api.tick() + 1, value=2)
        api.emit(channel=1, kind=1, source=cell, target=cell, arrives=api.tick() + 1, value=1)
        me.set(probe.body.seen, sum(api.received(CHANNEL)))

    probe.m.metric("first", lambda: probe.body.at(0).seen)
    world = probe.m.build(SEED)
    world.run(2)
    expect.equal(world.metrics()["first"], 2.0)
    _ = signal


def case_module_focus() -> None:
    """Check that an active rule visits exactly the segments a focus region keeps woken."""
    probe = Tiered()

    @probe.ring.setup(1)
    def setup() -> None:
        api.focus(0, FOCUS_CENTRE, FOCUS_RADIUS)

    @probe.ring.rule("visit", probe.segment, "synchronous", halo=0)
    def visit(me: api.ModelMote) -> None:
        me.set(probe.segment.seen, 1)

    probe.m.metric("visited", lambda: api.total(probe.segment.seen))
    world = probe.m.build(SEED)
    world.step()
    expect.equal(world.metrics()["visited"], float(FOCUS_RADIUS * 2 + 1))
    _ = (setup, visit)


def _at_cell_zero(probe: Tiered, read: Callable[[], object]) -> list[object]:
    """Run a rule of the ring that records what `read` gives at segment 0, and return it."""
    seen: list[object] = []

    @probe.ring.rule("read", probe.segment, "synchronous")
    def record(me: api.ModelMote) -> None:
        if api.cell_index(me) == 0:
            seen.append(read())

    probe.m.build(SEED).step()
    _ = record
    return seen


def case_module_light_delay() -> None:
    """Check that the light delay is the engine's between two segments."""
    probe = Tiered()
    seen = _at_cell_zero(probe, lambda: api.light_delay(0, SEGMENTS // 2))
    expect.equal(seen, [float(engine_ring().light_delay_ticks(0, SEGMENTS // 2))])


def case_module_link_delays() -> None:
    """Check that the delays of a channel's links are the engine's."""
    probe = Tiered()
    seen = _at_cell_zero(probe, lambda: api.link_delays(MONORAIL))
    links = engine_ring().links(0, MONORAIL)
    expect.equal(seen, [[float(link.delay) for link in links]])


def case_module_link_targets() -> None:
    """Check that the cells a channel's links lead to are the engine's."""
    probe = Tiered()
    seen = _at_cell_zero(probe, lambda: api.link_targets(MONORAIL))
    links = engine_ring().links(0, MONORAIL)
    expect.equal(seen, [[float(link.target) for link in links]])


def case_module_orbit_position() -> None:
    """Check that a body's orbit position is the engine's on the running tick."""
    probe = Tiered()
    seen: list[list[float]] = []

    @probe.sky.rule("orbit", probe.body, "synchronous")
    def orbit(me: api.ModelMote) -> None:
        if api.cell_index(me) == 1:
            seen.append(api.orbit_position(1))

    probe.m.build(SEED).run(TICKS)
    expect.equal(seen[-1], engine_sky().position_at_tick(1, TICKS - 1))
    _ = orbit


def case_module_watermark() -> None:
    """Check that a watermark is part of the atlas's state."""
    marked = Tiered()
    marked.flow()

    @marked.m.down("flow")
    def down() -> None:
        api.watermark(marked.segment, 0, api.tick())

    plain = Tiered()
    plain.flow()
    with_mark = marked.m.build(SEED)
    without = plain.m.build(SEED)
    with_mark.step()
    without.step()
    expect.true(
        with_mark.serialise() != without.serialise(),
        "the watermark is in the snapshot",
    )
    _ = down


def case_module_woken() -> None:
    """Check that a tier with nothing woken reads no woken cells."""
    probe = Tiered()
    probe.m.metric("woken", lambda: float(len(api.woken(probe.segment))))
    expect.equal(probe.m.build(SEED).metrics()["woken"], 0.0)


def _tier_views() -> api.Simulation:
    """Return a world of a lattice, a star system and its ring with a window, a layer on each."""
    probe = Tiered()
    m = probe.m
    flat = m.tier("flat")
    flat.torus(FLAT)
    cell = flat.patches("cell", mark=api.f64(0))
    walker = flat.agents("walker")

    @flat.setup(1)
    def start() -> None:
        api.spawn(walker, {}, api.centre_of(0))

    @flat.rule("walk", walker, "sequential")
    def walk(me: api.ModelMote) -> None:
        me.pen_down()
        me.move_to(api.centre_of(1))

    window = m.tier("window")
    window.topopolis(3, 4, 1, 1)
    patch = window.patches("patch", heat=api.f64(PATCH_HEAT))
    m.layer(cell.mark, "Mark", "sequential", (0, PATCH_HEAT))
    m.layer(probe.body.heat, "Body", "sequential", (0, PATCH_HEAT))
    m.layer(probe.segment.heat, "Segment", "sequential", (0, PATCH_HEAT))
    m.layer(patch.heat, "Patch", "sequential", (0, PATCH_HEAT))
    m.projection(ring=probe.ring, window=window, segment=lambda local: local)
    world = m.build(SEED)
    world.step()
    _ = (start, walk)
    return world


def _without_a_layer(strand: api.TierView) -> None:
    """Check that a segment with no layer is the same but for its values, of which it has none."""
    layered = strand.segment_frame(0, "heat", "patch")
    bare = strand.segment_frame(0)
    if layered is None or bare is None:
        pytest.fail("a ring has segments")
    expect.true(all(math.isnan(value) for value in bare["values"]), "no cell has a value")
    expect.equal(
        {**bare, "values": len(bare["values"])},
        {**layered, "max": 1.0, "min": 0.0, "values": len(layered["values"])},
    )


def case_world_tier_view() -> None:
    """Check that a kind's view is of the tier its layers are drawn on."""
    world = _tier_views()

    lattice = world.tier_view("cell")
    expect.equal([layer["label"] for layer in lattice.layers], ["Mark"])
    expect.equal(lattice.space()["axisSizes"], FLAT)
    expect.equal(lattice.cell_containing([2.0, 1.0]), LAST_FLAT)
    expect.equal(lattice.centre_of(LAST_FLAT), [2.0, 1.0])
    expect.equal(len(lattice.strokes()), 1)
    expect.true(world.tier_view("walker") is lattice, "a tier has one view")
    expect.true(lattice.ring is None, "a lattice lies around no ring")
    expect.true(lattice.orbital_frame() is None, "a lattice has no orbital frame")
    expect.true(lattice.segment_frame(0, "mark", "cell") is None, "a lattice has no segments")
    with pytest.raises(ValueError, match="does not support segment inspection"):
        lattice.inspect_segment_cell(0, "mark", 0, "cell")

    # The window is drawn as the ring's segments, and the star system about its ring.
    strand = world.tier_view("segment")
    expect.true(world.tier_view("patch") is strand, "the window is drawn as its ring")
    expect.equal([layer["label"] for layer in strand.layers], ["Segment", "Patch"])
    expect.equal(strand.space(), world.space())
    expect.equal(strand.strokes(), [])
    expect.true(strand.ring is strand, "a ring is its own")
    expect.equal(strand.inspect_segment_cell(0, "heat", 0, "patch"), PATCH_HEAT)
    expect.equal(
        strand.segment_frame(0, "heat", "patch"),
        world.segment_frame(0, "heat", "patch"),
    )
    _without_a_layer(strand)
    system = world.tier_view("body")
    expect.equal([layer["label"] for layer in system.layers], ["Body"])
    expect.equal(system.space()["spaceKind"]["kind"], "orbitalSystem")
    expect.true(system.ring is strand, "a star system is drawn about its ring")
    expect.equal(system.orbital_frame(), world.orbital_frame())
    expect.true(system.segment_frame(0, "heat", "body") is None, "a system has no segments")
    with pytest.raises(ValueError, match="stranger"):
        world.tier_view("stranger")

    # A model that draws nothing is seen as its first tier is, and a star system as its ring.
    undrawn = Tiered().m.build(SEED)
    expect.equal(undrawn.layers, [])
    expect.equal(undrawn.space()["spaceKind"]["kind"], "topopolis")


def case_world_tier_views() -> None:
    """Check that a world gives every tier that holds a kind, and every mote in its frames."""
    probe = Tiered()
    m = probe.m
    flat = m.tier("flat")
    flat.torus(FLAT)
    flat.patches("cell", mark=api.f64(0))
    window = m.tier("window")
    window.topopolis(3, ALONG, AROUND, 1)
    window.patches("patch", heat=api.f64(PATCH_HEAT))
    m.tier("empty").torus(FLAT)
    scout = probe.sky.agents("probe", heat=api.f64(PATCH_HEAT))
    rider = probe.ring.agents("rider", pace=api.f64(1))
    flat.agents("stray")
    flat.agents("wisp")

    @probe.sky.setup(1)
    def fly() -> None:
        api.spawn(scout, {}, [1.0, 0.0, 0.0])

    @probe.ring.setup(1)
    def ride() -> None:
        api.spawn(rider, {}, api.centre_of(RIDDEN))

    m.projection(ring=probe.ring, window=window, segment=lambda local: local)
    m.agent_layer(scout, "Probes", colour_by="heat", heading=["heat", "heat", "heat"])
    m.agent_layer(rider, "Riders", class_=1, heading=["pace", "pace", "pace"])
    world = m.build(SEED)
    _ = (fly, ride)

    # The primary tier is first, no layer need draw a tier, the window is its ring and a tier with
    # no kind is left out.
    views = world.tier_views()
    expect.equal([view.name for view in views], ["ring", "sky", "flat"])
    expect.true(views[0] is world.tier_view("patch"), "the window is drawn as its ring")
    expect.true(world.tier_views()[1] is views[1], "a tier has one view")
    expect.true(views[1].ring is views[0], "a star system is drawn about its ring")

    # A free kind no layer draws has one of its own, after those declared and in a class none of
    # them has.
    expect.equal(
        [layer["label"] for layer in world.agent_layers],
        ["Probes", "Riders", "stray", "wisp"],
    )
    expect.equal(
        [layer["colour"] for layer in world.agent_layers[2:]],
        [{"by": "class", "class": 0}, {"by": "class", "class": 2}],
    )
    expect.equal(m.definition()["agentLayers"], world.agent_layers)
    none: dict[str, list[float]] = {
        "colour": [],
        "heading": [],
        "positions": [],
        "size": [],
        "slots": [],
    }
    # The star system's motes are in the orbital frame, the ring's in its own segment.
    orbital = world.orbital_frame()
    ridden = world.segment_frame(RIDDEN)
    other = world.segment_frame(RIDDEN + 1)
    if orbital is None or ridden is None or other is None:
        pytest.fail("a ring has an orbital frame and segments")
    expect.equal(
        orbital["agents"],
        [
            {
                "colour": [PATCH_HEAT],
                "heading": [PATCH_HEAT] * 3,
                "positions": [1.0, 0.0, 0.0],
                "size": [],
                "slots": [0],
            },
            none,
            none,
            none,
        ],
    )
    # The middle of the ring's one cell is that of the window's two along and four around, which
    # stretch a heading as much.
    expect.equal(
        ridden["agents"],
        [
            none,
            {
                "colour": [],
                "heading": [float(ALONG), float(AROUND), 1.0],
                "positions": [0.5, 1.5, 0.0],
                "size": [],
                "slots": [0],
            },
            none,
            none,
        ],
    )
    expect.equal(other["agents"], [none] * 4)
    # A cell layer of the riders has their value in every cell their own covers, and none elsewhere.
    paced = world.segment_frame(RIDDEN, "pace", "rider")
    if paced is None:
        pytest.fail("a ring has segments")
    expect.equal(paced["values"], [1.0] * (ALONG * AROUND))
    expect.equal((paced["min"], paced["max"]), (1.0, 1.0))
    expect.equal(world.inspect_segment_cell(RIDDEN, "pace", 0, "rider"), 1.0)
    beyond = world.inspect_segment_cell(RIDDEN + 1, "pace", 0, "rider")
    expect.true(math.isnan(beyond), "no rider stands in the next segment")


def _stroked(tier: api.Tier) -> None:
    """Add a walker that draws a line from the tier's first cell to its second."""
    walker = tier.agents(f"walker_{tier.name}")

    @tier.setup(1)
    def start() -> None:
        api.spawn(walker, {}, [0.0, 0.0, 0.0])

    @tier.rule(f"walk-{tier.name}", walker, "sequential")
    def walk(me: api.ModelMote) -> None:
        me.pen_down()
        me.move_to([1.0, 0.0, 0.0])

    _ = (start, walk)


def case_world_segment_strokes() -> None:
    """Check that a segment gives the drawings of its window and of the ring, each in its cells."""
    probe = Tiered()
    window = probe.m.tier("window")
    window.topopolis(3, ALONG, AROUND, 1)
    probe.m.projection(ring=probe.ring, window=window, segment=lambda local: local + 1)
    _stroked(probe.ring)
    _stroked(window)
    world = probe.m.build(SEED)
    world.step()

    def shapes(segment: int) -> list[tuple[int, int, int, int]]:
        return [
            (one["segment"], one["segments"], one["axialCells"], one["circCells"])
            for one in world.segment_strokes(segment)
        ]

    # The window's first segment is the ring's second, and the ring's first is simulated by no
    # window.
    expect.equal(shapes(1), [(0, 3, ALONG, AROUND), (1, SEGMENTS, 1, 1)])
    expect.equal(shapes(0), [(0, SEGMENTS, 1, 1)])
    lines = [[(s.start, s.end) for s in one["strokes"]] for one in world.segment_strokes(1)]
    expect.equal(lines, [[([0.0, 0.0, 0.0], [1.0, 0.0, 0.0])]] * 2)
    with pytest.raises(ValueError, match="out of range"):
        world.segment_strokes(SEGMENTS)
    expect.equal(world.tier_view("body").segment_strokes(0), [])


TIER_CASES: dict[str, Callable[[], None]] = {
    "model.coupling": case_model_coupling,
    "model.down": case_model_down,
    "model.projection": case_model_projection,
    "model.ringSystem": case_model_ring_system,
    "model.tier": case_model_tier,
    "model.topopolis": case_model_topopolis,
    "model.up": case_model_up,
    "module.emit": case_module_emit,
    "module.focus": case_module_focus,
    "module.lightDelay": case_module_light_delay,
    "module.linkDelays": case_module_link_delays,
    "module.linkTargets": case_module_link_targets,
    "module.orbitPosition": case_module_orbit_position,
    "module.received": case_module_received,
    "module.watermark": case_module_watermark,
    "module.woken": case_module_woken,
    "world.segmentStrokes": case_world_segment_strokes,
    "world.tierView": case_world_tier_view,
    "world.tierViews": case_world_tier_views,
}
