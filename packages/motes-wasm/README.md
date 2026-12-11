# @mearman/motes-wasm

The [motes](https://github.com/Mearman/motes) engine compiled to WebAssembly: agent-based modelling with one primitive for agents and environment, deterministic to the last bit in Node and in every browser. The engine is the Rust crate `motes`; behaviours are TypeScript functions it calls once per mote, and the API is that of the TypeScript engine (`createCubicLattice`, `createWorld`, `restoreWorld`, `world.step`, `run`, `spawn`, `read`, `write`, `serialise`).

```sh
npm install @mearman/motes-wasm
```

```ts
import {
  createCubicLattice,
  createWorld,
  exactPowerOfTwo,
  restoreWorld,
} from "@mearman/motes-wasm";
import type { WorldSpec } from "@mearman/motes-wasm";

const SIDE = 16;
const QUANTUM_EXPONENT = -10;
const SHARE = 8;
const HEAT = 100;
const TICKS = 50;

// Heat spreads between the cells of a torus; the total is conserved to the last bit.
const space = createCubicLattice(
  [
    { size: SIDE, wrap: true },
    { size: SIDE, wrap: true },
  ],
  "von-neumann",
);
const spec: WorldSpec = {
  kinds: [
    {
      anchored: true,
      fields: { heat: { initial: 0, quantum: exactPowerOfTwo(QUANTUM_EXPONENT), type: "f64" } },
      name: "cell",
    },
  ],
  seed: 1,
  space,
  systems: [
    {
      kind: "cell",
      mode: "synchronous",
      name: "spread",
      run: (mote, context): void => {
        const share = mote.get("heat") / SHARE;
        for (const neighbour of space.neighbours(mote.slot)) {
          context.transfer("heat", mote.slot, neighbour, share);
        }
      },
    },
  ],
};
const world = createWorld(spec);
world.write("cell", 0, "heat", HEAT);
world.run(TICKS);
// A snapshot restores to a world that continues the identical run.
const restored = restoreWorld(spec, world.serialise());
restored.run(TICKS);
world.run(TICKS);

// The total is exactly the 100 put in.
export const total = world.total("cell", "heat");
// The restored world matches the original byte for byte.
export const identical = restored.serialise().join() === world.serialise().join();
```

The same import works in Node 24 and later (the module is read from disk synchronously), in Vite and other bundlers, and in a Web Worker (the module is fetched from beside the entry with top-level `await`). In the Vite development server, list the package in `optimizeDeps.exclude` so the WebAssembly file is served from the package rather than the dependency cache.

A behaviour receives a `mote` and a `context`. The mote object is reused for every mote of a pass and is valid only during its call; the context reads and writes other motes, draws from the world's generator, transfers conserved quantities and spawns motes. Kinds and fields are named as strings but crossed into the engine as indices, so a call costs one boundary crossing per operation. Errors the engine refuses are `RangeError`s with the engine's message; an exception a behaviour throws reaches the caller of `step` or `run` unchanged.

Spaces must come from `createCubicLattice`, `createHexLattice` or `createGeodesicSphere`, because the engine itself answers every spatial query.

## Licence

MIT
