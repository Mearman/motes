import { createCubicLattice, createWorld } from "@mearman/motes-wasm";

/**
 * The model scripts/consumer-smoke.sh runs from a clean project in Node and in a Vite build. crates/motes-py/tests/smoke_model.py and scripts/consumer-smoke/main.rs build the same world, so all print the same digest.
 */

const SIDE = 8;
const SEED = 42;
const QUANTUM = 0.0625;
const SHARE = 8;
const HEAT = 100;
const WALKERS = 4;
const STEP_CHOICES = 3;
const TICKS = 20;
const FNV_OFFSET = 0xcb_f2_9c_e4_84_22_23_25n;
const FNV_PRIME = 0x1_00_00_00_01_b3n;
const SIXTY_FOUR_BITS = 0xff_ff_ff_ff_ff_ff_ff_ffn;
const HEX = 16;
const DIGITS = 16;

/**
 * Runs the smoke model: heat spreading on a torus and walkers moving at random.
 * @returns The FNV-1a digest of the snapshot after the run, in 16 hex digits.
 */
export function smokeDigest(): string {
  const space = createCubicLattice(
    [
      { size: SIDE, wrap: true },
      { size: SIDE, wrap: true },
    ],
    "moore",
  );
  const world = createWorld({
    kinds: [
      {
        anchored: true,
        fields: { heat: { initial: 0, quantum: QUANTUM, type: "f64" } },
        name: "cell",
      },
      { anchored: false, fields: { steps: { initial: 0, type: "i32" } }, name: "walker" },
    ],
    seed: SEED,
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
      {
        kind: "walker",
        mode: "sequential",
        name: "walk",
        run: (mote, context): void => {
          const [x = 0, y = 0] = mote.position;
          mote.moveTo([
            x + context.rng.nextInt(STEP_CHOICES) - 1,
            y + context.rng.nextInt(STEP_CHOICES) - 1,
          ]);
          mote.set("steps", mote.get("steps") + 1);
        },
      },
    ],
  });
  world.write("cell", 0, "heat", HEAT);
  for (let index = 0; index < WALKERS; index++) {
    world.spawn("walker", { position: [index, index + index] });
  }
  world.run(TICKS);
  let hash = FNV_OFFSET;
  for (const byte of world.serialise()) {
    hash = ((hash ^ BigInt(byte)) * FNV_PRIME) & SIXTY_FOUR_BITS;
  }

  return hash.toString(HEX).padStart(DIGITS, "0");
}
