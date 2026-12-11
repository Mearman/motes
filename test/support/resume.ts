import { restoreWorld } from "../../src/core/index.ts";
import type { World, WorldSpec } from "../../src/core/index.ts";

/**
 * Whether a run interrupted and restored from a snapshot ends in exactly the bytes of the same run left alone.
 * @param spec - The specification the worlds were built from.
 * @param fresh - Builds the world at tick 0, the way the model does.
 * @param ticks - How many ticks the whole run lasts.
 * @param cut - The tick at which the first run is snapshotted and resumed.
 * @returns True when the final bytes are identical.
 */
export function resumesIdentically(
  spec: WorldSpec,
  fresh: () => World,
  ticks: number,
  cut: number,
): boolean {
  const straight = fresh();
  straight.run(ticks);
  const first = fresh();
  first.run(cut);
  const resumed = restoreWorld(spec, first.serialise());
  resumed.run(ticks - cut);
  const expected = Array.from(straight.serialise());
  const actual = Array.from(resumed.serialise());

  return (
    expected.length === actual.length && expected.every((byte, index) => byte === actual[index])
  );
}
