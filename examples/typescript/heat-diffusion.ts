/**
 * Heat conducting between the cells of a torus, with the total exactly conserved.
 *
 * Each cell gives a share of its excess heat to every cooler neighbour through the engine's conserved transfers, so the total heat never changes by a single quantum.
 */
import { createCubicLattice, createWorld, exactPowerOfTwo } from "@mearman/motes-wasm";
import type { World } from "@mearman/motes-wasm";

const SIZE_DEFAULT = 32;
const CONDUCTIVITY_DEFAULT = 0.2;
const HEAT_DEFAULT = 1000;
const QUANTUM_EXPONENT = -10;

/** The model's parameters. */
export interface HeatOptions {
  /** The cells along each side. */
  readonly size?: number;
  /** The share of the excess passed to each cooler neighbour per tick. */
  readonly conductivity?: number;
  /** The heat put into the middle cell. */
  readonly heat?: number;
}

/**
 * Builds the world: a cold torus with one hot cell in the middle.
 * @param seed - The seed.
 * @param options - The parameters, each at its default when absent.
 * @returns The world at tick 0.
 */
export function build(seed: number, options: HeatOptions = {}): World {
  const { conductivity = CONDUCTIVITY_DEFAULT, heat = HEAT_DEFAULT, size = SIZE_DEFAULT } = options;
  const space = createCubicLattice(
    [
      { size, wrap: true },
      { size, wrap: true },
    ],
    "von-neumann",
  );
  const quantum = exactPowerOfTwo(QUANTUM_EXPONENT);
  const world = createWorld({
    kinds: [
      {
        anchored: true,
        fields: { temperature: { initial: 0, quantum, type: "f64" } },
        name: "cell",
      },
    ],
    seed,
    space,
    systems: [
      {
        kind: "cell",
        mode: "synchronous",
        name: "conduction",
        run: (mote, context): void => {
          const own = mote.get("temperature");
          for (const neighbour of context.space.neighbours(mote.slot)) {
            const excess = own - context.read("cell", neighbour, "temperature");
            if (excess > 0) {
              context.transfer("temperature", mote.slot, neighbour, conductivity * excess);
            }
          }
        },
      },
    ],
  });
  const middle = Math.floor(size / 2);
  world.write("cell", middle + middle * size, "temperature", heat);

  return world;
}
