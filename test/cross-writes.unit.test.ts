import { describe, expect, it } from "vitest";
import { createCubicLattice, createWorld, restoreWorld } from "../src/core/index.ts";
import type { SystemSpec, WorldSpec } from "../src/core/index.ts";

const SIDE = 4;
const SEED = 6;
const WALKERS = 6;
const TICKS = 12;
const FIRST = 0;
const SECOND = 1;
const QUANTUM = 0.5;
const STEP_CHOICES = 3;

const torus = createCubicLattice(
  [
    { size: SIDE, wrap: true },
    { size: SIDE, wrap: true },
  ],
  "von-neumann",
);

function spec(systems: readonly SystemSpec[]): WorldSpec {
  return {
    kinds: [
      {
        anchored: true,
        fields: {
          mud: { initial: 0, type: "i32" },
          water: { initial: 0, quantum: QUANTUM, type: "f64" },
        },
        name: "patch",
      },
      { anchored: false, fields: { life: { initial: 1, type: "i32" } }, name: "walker" },
    ],
    seed: SEED,
    space: torus,
    systems,
  };
}

const trampler: SystemSpec = {
  kind: "walker",
  mode: "sequential",
  name: "trample",
  run: (mote, context) => {
    const [x = 0, y = 0] = mote.position;
    mote.moveTo([
      (x + context.rng.nextInt(STEP_CHOICES) - 1 + SIDE) % SIDE,
      (y + context.rng.nextInt(STEP_CHOICES) - 1 + SIDE) % SIDE,
    ]);
    const cell = mote.cell ?? 0;
    context.write("patch", cell, "mud", context.read("patch", cell, "mud") + 1);
  },
};

function populated(systems: readonly SystemSpec[]): ReturnType<typeof createWorld> {
  const world = createWorld(spec(systems));
  for (let index = 0; index < WALKERS; index++) {
    world.spawn("walker", { position: [index % SIDE, Math.floor(index / SIDE)] });
  }

  return world;
}

describe("write across kinds in a sequential pass", () => {
  it("changes a patch at once, so later motes of the same pass see it", () => {
    const seen: number[] = [];
    const watcher: SystemSpec = {
      kind: "walker",
      mode: "sequential",
      name: "watch",
      run: (mote, context) => {
        const cell = mote.cell ?? 0;
        seen.push(context.read("patch", cell, "mud"));
        context.write("patch", cell, "mud", context.read("patch", cell, "mud") + 1);
      },
    };
    const world = createWorld(spec([watcher]));
    world.spawn("walker", { position: [0, 0] });
    world.spawn("walker", { position: [0, 0] });
    world.step();
    expect(seen.toSorted((a, b) => a - b)).toEqual([FIRST, SECOND]);
    expect(world.read("patch", 0, "mud")).toBe(SECOND + 1);
  });

  it("leaves every walker's footprints in the patches, deterministically", () => {
    const first = populated([trampler]);
    const second = populated([trampler]);
    first.run(TICKS);
    second.run(TICKS);
    expect(first.total("patch", "mud")).toBe(WALKERS * TICKS);
    expect(Array.from(first.serialise())).toEqual(Array.from(second.serialise()));
  });

  it("resumes from a snapshot to the identical bytes", () => {
    const straight = populated([trampler]);
    straight.run(TICKS);
    const half = populated([trampler]);
    half.run(TICKS / 2);
    const resumed = restoreWorld(spec([trampler]), half.serialise());
    resumed.run(TICKS / 2);
    expect(Array.from(resumed.serialise())).toEqual(Array.from(straight.serialise()));
  });

  it("refuses a conserved field, which only moves by transfer", () => {
    const cheat: SystemSpec = {
      kind: "walker",
      mode: "sequential",
      name: "cheat",
      run: (_mote, context) => {
        context.write("patch", 0, "water", 1);
      },
    };
    expect(() => {
      populated([cheat]).step();
    }).toThrow(RangeError);
  });
});

describe("write and kill in a synchronous pass", () => {
  it("are refused, since the result must not depend on the order of visit", () => {
    const writer: SystemSpec = {
      kind: "walker",
      mode: "synchronous",
      name: "write",
      run: (_mote, context) => {
        context.write("patch", 0, "mud", 1);
      },
    };
    const killer: SystemSpec = {
      kind: "walker",
      mode: "synchronous",
      name: "kill",
      run: (_mote, context) => {
        context.kill("walker", FIRST);
      },
    };
    expect(() => {
      populated([writer]).step();
    }).toThrow(RangeError);
    expect(() => {
      populated([killer]).step();
    }).toThrow(RangeError);
  });
});

describe("kill across motes", () => {
  it("removes another mote, which is then skipped for the rest of the pass", () => {
    const visits: number[] = [];
    // Whoever is visited first removes every other walker, so no second visit can happen.
    const reaper: SystemSpec = {
      kind: "walker",
      mode: "sequential",
      name: "reap",
      run: (mote, context) => {
        visits.push(mote.slot);
        for (let slot = 0; slot < WALKERS; slot++) {
          if (slot !== mote.slot) {
            context.kill("walker", slot);
          }
        }
      },
    };
    const world = populated([reaper]);
    world.step();
    expect(visits).toHaveLength(SECOND);
    expect(world.count("walker")).toBe(SECOND);
  });

  it("rejects an anchored kind and a dead slot", () => {
    const killAnchored: SystemSpec = {
      kind: "walker",
      mode: "sequential",
      name: "kill-patch",
      run: (_mote, context) => {
        context.kill("patch", 0);
      },
    };
    const killTwice: SystemSpec = {
      kind: "walker",
      mode: "sequential",
      name: "kill-twice",
      run: (mote, context) => {
        context.kill("walker", mote.slot);
        context.kill("walker", mote.slot);
      },
    };
    // One walker only, so a second visit cannot raise the dead-slot error and hide a missing anchored check.
    const lone = createWorld(spec([killAnchored]));
    lone.spawn("walker", { position: [0, 0] });
    expect(() => {
      lone.step();
    }).toThrow(/anchored/);
    expect(() => {
      populated([killTwice]).step();
    }).toThrow(RangeError);
  });
});
