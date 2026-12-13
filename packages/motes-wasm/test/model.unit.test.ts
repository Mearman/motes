import { describe, expect, test } from "vitest";
import { createRng } from "@mearman/motes-wasm";
import * as api from "@mearman/motes-wasm/model";
import { readTable } from "./support/model-table.ts";

const SEED = 7;
const SALT = 0x51;
const SIDE = 4;
const CELLS = SIDE * SIDE;
const MOORE_NEIGHBOURS = 8;
const VON_NEUMANN_NEIGHBOURS = 4;
const TICKS = 3;
const THREE = 3;
const FOUR = 4;
const FIVE = 5;
const SIX = 6;
const SEVEN = 7;
const EIGHT = 8;
const NINE = 9;
const TEN = 10;
const HALF = 0.5;
const QUARTER = 0.25;
const UINT32_MAX = 0xff_ff_ff_ff;
const QUANTUM_EXPONENT = -4;
const SIX_BY_SIX = SIX * SIX;
const PICKS = [SEVEN, EIGHT, NINE];

/**
 * A small model: a torus of `cell` patches (`heat`, `mark`, a conserved `store`) and free `walker`s (`energy`), with parameters `rate`, `size` and `shape`.
 * @returns The model, its kinds and its parameters.
 */
function declare(): {
  readonly m: api.Model;
  readonly cell: api.PatchKind<{
    heat: api.FieldSpec;
    mark: api.FieldSpec;
    store: api.FieldSpec;
  }>;
  readonly walker: api.AgentKind<{ energy: api.FieldSpec }>;
  readonly rate: api.Parameter<number>;
  readonly size: api.Parameter<number>;
  readonly shape: api.Parameter;
} {
  const m = api.model("probe");
  const rate = m.real("rate", { initial: 0.5, max: 1, min: 0 });
  const size = m.integer("size", { initial: SIDE, max: 8, min: 2, unit: "cells" });
  const shape = m.choice("shape", { choices: ["moore", "von-neumann"], initial: "moore" });
  m.torus([size, size], shape);
  const cell = m.patches("cell", {
    heat: api.f64(1),
    mark: api.u8(0),
    store: api.conserved(EIGHT, QUANTUM_EXPONENT),
  });
  const walker = m.agents("walker", { energy: api.f64(2) });

  return { cell, m, rate, shape, size, walker };
}

/** The probe with walkers spawned by its setup at the given points. */
function withWalkers(points: readonly (readonly number[])[]): ReturnType<typeof declare> {
  const probe = declare();
  probe.m.setup(SALT, () => {
    for (const point of points) {
      api.spawn(probe.walker, {}, point);
    }
  });

  return probe;
}

/**
 * The field of every cell, in slot order.
 * @param world - A world of the probe.
 * @param field - A field of `cell`.
 * @returns The values.
 */
function cells(
  world: Readonly<{ layerData: (kind: string, field: string) => { values: Float64Array } }>,
  field: string,
): number[] {
  return Array.from(world.layerData("cell", field).values);
}

/** The names of the members of an object and of its prototypes, other than the object's own. */
function chainNames(value: object, skip: ReadonlySet<string>): string[] {
  const names = new Set<string>();
  for (
    let proto = Reflect.getPrototypeOf(value);
    proto !== null && proto !== Object.prototype;
    proto = Reflect.getPrototypeOf(proto)
  ) {
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name !== "constructor" && !skip.has(name)) {
        names.add(name);
      }
    }
  }

  return [...names];
}

/** What the probe's callbacks captured, by scope. */
const captured: { mote: string[]; list: string[]; kind: string[] } = {
  kind: [],
  list: [],
  mote: [],
};

/** The probe, built with callbacks that capture the members of a mote, a list and a kind. */
function capture(): void {
  const probe = withWalkers([[0, 0]]);
  const fields = new Set(["heat", "mark", "store"]);
  probe.m.rule("capture", probe.cell, "sequential", (me) => {
    captured.mote = chainNames(me, fields);
    captured.list = chainNames(me.neighbours(), new Set());
  });
  captured.kind = Object.keys(probe.cell).filter((name) => !fields.has(name));
  probe.m.build(SEED).step();
}

const table = readTable();

/** The hand-written cases of members that are not pure functions, keyed by `scope.typescript`. */
const CASES: Readonly<Record<string, () => void>> = {
  "kind.all": () => {
    const probe = withWalkers([
      [0, 0],
      [1, 1],
    ]);
    let patches: number[] = [];
    let agents: number[] = [];
    probe.m.metric("seen", () => {
      patches = Array.from(probe.cell.all(), (each) => each.slot);
      agents = Array.from(probe.walker.all(), (each) => each.slot);

      return 0;
    });
    probe.m.build(SEED).metrics();
    expect(patches).toStrictEqual(api.range(CELLS));
    expect(agents).toStrictEqual([0, 1]);
  },
  "kind.anchored": () => {
    const probe = declare();
    expect(probe.cell.anchored).toBe(true);
    expect(probe.walker.anchored).toBe(false);
  },
  "kind.at": () => {
    const probe = declare();
    let heat = Number.NaN;
    probe.m.metric("heat", () => {
      heat = probe.cell.at(FIVE).heat;

      return heat;
    });
    probe.m.build(SEED).metrics();
    expect(heat).toBe(1);
  },
  "kind.name": () => {
    const probe = declare();
    expect(probe.cell.name).toBe("cell");
    expect(probe.walker.name).toBe("walker");
  },
  "list.at": () => {
    const probe = declare();
    let seen: (number | undefined)[] = [];
    probe.m.metric("seen", () => {
      const all = probe.cell.all();
      seen = [all.at(0)?.slot, all.at(-1)?.slot, all.at(CELLS)?.slot];

      return 0;
    });
    probe.m.build(SEED).metrics();
    expect(seen).toStrictEqual([0, CELLS - 1, undefined]);
  },
  "list.best": () => {
    const probe = declare();
    probe.m.setup(SALT, () => {
      probe.cell.at(THREE).set(probe.cell.heat, FIVE);
      probe.cell.at(NINE).set(probe.cell.heat, FIVE);
      probe.cell.at(FOUR).set(probe.cell.heat, 2);
    });
    let best: number[] = [];
    probe.m.metric("best", () => {
      best = Array.from(probe.cell.all().best(probe.cell.heat), (each) => each.slot);

      return 0;
    });
    probe.m.build(SEED).metrics();
    expect(best).toStrictEqual([THREE, NINE]);
  },
  "list.countWhere": () => {
    const probe = declare();
    probe.m.setup(SALT, () => {
      probe.cell.at(1).set(probe.cell.mark, 2);
      probe.cell.at(2).set(probe.cell.mark, 2);
    });
    probe.m.metric("twos", () => probe.cell.all().countWhere(probe.cell.mark, 2));
    expect(probe.m.build(SEED).metrics().twos).toBe(2);
  },
  "list.length": () => {
    const probe = declare();
    probe.m.metric("length", () => probe.cell.all().length);
    expect(probe.m.build(SEED).metrics().length).toBe(CELLS);
  },
  "list.sum": () => {
    const probe = declare();
    probe.m.metric("sum", () => probe.cell.all().sum(probe.cell.heat));
    expect(probe.m.build(SEED).metrics().sum).toBe(CELLS);
  },
  "model.agentLayer": () => {
    const probe = declare();
    probe.m.agentLayer(probe.walker, "Walkers", { class: 1, sizeBy: "energy" });
    probe.m.agentLayer(probe.walker, "Energy", {
      colourBy: "energy",
      colourRange: [0, FOUR],
      heading: ["energy"],
      palette: "diverging",
    });
    expect(probe.m.definition().agentLayers).toStrictEqual([
      {
        colour: { by: "class", class: 1 },
        kind: "walker",
        label: "Walkers",
        size: { field: "energy", range: "auto" },
      },
      {
        colour: { by: "field", field: "energy", palette: "diverging", range: [0, FOUR] },
        heading: ["energy"],
        kind: "walker",
        label: "Energy",
      },
    ]);
    expect(() => {
      probe.m.agentLayer(probe.walker, "None", {});
    }).toThrow(RangeError);
    expect(() => {
      probe.m.agentLayer(probe.walker, "Both", { class: 1, colourBy: "energy" });
    }).toThrow(RangeError);
    expect(() => {
      probe.m.agentLayer(probe.walker, "Missing", { class: 1, sizeBy: "mass" });
    }).toThrow(RangeError);
  },
  "model.agents": () => {
    const probe = declare();
    expect(() => probe.m.agents("walker", {})).toThrow(RangeError);
    expect(() => probe.m.agents("thing", { slot: api.f64() })).toThrow(RangeError);
  },
  "model.bounded": () => {
    const m = api.model("open");
    m.bounded([SIDE, SIDE], "von-neumann");
    m.patches("cell", { mark: api.u8() });
    const world = m.build(SEED);
    expect(world.cellContaining([SIDE, 0])).toBeUndefined();
    expect(world.cellContaining([SIDE - 1, 0])).toBe(SIDE - 1);
    expect(world.space().axisSizes).toStrictEqual(Uint32Array.of(SIDE, SIDE));
  },
  "model.build": () => {
    const probe = declare();
    const world = probe.m.build(SEED, { size: 6 });
    expect(world.space().cellCount).toBe(SIX_BY_SIX);
    expect(world.values).toStrictEqual({ rate: 0.5, shape: "moore", size: 6 });
    expect(() => probe.m.build(SEED, { size: 9 })).toThrow(RangeError);
    expect(() => probe.m.build(SEED, { size: 2.5 })).toThrow(RangeError);
    expect(() => probe.m.build(SEED, { shape: "hex" })).toThrow(RangeError);
    expect(() => probe.m.build(SEED, { nothing: 1 })).toThrow(RangeError);
    const bare = api.model("bare");
    expect(() => bare.build(SEED)).toThrow(Error);
    const detached = probe.m.build;
    expect(detached(SEED).seed).toBe(SEED);
  },
  "model.choice": () => {
    const probe = declare();
    expect(probe.m.definition().parameters.shape).toStrictEqual({
      choices: ["moore", "von-neumann"],
      kind: "choice",
    });
    expect(() => probe.m.choice("other", { choices: ["y"], initial: "x" })).toThrow(RangeError);
  },
  "model.definition": () => {
    const probe = declare();
    probe.m.layer(probe.cell.heat, "Heat", "sequential");
    const definition = probe.m.definition();
    expect(definition).toStrictEqual({
      agentLayers: [],
      baselineTicks: api.DEFAULT_BASELINE_TICKS,
      category: "showcase",
      defaults: { rate: 0.5, shape: "moore", size: SIDE },
      id: "probe",
      layers: [
        { field: "heat", kind: "cell", label: "Heat", palette: "sequential", range: "auto" },
      ],
      parameters: {
        rate: { kind: "real", max: 1, min: 0 },
        shape: { choices: ["moore", "von-neumann"], kind: "choice" },
        size: { kind: "integer", max: 8, min: 2, unit: "cells" },
      },
      summary: "",
      title: "probe",
    });
    expect(probe.m.definition().layers).not.toBe(definition.layers);
  },
  "model.id": () => {
    expect(declare().m.id).toBe("probe");
  },
  "model.integer": () => {
    const probe = declare();
    expect(probe.m.definition().parameters.size).toStrictEqual({
      kind: "integer",
      max: 8,
      min: 2,
      unit: "cells",
    });
    expect(probe.m.definition().defaults.size).toBe(SIDE);
    expect(() => probe.m.integer("big", { initial: 9, max: 8, min: 2 })).toThrow(RangeError);
    expect(() => probe.m.integer("size", { initial: 3, max: 8, min: 2 })).toThrow(RangeError);
  },
  "model.layer": () => {
    const probe = declare();
    probe.m.layer(probe.cell.mark, "Mark", "categorical", [0, 2]);
    expect(probe.m.definition().layers).toStrictEqual([
      { field: "mark", kind: "cell", label: "Mark", palette: "categorical", range: [0, 2] },
    ]);
    expect(() => {
      probe.m.layer(probe.walker.energy, "Energy", "binary");
    }).toThrow(RangeError);
  },
  "model.metric": () => {
    const probe = declare();
    probe.m.metric("second", () => 2);
    probe.m.metric("first", () => 1);
    expect(probe.m.build(SEED).metrics()).toStrictEqual({ first: 1, second: 2 });
    expect(() => {
      probe.m.metric("second", () => THREE);
    }).toThrow(RangeError);
    expect(() => {
      probe.m.metric("Not A Name", () => THREE);
    }).toThrow(RangeError);
  },
  "model.patches": () => {
    const probe = declare();
    expect(() => probe.m.patches("cell", {})).toThrow(RangeError);
    expect(() => probe.m.patches("other", { neighbours: api.f64() })).toThrow(RangeError);
    expect(() => probe.m.patches("Other", {})).toThrow(RangeError);
  },
  "model.real": () => {
    const probe = declare();
    probe.m.real("decay", { initial: 0.1, max: 1, min: 0.01, scale: "log", unit: "per tick" });
    expect(probe.m.definition().parameters.decay).toStrictEqual({
      kind: "real",
      max: 1,
      min: 0.01,
      scale: "log",
      unit: "per tick",
    });
    expect(() => probe.m.real("loud", { initial: 2, max: 1, min: 0 })).toThrow(RangeError);
  },
  "model.rule": () => {
    const probe = declare();
    probe.m.rule("warm", probe.cell, { mode: "synchronous", period: 2 }, (me) => {
      me.set(probe.cell.heat, me.heat + 1);
    });
    probe.m.rule("cool", probe.cell, "sequential", (me) => {
      me.set(probe.cell.mark, me.mark + 1);
    });
    const world = probe.m.build(SEED);
    world.run(FOUR);
    expect(new Set(cells(world, "heat"))).toStrictEqual(new Set([THREE]));
    expect(new Set(cells(world, "mark"))).toStrictEqual(new Set([FOUR]));
  },
  "model.setup": () => {
    const probe = declare();
    probe.m.setup(SALT, () => {
      probe.cell.at(0).set(probe.cell.mark, NINE);
    });
    expect(() => {
      probe.m.setup(SALT, () => {
        probe.cell.at(0);
      });
    }).toThrow(Error);
    expect(cells(probe.m.build(SEED), "mark")[0]).toBe(NINE);
  },
  "model.torus": () => {
    const probe = declare();
    const world = probe.m.build(SEED);
    expect(world.cellContaining([SIDE, 0])).toBe(0);
    expect(world.space().dimensions).toBe(2);
    expect(() => {
      probe.m.torus([SIDE]);
    }).toThrow(Error);
  },
  "module.below": () => {
    const probe = declare();
    probe.m.setup(SALT, () => {
      for (const each of probe.cell.all()) {
        each.set(probe.cell.heat, api.below(TEN));
      }
    });
    const rng = createRng((SEED ^ SALT) >>> 0);
    expect(cells(probe.m.build(SEED), "heat")).toStrictEqual(
      Array.from({ length: CELLS }, () => rng.nextInt(TEN)),
    );
  },
  "module.chance": () => {
    const probe = declare();
    probe.m.setup(SALT, () => {
      for (const each of probe.cell.all()) {
        each.set(probe.cell.mark, api.chance(HALF) ? 1 : 0);
      }
    });
    const rng = createRng((SEED ^ SALT) >>> 0);
    expect(cells(probe.m.build(SEED), "mark")).toStrictEqual(
      Array.from({ length: CELLS }, () => (rng.nextFloat() < HALF ? 1 : 0)),
    );
  },
  "module.count": () => {
    const probe = withWalkers([
      [0, 0],
      [1, 1],
      [1, 1],
    ]);
    probe.m.metric("walkers", () => api.count(probe.walker));
    probe.m.metric("cells", () => api.count(probe.cell));
    expect(probe.m.build(SEED).metrics()).toStrictEqual({ cells: CELLS, walkers: 3 });
  },
  "module.model": () => {
    const m = api.model("probe", {
      baselineTicks: 7,
      category: "lattice",
      summary: "S",
      title: "T",
    });
    expect(m.id).toBe("probe");
    expect(m.definition()).toMatchObject({
      baselineTicks: 7,
      category: "lattice",
      summary: "S",
      title: "T",
    });
    expect(() => api.model("Bad Name")).toThrow(RangeError);
  },
  "module.pick": () => {
    const probe = declare();
    probe.m.setup(SALT, () => {
      for (const each of probe.cell.all()) {
        each.set(probe.cell.heat, api.pick(PICKS));
      }
    });
    const rng = createRng((SEED ^ SALT) >>> 0);
    expect(cells(probe.m.build(SEED), "heat")).toStrictEqual(
      Array.from({ length: CELLS }, () => PICKS.at(rng.nextInt(PICKS.length)) ?? Number.NaN),
    );
    probe.m.metric("empty", () => {
      api.pick([]);

      return 0;
    });
    expect(() => probe.m.build(SEED).metrics()).toThrow(Error);
  },
  "module.random": () => {
    const probe = declare();
    probe.m.setup(SALT, () => {
      for (const each of probe.cell.all()) {
        each.set(probe.cell.heat, api.random());
      }
    });
    const rng = createRng((SEED ^ SALT) >>> 0);
    expect(cells(probe.m.build(SEED), "heat")).toStrictEqual(
      Array.from({ length: CELLS }, () => rng.nextFloat()),
    );
    expect(() => api.random()).toThrow(Error);
  },
  "module.spawn": () => {
    const probe = declare();
    probe.m.setup(SALT, () => {
      api.spawn(probe.walker, { energy: 5 }, api.position(1, 1));
      api.spawn(probe.walker, {}, probe.cell.at(0));
    });
    const data = probe.m.build(SEED).layerData("walker", "energy");
    expect(Array.from(data.values)).toStrictEqual([FIVE, 2]);
    expect(Array.from(data.positions)).toStrictEqual([1, 1, 0, 0]);
  },
  "module.tick": () => {
    const probe = declare();
    probe.m.rule("clock", probe.cell, "synchronous", (me) => {
      me.set(probe.cell.heat, api.tick());
    });
    probe.m.metric("tick", api.tick);
    const world = probe.m.build(SEED);
    world.run(TICKS);
    expect(new Set(cells(world, "heat"))).toStrictEqual(new Set([TICKS - 1]));
    expect(world.metrics().tick).toBe(TICKS);
  },
  "module.total": () => {
    const probe = declare();
    probe.m.metric("heat", () => api.total(probe.cell.heat));
    expect(probe.m.build(SEED).metrics().heat).toBe(CELLS);
  },
  "module.transfer": () => {
    const probe = declare();
    probe.m.rule("give", probe.cell, "synchronous", (me) => {
      api.transfer(probe.cell.store, me, probe.cell.at((me.slot + 1) % CELLS), 1);
    });
    probe.m.metric("store", () => api.total(probe.cell.store));
    const world = probe.m.build(SEED);
    world.run(TICKS);
    expect(world.metrics().store).toBe(EIGHT * CELLS);
    expect(new Set(cells(world, "store"))).toStrictEqual(new Set([EIGHT]));
  },
  "mote.cell": () => {
    const probe = withWalkers([[2, 1]]);
    let seen: number[] = [];
    probe.m.rule("find", probe.walker, "sequential", (me) => {
      seen = [me.cell.slot, probe.cell.at(0).cell.slot];
    });
    probe.m.build(SEED).step();
    expect(seen).toStrictEqual([2 + SIDE, 0]);
  },
  "mote.count": () => {
    const probe = withWalkers([
      [0, 0],
      [0, 0],
      [1, 0],
    ]);
    let seen: number[] = [];
    probe.m.rule("look", probe.cell, "synchronous", (me) => {
      if (me.slot < 2) {
        seen.push(me.count(probe.walker));
      }
    });
    seen = [];
    probe.m.build(SEED).step();
    expect(seen).toStrictEqual([2, 1]);
  },
  "mote.die": () => {
    const probe = withWalkers([
      [0, 0],
      [1, 1],
    ]);
    probe.m.rule("reap", probe.walker, "sequential", (me) => {
      if (me.slot === 0) {
        me.die();
      }
    });
    const world = probe.m.build(SEED);
    world.step();
    expect(Array.from(world.layerData("walker", "energy").slots)).toStrictEqual([1]);
  },
  "mote.first": () => {
    const probe = withWalkers([
      [0, 0],
      [0, 0],
    ]);
    let seen: (number | undefined)[] = [];
    probe.m.rule("look", probe.cell, "synchronous", (me) => {
      if (me.slot < 2) {
        seen.push(me.first(probe.walker)?.slot);
      }
    });
    seen = [];
    probe.m.build(SEED).step();
    expect(seen).toStrictEqual([0, undefined]);
  },
  "mote.moveTo": () => {
    const probe = withWalkers([
      [0, 0],
      [1, 1],
    ]);
    probe.m.rule("go", probe.walker, "sequential", (me) => {
      me.moveTo(me.slot === 0 ? [THREE, THREE] : probe.cell.at(2));
    });
    const world = probe.m.build(SEED);
    world.step();
    expect(Array.from(world.layerData("walker", "energy").positions)).toStrictEqual([
      THREE,
      THREE,
      2,
      0,
    ]);
  },
  "mote.neighbours": () => {
    const probe = declare();
    let seen: number[] = [];
    probe.m.metric("seen", () => {
      seen = Array.from(probe.cell.at(0).neighbours(), (each) => each.slot);

      return 0;
    });
    probe.m.build(SEED).metrics();
    expect(seen).toHaveLength(MOORE_NEIGHBOURS);
    seen = [];
    probe.m.build(SEED, { shape: "von-neumann" }).metrics();
    expect(seen).toHaveLength(VON_NEUMANN_NEIGHBOURS);
  },
  "mote.occupants": () => {
    const probe = withWalkers([
      [1, 0],
      [0, 0],
      [1, 0],
    ]);
    let seen: number[] = [];
    probe.m.metric("seen", () => {
      seen = Array.from(probe.cell.at(1).occupants(probe.walker), (each) => each.slot);

      return 0;
    });
    probe.m.build(SEED).metrics();
    expect(seen).toStrictEqual([0, 2]);
  },
  "mote.position": () => {
    const probe = withWalkers([[2, THREE]]);
    let seen: (readonly number[])[] = [];
    probe.m.metric("seen", () => {
      seen = [probe.cell.at(FIVE).position, probe.walker.at(0).position];

      return 0;
    });
    probe.m.build(SEED).metrics();
    expect(seen).toStrictEqual([
      [1, 1],
      [2, THREE],
    ]);
  },
  "mote.set": () => {
    const probe = declare();
    probe.m.setup(SALT, () => {
      probe.cell.at(2).set(probe.cell.mark, SIX);
    });
    expect(cells(probe.m.build(SEED), "mark")[2]).toBe(SIX);
    probe.m.metric("wrong", () => {
      probe.cell.at(0).set(probe.walker.energy, 1);

      return 0;
    });
    expect(() => probe.m.build(SEED).metrics()).toThrow(RangeError);
  },
  "mote.slot": () => {
    const probe = declare();
    expect(probe.cell.at(SIX).slot).toBe(SIX);
  },
  "mote.within": () => {
    const probe = declare();
    let seen: number[] = [];
    probe.m.metric("seen", () => {
      seen = Array.from(probe.cell.at(0).within(1), (each) => each.slot);

      return 0;
    });
    probe.m.build(SEED).metrics();
    expect(seen[0]).toBe(0);
    expect(seen).toHaveLength(MOORE_NEIGHBOURS + 1);
    expect(new Set(seen).size).toBe(MOORE_NEIGHBOURS + 1);
  },
  "parameter.name": () => {
    expect(declare().size.name).toBe("size");
  },
  "parameter.value": () => {
    const probe = declare();
    expect(() => probe.size.value).toThrow(Error);
    let seen: unknown[] = [];
    probe.m.metric("seen", () => {
      seen = [probe.size.value, probe.rate.value, probe.shape.value];

      return 0;
    });
    probe.m.build(SEED, { rate: 0.25, size: 6, shape: "von-neumann" }).metrics();
    expect(seen).toStrictEqual([SIX, QUARTER, "von-neumann"]);
  },
  "world.agentData": () => {
    const probe = withWalkers([
      [1, 2],
      [THREE, 0],
    ]);
    probe.m.agentLayer(probe.walker, "Energy", {
      colourBy: "energy",
      heading: ["energy", "energy"],
      sizeBy: "energy",
    });
    const data = probe.m.build(SEED).agentData(0);
    expect(Array.from(data.slots)).toStrictEqual([0, 1]);
    expect(Array.from(data.positions)).toStrictEqual([1, 2, THREE, 0]);
    expect(Array.from(data.colour)).toStrictEqual([2, 2]);
    expect(Array.from(data.size)).toStrictEqual([2, 2]);
    expect(Array.from(data.heading)).toStrictEqual([2, 2, 2, 2]);
    expect(() => probe.m.build(SEED).agentData(1)).toThrow(RangeError);
  },
  "world.agentLayers": () => {
    const probe = declare();
    probe.m.agentLayer(probe.walker, "Walkers", { class: 0 });
    expect(probe.m.build(SEED).agentLayers).toStrictEqual(probe.m.definition().agentLayers);
  },
  "world.cellContaining": () => {
    expect(declare().m.build(SEED).cellContaining([1, 2])).toBe(1 + 2 * SIDE);
  },
  "world.dispose": () => {
    const world = declare().m.build(SEED);
    world[Symbol.dispose]();
    expect(() => {
      world.step();
    }).toThrow(Error);
  },
  "world.id": () => {
    expect(declare().m.build(SEED).id).toBe("probe");
  },
  "world.layerBytes": () => {
    const probe = declare();
    probe.m.setup(SALT, () => {
      probe.cell.at(2).set(probe.cell.mark, SEVEN);
    });
    const bytes = probe.m.build(SEED).layerBytes("cell", "mark");
    expect(bytes).toHaveLength(CELLS);
    expect(bytes[2]).toBe(SEVEN);
  },
  "world.layerData": () => {
    const probe = withWalkers([[1, 1]]);
    const world = probe.m.build(SEED);
    const patches = world.layerData("cell", "heat");
    expect(patches.anchored).toBe(true);
    expect(Array.from(patches.slots)).toStrictEqual(api.range(CELLS));
    expect(patches.positions).toHaveLength(0);
    const walkers = world.layerData("walker", "energy");
    expect(walkers.anchored).toBe(false);
    expect(Array.from(walkers.positions)).toStrictEqual([1, 1]);
  },
  "world.layers": () => {
    const probe = declare();
    probe.m.layer(probe.cell.heat, "Heat", "sequential", [0, FOUR]);
    expect(probe.m.build(SEED).layers).toStrictEqual(probe.m.definition().layers);
  },
  "world.metrics": () => {
    const probe = declare();
    probe.m.metric("cells", () => api.count(probe.cell));
    expect(probe.m.build(SEED).metrics()).toStrictEqual({ cells: CELLS });
  },
  "world.restore": () => {
    const probe = declare();
    probe.m.rule("warm", probe.cell, "synchronous", (me) => {
      me.set(probe.cell.heat, me.heat + 1);
    });
    const world = probe.m.build(SEED);
    world.run(2);
    const bytes = world.serialise();
    world.run(THREE);
    world.restore(bytes);
    expect(world.tick).toBe(2);
    expect(new Set(cells(world, "heat"))).toStrictEqual(new Set([THREE]));
  },
  "world.run": () => {
    const probe = declare();
    const world = probe.m.build(SEED);
    world.run(TICKS);
    expect(world.tick).toBe(TICKS);
  },
  "world.seed": () => {
    expect(declare().m.build(-1).seed).toBe(UINT32_MAX);
  },
  "world.serialise": () => {
    const probe = declare();
    const first = probe.m.build(SEED).serialise();
    expect(first).toStrictEqual(probe.m.build(SEED).serialise());
    expect(first.length).toBeGreaterThan(0);
  },
  "world.space": () => {
    const space = declare().m.build(SEED).space();
    expect(space.cellCount).toBe(CELLS);
    expect(space.dimensions).toBe(2);
    expect(space.centres).toHaveLength(2 * CELLS);
    expect(Array.from(space.centres.slice(0, FOUR))).toStrictEqual([0, 0, 1, 0]);
    expect(space.axisSizes).toStrictEqual(Uint32Array.of(SIDE, SIDE));
  },
  "world.step": () => {
    const world = declare().m.build(SEED);
    world.step();
    world.step(2);
    expect(world.tick).toBe(TICKS);
  },
  "world.tick": () => {
    expect(declare().m.build(SEED).tick).toBe(0);
  },
  "world.values": () => {
    expect(declare().m.build(SEED).values).toStrictEqual({ rate: 0.5, shape: "moore", size: SIDE });
  },
};

/**
 * What a language exports under a scope, to compare with the table.
 * @param scope - The scope.
 * @returns The names the TypeScript API has there.
 */
function present(scope: string): string[] {
  if (scope === "module") {
    return Object.keys(api);
  }
  if (scope === "model") {
    return Object.keys(declare().m);
  }
  if (scope === "parameter") {
    const { size } = declare();

    return [...Object.keys(size), ...chainNames(size, new Set())];
  }
  if (scope === "world") {
    const world = declare().m.build(SEED);

    return [
      ...Object.keys(world),
      ...(typeof world[Symbol.dispose] === "function" ? ["dispose"] : []),
    ];
  }
  capture();

  return captured[scope === "kind" || scope === "list" || scope === "mote" ? scope : "kind"];
}

describe("the model API's members", () => {
  const scopes = [...new Set(table.members.map((row) => row.scope))];

  test.each(scopes)("the %s scope has exactly the members the table lists", (scope) => {
    const listed = table.members.filter((row) => row.scope === scope).map((row) => row.typescript);
    expect(present(scope).toSorted()).toStrictEqual(listed.toSorted());
  });

  test("every member without a pure or constant case has a hand-written one, and no case is extra", () => {
    const handWritten = table.members
      .map((row) => `${row.scope}.${row.typescript}`)
      .filter((key) => !(key in table.pure) && !(key in table.constants));
    expect(Object.keys(CASES).toSorted()).toStrictEqual(handWritten.toSorted());
  });

  test("every pure function and constant belongs to a member", () => {
    const keys = new Set(table.members.map((row) => `${row.scope}.${row.typescript}`));
    for (const key of [...Object.keys(table.pure), ...Object.keys(table.constants)]) {
      expect(keys.has(key)).toBe(true);
    }
  });

  test.each(table.members.map((row) => `${row.scope}.${row.typescript}`))("%s", (key) => {
    const constant = table.constants[key];
    if (constant !== undefined) {
      expect(Reflect.get(api, key.slice(key.indexOf(".") + 1))).toBe(constant);

      return;
    }
    const cases = table.pure[key];
    if (cases !== undefined) {
      const name = key.slice(key.indexOf(".") + 1);
      const fn: unknown = Reflect.get(api, name);
      if (typeof fn !== "function") {
        throw new TypeError(`${name} is not a function`);
      }
      for (const each of cases) {
        expect(Reflect.apply(fn, undefined, each.args)).toStrictEqual(each.result);
      }

      return;
    }
    const run = CASES[key];
    if (run === undefined) {
      throw new Error(`${key} has no case`);
    }
    run();
  });
});
