import type { ModelWorld } from "@mearman/motes-wasm";
import { createTimeTravel } from "@mearman/motes/web";
import type { TimeTravel, TravelInstance } from "@mearman/motes/web";

/** The ticks between snapshots at the start of a run. */
const SNAPSHOT_INTERVAL = 50;
const BYTES_PER_MEBIBYTE = 1_048_576;
/** The memory the snapshots of a run may use. */
const SNAPSHOT_BUDGET_MEBIBYTES = 128;
const SNAPSHOT_BUDGET_BYTES = SNAPSHOT_BUDGET_MEBIBYTES * BYTES_PER_MEBIBYTE;

/**
 * A run of a model's world that can be moved to any tick.
 * @param world - The world, at tick 0.
 * @param metrics - The numbers recorded at every tick.
 * @returns The run.
 */
export function travelThrough(world: ModelWorld, metrics: TravelInstance["metrics"]): TimeTravel {
  return createTimeTravel({
    budgetBytes: SNAPSHOT_BUDGET_BYTES,
    build: () => ({
      metrics,
      world: {
        load: (bytes) => {
          world.restore(bytes);
        },
        serialise: () => world.serialise(),
        step: () => {
          world.step();
        },
        get tick() {
          return world.tick;
        },
      },
    }),
    interval: SNAPSHOT_INTERVAL,
  });
}
