import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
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
/** The manifest's file name, which the messages of a missing or malformed baseline name. */
const MANIFEST_NAME = basename(BASELINES);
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

/** A registered model's stored baseline: the seed and ticks it was run at, the bit pattern of each metric, the readout of each agent layer and the digest of the snapshot, taken after the metrics are read. */
export interface Baseline {
  readonly agents: readonly BaselineAgents[];
  readonly digest: string;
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

/** Every stored baseline: each model's by the decimal text of the seed it was run at. */
type SeededBaselines = Readonly<Record<string, Readonly<Record<string, Baseline>>>>;

function readManifestBaselines(): SeededBaselines {
  const parsed: unknown = JSON.parse(readFileSync(BASELINES, "utf8"));
  if (!isRecord(parsed) || !isRecord(parsed.baselines)) {
    throw new TypeError(`${MANIFEST_NAME} has no baselines`);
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
              !entry.agents.every(isAgents) ||
              typeof entry.digest !== "string"
            ) {
              throw new TypeError(`the baseline of ${id} at seed ${seed} is malformed`);
            }

            return [
              seed,
              {
                agents: entry.agents,
                digest: entry.digest,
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
 * The seeds the manifest stores a baseline at, which the engine's `BASELINE_SEEDS` defines: the one set every model holds, read from the manifest and never copied.
 * @param stored - The manifest's baselines.
 * @returns The seeds, ascending.
 * @throws TypeError when the manifest holds no baselines or the models do not all hold the same seeds.
 */
function seedsOf(stored: SeededBaselines): readonly number[] {
  const [first] = Object.values(stored);
  if (first === undefined) {
    throw new TypeError("the manifest holds no baselines");
  }
  const seeds = Object.keys(first)
    .map(Number)
    .toSorted((a, b) => a - b);
  if (seeds.length === 0) {
    throw new TypeError("the manifest holds no seed");
  }
  for (const [id, bySeed] of Object.entries(stored)) {
    const held = Object.keys(bySeed)
      .map(Number)
      .toSorted((a, b) => a - b);
    if (held.join() !== seeds.join()) {
      throw new TypeError(`the baselines of ${id} are not at the seeds ${seeds.join(", ")}`);
    }
  }

  return seeds;
}

/**
 * The seeds every model's baseline is stored at.
 * @returns The seeds, ascending.
 * @throws TypeError when the file is not shaped as the engine writes it or the models do not all hold the same seeds.
 */
export function baselineSeeds(): readonly number[] {
  return seedsOf(readManifestBaselines());
}

/**
 * Every stored baseline of the registered models, at every seed the manifest holds.
 * The manifest is `crates/motes/tests/golden/v3_manifest.json`, which the engine's own tests keep equal to the shipped models at every baseline seed.
 * @returns Each model's baselines by its id and then by the seed they were run at.
 * @throws TypeError when the file is not shaped as the engine writes it or the models do not all hold the same seeds.
 */
export function readSeededBaselines(): Readonly<
  Record<string, Readonly<Record<number, Baseline>>>
> {
  const stored = readManifestBaselines();
  seedsOf(stored);

  return Object.fromEntries(
    Object.entries(stored).map(([id, bySeed]) => [
      id,
      Object.fromEntries(Object.values(bySeed).map((entry) => [entry.seed, entry])),
    ]),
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
 * One model's baseline from the baselines read by `readBaselines`, so a model the manifest does not hold fails with a message naming the manifest.
 * @param baselines - The baselines, by model id.
 * @param id - The model.
 * @returns Its baseline.
 * @throws RangeError when the manifest holds no baseline of the model.
 */
export function baselineOf(baselines: Readonly<Record<string, Baseline>>, id: string): Baseline {
  const baseline = baselines[id];
  if (baseline === undefined) {
    throw new RangeError(`${MANIFEST_NAME} has no baseline of ${id}`);
  }

  return baseline;
}

/**
 * One model's baselines at every seed from the baselines read by `readSeededBaselines`, so a model the manifest does not hold fails with a message naming the manifest.
 * @param seeded - The baselines, by model id and then by seed.
 * @param id - The model.
 * @returns Its baselines, by ascending seed.
 * @throws RangeError when the manifest holds no baseline of the model.
 */
export function seededBaselinesOf(
  seeded: Readonly<Record<string, Readonly<Record<number, Baseline>>>>,
  id: string,
): readonly Baseline[] {
  const bySeed = seeded[id];
  if (bySeed === undefined) {
    throw new RangeError(`${MANIFEST_NAME} has no baseline of ${id}`);
  }

  return Object.values(bySeed).toSorted((a, b) => a.seed - b.seed);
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
