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

/**
 * The stored baselines of the registered models, read from `crates/motes/tests/golden/v3_manifest.json`, which the engine's own tests keep equal to the shipped models.
 * @returns Each model's baseline by its id.
 * @throws TypeError when the file is not shaped as the engine writes it.
 */
export function readBaselines(): Readonly<Record<string, Baseline>> {
  const parsed: unknown = JSON.parse(readFileSync(BASELINES, "utf8"));
  if (!isRecord(parsed) || !isRecord(parsed.baselines)) {
    throw new TypeError("v3_manifest.json has no baselines");
  }

  return Object.fromEntries(
    Object.entries(parsed.baselines).map(([id, entry]) => {
      if (
        !isRecord(entry) ||
        typeof entry.seed !== "number" ||
        typeof entry.ticks !== "number" ||
        !isRecord(entry.metrics) ||
        !Array.isArray(entry.agents) ||
        !entry.agents.every(isAgents)
      ) {
        throw new TypeError(`the baseline of ${id} is malformed`);
      }

      return [
        id,
        {
          agents: entry.agents,
          metrics: Object.fromEntries(
            Object.entries(entry.metrics).map(([name, metric]) => {
              if (!isRecord(metric) || typeof metric.bits !== "string") {
                throw new TypeError(`the baseline of ${id} has no bits for ${name}`);
              }

              return [name, metric.bits];
            }),
          ),
          seed: entry.seed,
          ticks: entry.ticks,
        },
      ];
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
