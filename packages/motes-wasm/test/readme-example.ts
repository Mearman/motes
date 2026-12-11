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
