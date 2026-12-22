import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fnv1a64 } from "./golden-models.ts";

/**
 * The committed v3 manifest in the shape `golden-models.ts` and `golden-worlds.ts` compute, read for Node tests.
 */

const CRATE = join(import.meta.dirname, "..", "..", "..", "crates", "motes", "tests");
const MANIFEST_VERSION = 3;
/** Canonical schema descriptor hashed into `v3_manifest.json`'s `schemaHash`. */
export const MANIFEST_SCHEMA_DESCRIPTOR =
  "motes-v3-manifest|top:baselines,crossLanguageModels,formatVersion,maths,noise,rng,schemaHash,search,searchNumeric,spaces,transfers,worlds|space:axisSizes,cellContaining,cellCount,cellsWithin(0, 2),centres,kind,reverseEdge,rowStart,sources,targets|world:probesAfterEachTick,snapshots";
/** The search keys of `searchNumeric` the bindings reproduce; the rest pin lower-level numerical blocks. */
const NUMERIC_KEYS = ["bayesian", "cmaes", "morris", "sobol"] as const;

export interface CrossLanguageModels {
  readonly seed: number;
  readonly ticks: number;
  readonly models: Readonly<Record<string, { readonly digest: string; readonly module: string }>>;
}

export interface TransferGoldenCase {
  readonly quantum: string;
  readonly balances: readonly string[];
  readonly requests: readonly (readonly [number, number, string])[];
  readonly change: readonly string[];
}

export interface V3Manifest {
  readonly formatVersion: number;
  readonly schemaHash: string;
  readonly baselines: Readonly<Record<string, unknown>>;
  readonly crossLanguageModels: CrossLanguageModels;
  readonly maths: {
    readonly inputs: Readonly<Record<string, readonly string[]>>;
    readonly outputs: Readonly<Record<string, unknown>>;
  };
  readonly noise: {
    readonly hashToUnit: readonly string[];
    readonly valueNoise: Readonly<Record<string, readonly string[]>>;
    readonly fractalNoise: readonly string[];
  };
  readonly rng: Readonly<Record<string, unknown>>;
  readonly search: unknown;
  readonly searchNumeric: Readonly<Record<string, unknown>>;
  readonly spaces: Readonly<Record<string, unknown>>;
  readonly transfers: readonly TransferGoldenCase[];
  readonly worlds: Readonly<Record<string, unknown>>;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function member(value: unknown, key: string): unknown {
  if (!isObjectRecord(value) || !(key in value)) {
    throw new TypeError(`no ${key}`);
  }

  return Reflect.get(value, key);
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function isStringRecordOfArrays(
  value: unknown,
): value is Readonly<Record<string, readonly string[]>> {
  return isObjectRecord(value) && Object.values(value).every(isStringArray);
}

function isCrossLanguageModels(value: unknown): value is CrossLanguageModels {
  return (
    isObjectRecord(value) &&
    typeof value.seed === "number" &&
    typeof value.ticks === "number" &&
    isObjectRecord(value.models)
  );
}

function isTransferRequest(value: unknown): value is readonly [number, number, string] {
  return (
    Array.isArray(value) &&
    value.length === MANIFEST_VERSION &&
    typeof value[0] === "number" &&
    typeof value[1] === "number" &&
    typeof value[2] === "string"
  );
}

function isTransferCase(value: unknown): value is TransferGoldenCase {
  return (
    isObjectRecord(value) &&
    typeof value.quantum === "string" &&
    isStringArray(value.balances) &&
    Array.isArray(value.requests) &&
    value.requests.every(isTransferRequest) &&
    isStringArray(value.change)
  );
}

function isV3Manifest(value: unknown): value is V3Manifest {
  if (!isObjectRecord(value)) {
    return false;
  }
  const maths = value.maths;
  const noise = value.noise;

  return (
    typeof value.formatVersion === "number" &&
    typeof value.schemaHash === "string" &&
    isObjectRecord(value.baselines) &&
    isCrossLanguageModels(value.crossLanguageModels) &&
    isObjectRecord(maths) &&
    isStringRecordOfArrays(maths.inputs) &&
    isObjectRecord(maths.outputs) &&
    isObjectRecord(noise) &&
    isStringArray(noise.hashToUnit) &&
    isStringRecordOfArrays(noise.valueNoise) &&
    isStringArray(noise.fractalNoise) &&
    isObjectRecord(value.rng) &&
    "search" in value &&
    isObjectRecord(value.searchNumeric) &&
    isObjectRecord(value.spaces) &&
    Array.isArray(value.transfers) &&
    value.transfers.every(isTransferCase) &&
    isObjectRecord(value.worlds)
  );
}

/** Reads and validates `crates/motes/tests/golden/v3_manifest.json`. */
export function storedManifest(): V3Manifest {
  const raw: unknown = JSON.parse(readFileSync(join(CRATE, "golden", "v3_manifest.json"), "utf8"));
  if (!isV3Manifest(raw)) {
    throw new TypeError("v3_manifest.json is malformed");
  }
  const expectedHash = fnv1a64(new TextEncoder().encode(MANIFEST_SCHEMA_DESCRIPTOR));
  if (raw.formatVersion !== MANIFEST_VERSION) {
    throw new Error(`expected formatVersion === 3, got ${String(raw.formatVersion)}`);
  }
  if (raw.schemaHash !== expectedHash) {
    throw new Error(`expected schemaHash ${expectedHash}, got ${raw.schemaHash}`);
  }

  return raw;
}

/** The stored baselines of one model at one seed: the bits of each metric, the readout of each agent layer and the digest of the snapshot. */
interface StoredBaseline {
  metrics: Record<string, unknown>;
  agents: unknown;
  digest: unknown;
}

/**
 * The stored baselines by model id and then by the decimal text of each seed: the bits of each metric, the readout of each agent layer and the digest of the snapshot.
 * @returns The baselines.
 * @throws TypeError when a model's entry is keyed by a seed it was not run at.
 */
export function storedBaselines(): Record<string, Record<string, StoredBaseline>> {
  const { baselines } = storedManifest();

  return Object.fromEntries(
    Object.keys(baselines).map((id) => {
      const bySeed = member(baselines, id);
      if (!isObjectRecord(bySeed)) {
        throw new TypeError(`${id} has no baselines`);
      }

      return [
        id,
        Object.fromEntries(
          Object.keys(bySeed).map((seed) => {
            const entry = member(bySeed, seed);
            const metrics = member(entry, "metrics");
            if (!isObjectRecord(metrics)) {
              throw new TypeError(`${id} at seed ${seed} has no metrics`);
            }
            if (String(member(entry, "seed")) !== seed) {
              throw new TypeError(`${id} holds the baseline of another seed under ${seed}`);
            }

            return [
              seed,
              {
                agents: member(entry, "agents"),
                digest: member(entry, "digest"),
                metrics: Object.fromEntries(
                  Object.keys(metrics).map((name) => [name, member(member(metrics, name), "bits")]),
                ),
              },
            ];
          }),
        ),
      ];
    }),
  );
}

/**
 * The seeds the manifest stores a baseline at, which the Rust engine's `BASELINE_SEEDS` defines: the one set every model holds, so the bindings check the pairs the manifest holds and not a copy of the set.
 * @returns The seeds in ascending order.
 * @throws TypeError when there are no models or seeds, or a model's seeds differ from the first model's.
 */
export function storedBaselineSeeds(): number[] {
  const seedsOf = Object.entries(storedBaselines()).map(
    ([id, bySeed]) =>
      [
        id,
        Object.keys(bySeed)
          .map(Number)
          .toSorted((a, b) => a - b),
      ] as const,
  );
  const first = seedsOf[0];
  if (first === undefined || first[1].length === 0) {
    throw new TypeError("the manifest holds no baseline seeds");
  }
  const odd = seedsOf.filter(([, seeds]) => seeds.join() !== first[1].join());
  if (odd.length > 0) {
    throw new TypeError(`${odd.map(([id]) => id).join(", ")} hold other seeds than ${first[0]}`);
  }

  return first[1];
}

/**
 * What the committed manifest holds of the search goldens the bindings reproduce.
 * @returns The expected search and numeric entries.
 */
export function storedSearches(): { searches: unknown; numeric: Record<string, unknown> } {
  const manifest = storedManifest();

  return {
    numeric: Object.fromEntries(
      NUMERIC_KEYS.map((key) => [key, member(manifest.searchNumeric, key)]),
    ),
    searches: manifest.search,
  };
}

/** Cross-language parity expectations from `v3_manifest.json`. */
export function storedCrossLanguageModels(): CrossLanguageModels {
  return storedManifest().crossLanguageModels;
}
