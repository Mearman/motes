import * as api from "@mearman/motes-wasm/model";

export const SEED = 7;
export const SALT = 0x51;
export const SIDE = 4;
export const CELLS = SIDE * SIDE;
export const MOORE_NEIGHBOURS = 8;
export const VON_NEUMANN_NEIGHBOURS = 4;
export const TICKS = 3;
export const THREE = 3;
export const FOUR = 4;
export const FIVE = 5;
export const SIX = 6;
export const SEVEN = 7;
export const EIGHT = 8;
export const NINE = 9;
export const TEN = 10;
export const HALF = 0.5;
export const QUARTER = 0.25;
export const UINT32_MAX = 0xff_ff_ff_ff;
export const QUANTUM_EXPONENT = -4;
export const SIX_BY_SIX = SIX * SIX;
export const PICKS = [SEVEN, EIGHT, NINE];

/**
 * A small model: a torus of `cell` patches (`heat`, `mark`, a conserved `store`) and free `walker`s (`energy`), with parameters `rate`, `size` and `shape`.
 * @returns The model, its kinds and its parameters.
 */
export function declare(): {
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
export function withWalkers(points: readonly (readonly number[])[]): ReturnType<typeof declare> {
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
export function cells(
  world: Readonly<{ layerData: (kind: string, field: string) => { values: Float64Array } }>,
  field: string,
): number[] {
  return Array.from(world.layerData("cell", field).values);
}

/** The names of the members of an object and of its prototypes, other than the object's own. */
export function chainNames(value: object, skip: ReadonlySet<string>): string[] {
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
export const captured: { mote: string[]; list: string[]; kind: string[] } = {
  kind: [],
  list: [],
  mote: [],
};

/** The probe, built with callbacks that capture the members of a mote, a list and a kind. */
export function capture(): void {
  const probe = withWalkers([[0, 0]]);
  const fields = new Set(["heat", "mark", "store"]);
  probe.m.rule("capture", probe.cell, "sequential", (me) => {
    captured.mote = chainNames(me, fields);
    captured.list = chainNames(me.neighbours(), new Set());
  });
  captured.kind = Object.keys(probe.cell).filter((name) => !fields.has(name));
  probe.m.build(SEED).step();
}
