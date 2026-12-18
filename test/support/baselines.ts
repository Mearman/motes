import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fnv1a64 } from "../../src/web/index.ts";
import { isRecord } from "./records.ts";

const BASELINES = join(
  import.meta.dirname,
  "..",
  "..",
  "crates",
  "motes",
  "tests",
  "golden",
  "v3_manifest.json",
);
const HEX = 16;
const BITS_DIGITS = 16;

/** What a baseline holds of an agent layer after its ticks. */
export interface BaselineAgents {
  readonly colour: string;
  readonly count: number;
  readonly heading: string;
  readonly kind: string;
  readonly positions: string;
  readonly size: string;
  readonly slots: string;
}

/** A registered model's stored baseline: the seed and ticks it was run at, the bit pattern of each metric and the readout of each agent layer. */
export interface Baseline {
  readonly agents: readonly BaselineAgents[];
  readonly metrics: Readonly<Record<string, string>>;
  readonly seed: number;
  readonly ticks: number;
}

function isAgents(value: unknown): value is BaselineAgents {
  return (
    isRecord(value) &&
    ["colour", "heading", "kind", "positions", "size", "slots"].every(
      (member) => typeof value[member] === "string",
    ) &&
    typeof value.count === "number"
  );
}

function readManifestBaselines(): Readonly<Record<string, Readonly<Record<string, Baseline>>>> {
  const parsed: unknown = JSON.parse(readFileSync(BASELINES, "utf8"));
  if (!isRecord(parsed) || !isRecord(parsed.baselines)) {
    throw new TypeError("v3_manifest.json has no baselines");
  }

  return Object.fromEntries(
    Object.entries(parsed.baselines).map(([id, bySeed]) => {
      if (!isRecord(bySeed)) {
        throw new TypeError(`the baselines of ${id} are malformed`);
      }

      return [
        id,
        Object.fromEntries(
          Object.entries(bySeed).map(([seed, entry]) => {
            if (
              !isRecord(entry) ||
              entry.seed !== Number(seed) ||
              typeof entry.ticks !== "number" ||
              !isRecord(entry.metrics) ||
              !Array.isArray(entry.agents) ||
              !entry.agents.every(isAgents)
            ) {
              throw new TypeError(`the baseline of ${id} at seed ${seed} is malformed`);
            }

            return [
              seed,
              {
                agents: entry.agents,
                metrics: Object.fromEntries(
                  Object.entries(entry.metrics).map(([name, metric]) => {
                    if (!isRecord(metric) || typeof metric.bits !== "string") {
                      throw new TypeError(
                        `the baseline of ${id} at seed ${seed} has no bits for ${name}`,
                      );
                    }

                    return [name, metric.bits];
                  }),
                ),
                seed: entry.seed,
                ticks: entry.ticks,
              },
            ];
          }),
        ),
      ];
    }),
  );
}

/**
 * The stored baselines of the registered models at the lowest seed the manifest holds, which the gallery and application checks run: they pin each case's own seed against the baseline's, so a case moved to another seed fails there.
 * The manifest is `crates/motes/tests/golden/v3_manifest.json`, which the engine's own tests keep equal to the shipped models at every baseline seed.
 * @returns Each model's baseline by its id.
 * @throws TypeError when the file is not shaped as the engine writes it or holds a model with no seed.
 */
export function readBaselines(): Readonly<Record<string, Baseline>> {
  return Object.fromEntries(
    Object.entries(readManifestBaselines()).map(([id, bySeed]) => {
      const lowest = Object.keys(bySeed).toSorted((a, b) => Number(a) - Number(b))[0];
      const baseline = lowest === undefined ? undefined : bySeed[lowest];
      if (baseline === undefined) {
        throw new TypeError(`the manifest holds no baseline of ${id}`);
      }

      return [id, baseline];
    }),
  );
}

/**
 * The 16 hex digits of a double's bit pattern, as the baselines write metrics.
 * @param value - The number.
 * @returns Its bits.
 */
export function bitsOf(value: number): string {
  const view = new DataView(new ArrayBuffer(Float64Array.BYTES_PER_ELEMENT));
  view.setFloat64(0, value);

  return view.getBigUint64(0).toString(HEX).padStart(BITS_DIGITS, "0");
}

/**
 * The digest of the little-endian bytes of some doubles, as the baselines digest each array of an agent layer.
 * @param values - The doubles.
 * @returns The digest.
 */
export function digestDoubles(values: readonly number[]): string {
  return fnv1a64(new Uint8Array(Float64Array.from(values).buffer));
}
