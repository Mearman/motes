import { expect } from "vitest";
import { createRingSystemSpace, createTopopolisSpace } from "@mearman/motes-wasm";
import * as api from "@mearman/motes-wasm/model";
import { QUANTUM_EXPONENT, SEED, THREE, TICKS } from "./model-probe.ts";

/** The segments of the probe's ring, the sectors its star system places along it, and how far its bodies turn each tick. */
const SEGMENTS = 12;
const SECTORS = 4;
const HALF = 0.5;
const SPIN = 0.01;
/** The engine's canonical topopolis, which a declared topopolis takes with its own counts. */
const CANONICAL = {
  braidRadiusAu: 0.08,
  orbitRadiusAu: 1,
  segmentLengthMiles: 560,
  strands: 3,
  tubeRadiusMiles: 56,
  twists: 2,
};
const STAR = { angle: 0, au: 0, kind: "star", name: "Sun", speed: 0 } as const;
/** The channel the probe's signals travel on, and the channel of a topopolis's monorail links. */
const CHANNEL = 5;
const MONORAIL = 3;
/** The focus region's centre segment and radius, which keep three segments woken. */
const FOCUS = { centre: 3, radius: 1 };
/** The window of the projection's probe: its three segments of four cells, and the heat its patches start with. */
const WINDOW = { axial: 4, circ: 1, heat: 8, segments: 3 };

/** The lattice of the tier views' probe, across and down, and its last cell. */
const FLAT = [THREE, 2] as const;
const LAST_FLAT = 5;

/**
 * The fields of the probe's patches: a conserved heat and a number seen.
 * @returns The fields.
 */
function probeFields(): { readonly heat: api.FieldSpec; readonly seen: api.FieldSpec } {
  return { heat: api.conserved(1, QUANTUM_EXPONENT), seen: api.f64(0) };
}

/**
 * A model of two tiers: a star system around a ring of segments, each with a patches kind holding a conserved heat and a number seen.
 * @returns The model and its tiers and kinds.
 */
function tiered(): {
  readonly body: api.PatchKind<ReturnType<typeof probeFields>>;
  readonly m: api.Model;
  readonly ring: api.Tier;
  readonly segment: api.PatchKind<ReturnType<typeof probeFields>>;
  readonly sky: api.Tier;
} {
  const m = api.model("tiers");
  const sky = m.tier("sky");
  const ring = m.tier("ring");
  sky.ringSystem({ bodies: [STAR], ring, sectors: SECTORS, spin: SPIN, star: "Sun" });
  ring.topopolis(SEGMENTS, 1, 1, 1);
  const body = sky.patches("body", probeFields());
  const segment = ring.patches("segment", probeFields());

  return { body, m, ring, segment, sky };
}

/** The ring of the probe as the engine builds it. */
function engineRing(): ReturnType<typeof createTopopolisSpace> {
  return createTopopolisSpace({
    ...CANONICAL,
    axialCells: 1,
    circumferentialCells: 1,
    radialShells: 1,
    segments: SEGMENTS,
  });
}

/**
 * Checks that a projection refuses what is not of the tier it is read from.
 */
export function expectProjectionRefusals(): void {
  const { body, m, ring, segment, sky } = tiered();
  const rate = m.real("rate", { initial: 1, max: 2, min: 0 });
  const window = m.tier("window");
  window.topopolis(WINDOW.segments, WINDOW.axial, WINDOW.circ, 1);
  const patch = window.patches("patch", { water: api.f64(1) });
  const same = (local: number): number => local;
  const zero = (): number => 0;
  const refused: readonly api.Projection[] = [
    { ring: api.model("stranger").tier("stranger") },
    { ring: sky },
    { ring, window },
    { ring, segment: same },
    { elsewhere: [[patch.water, zero]], ring },
    { focus: rate, ring, segment: same, window },
    { ring, temperature: segment.heat },
    { elsewhere: [[body.heat, zero]], ring, segment: same, window },
    {
      elsewhere: [
        [patch.water, zero],
        [patch.water, zero],
      ],
      ring,
      segment: same,
      window,
    },
  ];
  for (const view of refused) {
    expect(() => {
      m.projection(view);
    }).toThrow(RangeError);
  }
}

/** A segment of the ring the window simulates and one it does not. */
const NEAR = 6;
const FAR = 9;

/** The hand-written cases of the members that declare tiers, couplings and signals, keyed by `scope.typescript`. */
export const TIER_CASES: Readonly<Record<string, () => void>> = {
  "model.coupling": () => {
    const probe = tiered();
    probe.m.coupling("flow", {
      child: probe.ring,
      ledgers: [[probe.body.heat, probe.segment.heat]],
      parent: probe.sky,
      period: 1,
    });
    probe.m.metric("heat", () => api.total(probe.body.heat) + api.total(probe.segment.heat));
    const world = probe.m.build(SEED);
    const before = world.metrics().heat;
    world.run(TICKS);
    expect(world.metrics().heat).toBe(before);
    expect(() => {
      probe.m.coupling("flow", { child: probe.ring, ledgers: [], parent: probe.sky, period: 1 });
    }).toThrow(RangeError);
  },
  "model.down": () => {
    const probe = tiered();
    probe.m.coupling("flow", { child: probe.ring, ledgers: [], parent: probe.sky, period: 1 });
    probe.m.down("flow", () => {
      probe.segment.at(0).set(probe.segment.seen, api.tick() + 1);
    });
    probe.m.metric("seen", () => probe.segment.at(0).seen);
    const world = probe.m.build(SEED);
    world.run(TICKS);
    expect(world.metrics().seen).toBeGreaterThan(0);
    expect(() => {
      probe.m.down("flow", () => undefined);
    }).toThrow(Error);
    expect(() => {
      probe.m.down("none", () => undefined);
    }).toThrow(Error);
  },
  "model.projection": () => {
    const probe = tiered();
    const chosen = probe.m.integer("chosen", { initial: 5, max: SEGMENTS - 1, min: 0 });
    const window = probe.m.tier("window");
    window.topopolis(WINDOW.segments, WINDOW.axial, WINDOW.circ, 1);
    const patch = window.patches("patch", { heat: api.f64(WINDOW.heat), water: api.f64(1) });
    probe.m.layer(patch.water, "Water", "water");
    probe.m.projection({
      day: (segment) => segment / 2,
      elsewhere: [
        [patch.water, (segment, axial, circ, shell) => segment + axial / 2 + circ + shell],
      ],
      focus: chosen,
      ring: probe.ring,
      segment: (local) => (chosen.value + local - 1 + SEGMENTS) % SEGMENTS,
      temperature: probe.body.heat,
      window,
    });
    const world = probe.m.build(SEED);
    expect(world.space()).toStrictEqual(world.tierSpace(1));
    const orbital = world.orbitalFrame();
    expect(orbital).toMatchObject({ focusParameter: "chosen", focusSegment: 5 });
    expect(orbital?.bodies[0]).toMatchObject({ tempK: 1 });
    expect(orbital?.bodies[0]).not.toHaveProperty("alert");
    expect(world.segmentFrame(NEAR, "water")).toMatchObject({
      isFocused: true,
      values: [1, 1, 1, 1],
    });
    const far = world.segmentFrame(FAR, "water");
    expect(far).toMatchObject({
      dayPhase: FAR / 2,
      isFocused: false,
      max: FAR + THREE / 2,
      min: FAR,
      values: [FAR, FAR + 1 / 2, FAR + 1, FAR + THREE / 2],
    });
    expect(far).not.toHaveProperty("climateZone");
    expect(world.inspectSegmentCell(FAR, "water", THREE)).toBe(FAR + THREE / 2);
    // The window's own field of a name is drawn before the ring's, unless the ring's kind is named.
    expect(world.inspectSegmentCell(NEAR, "heat", 0)).toBe(WINDOW.heat);
    expect(world.inspectSegmentCell(NEAR, "heat", 0, "segment")).toBe(1);
    expect(world.inspectSegmentCell(FAR, "heat", 0)).toBeNaN();
    expect(() => world.segmentFrame(SEGMENTS, "water")).toThrow(RangeError);
    expect(() => world.segmentFrame(0, "none")).toThrow(RangeError);
    expect(() => {
      probe.m.projection({ ring: probe.ring });
    }).toThrow("already has a projection");
  },
  "model.ringSystem": () => {
    const probe = tiered();
    const world = probe.m.build(SEED);
    const expected = createRingSystemSpace({
      planets: [
        {
          angularVelocityRadPerTick: 0,
          bodyKind: "star",
          initialAngleRad: 0,
          name: "Sun",
          semiMajorAu: 0,
          zAu: 0,
        },
      ],
      ring: engineRing(),
      sectors: SECTORS,
      spin: SPIN,
      starName: "Sun",
    });
    expect(world.tierSpace(0).cellCount).toBe(expected.cellCount);
    expect(Array.from(world.tierSpace(0).centres)).toStrictEqual(
      Array.from({ length: expected.cellCount }, (_unused, cell) => expected.centreOf(cell)).flat(),
    );
  },
  "model.tier": () => {
    const probe = tiered();
    const world = probe.m.build(SEED);
    expect(world.tierCount()).toBe(2);
    expect(probe.m.definition().multiTier).toBe(true);
    expect(() => probe.m.patches("stray", { mark: api.u8() })).toThrow(Error);
    const single = api.model("single");
    single.torus([THREE, THREE]);
    expect(() => single.tier("late")).toThrow(Error);
  },
  "model.topopolis": () => {
    const probe = tiered();
    const world = probe.m.build(SEED);
    expect(world.tierSpace(1).cellCount).toBe(engineRing().cellCount);
    expect(world.tierSpace(1).dimensions).toBe(THREE);
  },
  "model.up": () => {
    const probe = tiered();
    probe.m.coupling("flow", { child: probe.ring, ledgers: [], parent: probe.sky, period: 1 });
    probe.m.down("flow", () => {
      probe.segment.at(0).set(probe.segment.seen, api.tick() + 1);
    });
    probe.m.up("flow", () => {
      probe.body.at(0).set(probe.body.seen, probe.segment.at(0).seen);
    });
    probe.m.metric("same", () => (probe.body.at(0).seen === probe.segment.at(0).seen ? 1 : 0));
    const world = probe.m.build(SEED);
    world.run(TICKS);
    expect(world.metrics().same).toBe(1);
  },
  "module.emit": () => {
    const probe = tiered();
    probe.sky.rule("signal", probe.body, "synchronous", (me) => {
      const cell = api.cellIndex(me);
      api.emit({
        arrives: api.tick() + 1,
        channel: CHANNEL,
        kind: 1,
        source: cell,
        target: cell,
        value: 1,
      });
      me.set(probe.body.seen, api.received(CHANNEL).length);
    });
    probe.m.metric("seen", () => api.total(probe.body.seen));
    const world = probe.m.build(SEED);
    world.run(2);
    expect(world.metrics().seen).toBe(world.tierSpace(0).cellCount);
  },
  "module.focus": () => {
    const probe = tiered();
    probe.ring.setup(1, () => {
      api.focus(0, FOCUS.centre, FOCUS.radius);
    });
    // A rule with no halo beyond its focus visits exactly the segments the region keeps woken.
    probe.ring.rule("visit", probe.segment, { halo: 0, mode: "synchronous" }, (me) => {
      me.set(probe.segment.seen, 1);
    });
    probe.m.metric("visited", () => api.total(probe.segment.seen));
    const world = probe.m.build(SEED);
    world.step();
    expect(world.metrics().visited).toBe(FOCUS.radius * 2 + 1);
  },
  "module.lightDelay": () => {
    const probe = tiered();
    let delay = 0;
    probe.ring.rule("delay", probe.segment, "synchronous", (me) => {
      if (api.cellIndex(me) === 0) {
        delay = api.lightDelay(0, SEGMENTS / 2);
      }
    });
    probe.m.build(SEED).step();
    expect(delay).toBe(engineRing().lightDelayTicks(0, SEGMENTS / 2));
  },
  "module.linkDelays": () => {
    const probe = tiered();
    let delays: number[] = [];
    probe.ring.rule("links", probe.segment, "synchronous", (me) => {
      if (api.cellIndex(me) === 0) {
        delays = api.linkDelays(MONORAIL);
      }
    });
    probe.m.build(SEED).step();
    expect(delays).toStrictEqual(
      engineRing()
        .links(0, MONORAIL)
        .map((link) => link.delay),
    );
  },
  "module.linkTargets": () => {
    const probe = tiered();
    let targets: number[] = [];
    probe.ring.rule("links", probe.segment, "synchronous", (me) => {
      if (api.cellIndex(me) === 0) {
        targets = api.linkTargets(MONORAIL);
      }
    });
    probe.m.build(SEED).step();
    expect(targets).toStrictEqual(
      engineRing()
        .links(0, MONORAIL)
        .map((link) => link.target),
    );
  },
  "module.orbitPosition": () => {
    const probe = tiered();
    let seen: number[] = [];
    probe.sky.rule("orbit", probe.body, "synchronous", (me) => {
      if (api.cellIndex(me) === 1) {
        seen = api.orbitPosition(1);
      }
    });
    const world = probe.m.build(SEED);
    world.run(TICKS);
    const expected = createRingSystemSpace({
      planets: [
        {
          angularVelocityRadPerTick: 0,
          bodyKind: "star",
          initialAngleRad: 0,
          name: "Sun",
          semiMajorAu: 0,
          zAu: 0,
        },
      ],
      ring: engineRing(),
      sectors: SECTORS,
      spin: SPIN,
      starName: "Sun",
    });
    expect(seen).toStrictEqual(Array.from(expected.positionAtTick(1, TICKS - 1)));
  },
  "module.received": () => {
    const probe = tiered();
    probe.sky.rule("signal", probe.body, "synchronous", (me) => {
      const cell = api.cellIndex(me);
      api.emit({
        arrives: api.tick() + 1,
        channel: CHANNEL,
        kind: 1,
        source: cell,
        target: cell,
        value: 2,
      });
      api.emit({
        arrives: api.tick() + 1,
        channel: 1,
        kind: 1,
        source: cell,
        target: cell,
        value: 1,
      });
      me.set(
        probe.body.seen,
        api.received(CHANNEL).reduce((sum, value) => sum + value, 0),
      );
    });
    probe.m.metric("first", () => probe.body.at(0).seen);
    const world = probe.m.build(SEED);
    world.run(2);
    expect(world.metrics().first).toBe(2);
  },
  "module.watermark": () => {
    const marked = tiered();
    marked.m.coupling("flow", { child: marked.ring, ledgers: [], parent: marked.sky, period: 1 });
    marked.m.down("flow", () => {
      api.watermark(marked.segment, 0, api.tick());
    });
    const plain = tiered();
    plain.m.coupling("flow", { child: plain.ring, ledgers: [], parent: plain.sky, period: 1 });
    const [withMark, without] = [marked.m.build(SEED), plain.m.build(SEED)];
    withMark.step();
    without.step();
    expect(withMark.serialise()).not.toStrictEqual(without.serialise());
  },
  "module.woken": () => {
    const probe = tiered();
    probe.m.metric("woken", () => api.woken(probe.segment).length);
    expect(probe.m.build(SEED).metrics().woken).toBe(0);
  },
  "world.tierView": () => {
    const { body, m, ring, segment } = tiered();
    const flat = m.tier("flat");
    flat.torus([...FLAT]);
    const cell = flat.patches("cell", { mark: api.f64(0) });
    const walker = flat.agents("walker", {});
    flat.setup(1, () => {
      api.spawn(walker, {}, api.centreOf(0));
    });
    flat.rule("walk", walker, "sequential", (me) => {
      me.penDown();
      me.moveTo(api.centreOf(1));
    });
    const window = m.tier("window");
    window.topopolis(WINDOW.segments, WINDOW.axial, WINDOW.circ, 1);
    const patch = window.patches("patch", { heat: api.f64(WINDOW.heat) });
    m.layer(cell.mark, "Mark", "sequential", [0, WINDOW.heat]);
    m.layer(body.heat, "Body", "sequential", [0, WINDOW.heat]);
    m.layer(segment.heat, "Segment", "sequential", [0, WINDOW.heat]);
    m.layer(patch.heat, "Patch", "sequential", [0, WINDOW.heat]);
    m.projection({ ring, segment: (local) => local, window });
    const world = m.build(SEED);
    world.step();
    const labels = (kind: string): readonly string[] =>
      world.tierView(kind).layers.map(({ label }) => label);

    const lattice = world.tierView("cell");
    expect(labels("cell")).toEqual(["Mark"]);
    expect(lattice.space().axisSizes).toEqual([...FLAT]);
    expect(lattice.cellContaining([2, 1])).toBe(LAST_FLAT);
    expect(lattice.centreOf(LAST_FLAT)).toEqual([2, 1]);
    expect(lattice.strokes()).toHaveLength(1);
    expect(world.tierView("walker")).toBe(lattice);
    expect(lattice.ring).toBeUndefined();
    expect(lattice.orbitalFrame()).toBeUndefined();
    expect(lattice.segmentFrame(0, "mark", "cell")).toBeUndefined();
    expect(() => lattice.inspectSegmentCell(0, "mark", 0, "cell")).toThrow(RangeError);

    // The window is drawn as the ring's segments, and the star system about its ring.
    const strand = world.tierView("segment");
    expect(world.tierView("patch")).toBe(strand);
    expect(labels("segment")).toEqual(["Segment", "Patch"]);
    expect(strand.space()).toEqual(world.space());
    expect(strand.strokes()).toEqual([]);
    expect(strand.ring).toBe(strand);
    expect(strand.inspectSegmentCell(0, "heat", 0, "patch")).toBe(WINDOW.heat);
    expect(strand.segmentFrame(0, "heat", "patch")).toEqual(world.segmentFrame(0, "heat", "patch"));
    // With no layer a segment is the same but for its values, of which it has none.
    const layered = strand.segmentFrame(0, "heat", "patch");
    expect(strand.segmentFrame(0, undefined)).toEqual({
      ...layered,
      max: 1,
      min: 0,
      values: layered?.values.map(() => Number.NaN),
    });
    const system = world.tierView("body");
    expect(labels("body")).toEqual(["Body"]);
    expect(system.space().spaceKind.kind).toBe("orbitalSystem");
    expect(system.ring).toBe(strand);
    expect(system.orbitalFrame()).toEqual(world.orbitalFrame());
    expect(system.segmentFrame(0, "heat", "body")).toBeUndefined();
    expect(() => world.tierView("stranger")).toThrow(RangeError);

    // A model that draws nothing is seen as its first tier is, and a star system as its ring.
    const undrawn = api.model("undrawn");
    const sky = undrawn.tier("sky");
    const loop = undrawn.tier("loop");
    sky.ringSystem({
      bodies: [{ angle: 0, au: 0, kind: "star", name: "Sun", speed: 0 }],
      ring: loop,
      sectors: 1,
      spin: 0,
      star: "Sun",
    });
    loop.topopolis(WINDOW.segments, 1, 1, 1);
    expect(undrawn.build(SEED).space().spaceKind.kind).toBe("topopolis");
  },
  "world.segmentStrokes": () => {
    const { m, ring } = tiered();
    const window = m.tier("window");
    window.topopolis(WINDOW.segments, WINDOW.axial, WINDOW.circ, 1);
    m.projection({ ring, segment: (local) => local + 1, window });
    for (const tier of [ring, window]) {
      const walker = tier.agents(`walker_${tier.name}`, {});
      tier.setup(1, () => {
        api.spawn(walker, {}, [0, 0, 0]);
      });
      tier.rule(`walk-${tier.name}`, walker, "sequential", (me) => {
        me.penDown();
        me.moveTo([1, 0, 0]);
      });
    }
    const world = m.build(SEED);
    world.step();
    const line = {
      colour: 0,
      end: [1, 0, 0],
      mote: 0,
      start: [0, 0, 0],
      tick: 0,
      width: 1,
    };
    // The ring's walker has the slot after those of its cells, and the window has no patches.
    const own = {
      axialCells: 1,
      circCells: 1,
      segments: SEGMENTS,
      strokes: [{ ...line, mote: SEGMENTS }],
    };
    // The window's first segment is the ring's second, and the ring's first is simulated by no window.
    expect(world.segmentStrokes(1)).toEqual([
      {
        axialCells: WINDOW.axial,
        circCells: WINDOW.circ,
        segment: 0,
        segments: WINDOW.segments,
        strokes: [line],
      },
      { ...own, segment: 1 },
    ]);
    expect(world.segmentStrokes(0)).toEqual([{ ...own, segment: 0 }]);
    expect(() => world.segmentStrokes(SEGMENTS)).toThrow(RangeError);
    // A star system is no ring, and has no segments.
    expect(world.tierView("body").segmentStrokes(0)).toEqual([]);
  },
  "world.tierViews": () => {
    const { m, ring, sky } = tiered();
    const flat = m.tier("flat");
    flat.torus([...FLAT]);
    flat.patches("cell", { mark: api.f64(0) });
    const window = m.tier("window");
    window.topopolis(WINDOW.segments, 2, WINDOW.axial, 1);
    window.patches("patch", { heat: api.f64(WINDOW.heat) });
    m.tier("empty").torus([...FLAT]);
    const probe = sky.agents("probe", { heat: api.f64(WINDOW.heat) });
    const rider = ring.agents("rider", { pace: api.f64(1) });
    flat.agents("stray", {});
    flat.agents("wisp", {});
    sky.setup(1, () => {
      api.spawn(probe, {}, [1, 0, 0]);
    });
    ring.setup(1, () => {
      api.spawn(rider, {}, api.centreOf(NEAR));
    });
    m.projection({ ring, segment: (local) => local, window });
    m.agentLayer(probe, "Probes", { colourBy: "heat", heading: ["heat", "heat", "heat"] });
    m.agentLayer(rider, "Riders", { class: 1, heading: ["pace", "pace", "pace"] });
    const world = m.build(SEED);

    // The primary tier is first, no layer need draw a tier, the window is its ring and a tier with no kind is left out.
    const views = world.tierViews();
    expect(views.map(({ name }) => name)).toEqual(["ring", "sky", "flat"]);
    expect(views.map((view) => view.space().spaceKind.kind)).toEqual([
      "topopolis",
      "orbitalSystem",
      "cubic",
    ]);
    expect(views[0]).toBe(world.tierView("patch"));
    expect(world.tierViews()[1]).toBe(views[1]);
    expect(views[1]?.ring).toBe(views[0]);

    // A free kind no layer draws has one of its own, after those declared and in a class none of them has.
    expect(world.agentLayers.map(({ label }) => label)).toEqual([
      "Probes",
      "Riders",
      "stray",
      "wisp",
    ]);
    expect(world.agentLayers.slice(2)).toEqual([
      { colour: { by: "class", class: 0 }, kind: "stray", label: "stray" },
      { colour: { by: "class", class: 2 }, kind: "wisp", label: "wisp" },
    ]);
    expect(m.definition().agentLayers).toEqual(world.agentLayers);
    const none = { colour: [], heading: [], positions: [], size: [], slots: [] };
    // The star system's motes are in the orbital frame, the ring's in its own segment.
    const { heat } = WINDOW;
    expect(world.orbitalFrame()?.agents).toEqual([
      { colour: [heat], heading: [heat, heat, heat], positions: [1, 0, 0], size: [], slots: [0] },
      none,
      none,
      none,
    ]);
    // The middle of the ring's one cell is that of the window's two along and four around, which stretch a heading as much.
    expect(world.segmentFrame(NEAR, undefined)?.agents).toEqual([
      none,
      {
        colour: [],
        heading: [2, WINDOW.axial, 1],
        positions: [HALF, 1 + HALF, 0],
        size: [],
        slots: [0],
      },
      none,
      none,
    ]);
    expect(world.segmentFrame(FAR, undefined)?.agents).toEqual([none, none, none, none]);
    // A cell layer of the riders has their value in every cell their own covers, and none elsewhere.
    const paced = world.segmentFrame(NEAR, "pace", "rider");
    expect(paced?.values).toEqual(Array.from({ length: 2 * WINDOW.axial }, () => 1));
    expect([paced?.min, paced?.max]).toEqual([1, 1]);
    expect(world.inspectSegmentCell(NEAR, "pace", 0, "rider")).toBe(1);
    expect(world.inspectSegmentCell(FAR, "pace", 0, "rider")).toBeNaN();
  },
};
