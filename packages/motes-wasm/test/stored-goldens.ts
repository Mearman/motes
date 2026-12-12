import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The committed baselines and search goldens in the shape `golden-models.ts` computes, read for the Node tests and the browser end-to-end check alike.
 */

const CRATE = join(import.meta.dirname, "..", "..", "..", "crates", "motes", "tests");
/** The search keys of `search_numeric.json` the bindings reproduce; the rest pin the numerical building blocks, which no search option reaches. */
const NUMERIC_KEYS = ["bayesian", "cmaes", "morris", "sobol"] as const;
/**
 * Reads a committed JSON file of the crate's tests.
 * @param path - Its path under `crates/motes/tests`.
 * @returns The parsed value.
 */
function committed(...path: readonly string[]): unknown {
  return JSON.parse(readFileSync(join(CRATE, ...path), "utf8"));
}

/**
 * A plain object's own property.
 * @param value - The object.
 * @param key - The property.
 * @returns Its value.
 */
function member(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null || !(key in value)) {
    throw new TypeError(`no ${key}`);
  }

  return Reflect.get(value, key);
}

/**
 * The stored baselines by model id: the bits of each metric and the readout of each agent layer.
 * @returns The baselines.
 */
export function storedBaselines(): Record<
  string,
  { metrics: Record<string, unknown>; agents: unknown }
> {
  const file = committed("baselines", "models.json");
  if (typeof file !== "object" || file === null) {
    throw new TypeError("models.json is not an object");
  }

  return Object.fromEntries(
    Object.keys(file).map((id) => {
      const metrics = member(member(file, id), "metrics");
      if (typeof metrics !== "object" || metrics === null) {
        throw new TypeError(`${id} has no metrics`);
      }

      return [
        id,
        {
          agents: member(member(file, id), "agents"),
          metrics: Object.fromEntries(
            Object.keys(metrics).map((name) => [name, member(member(metrics, name), "bits")]),
          ),
        },
      ];
    }),
  );
}

/**
 * What the committed files hold of the search goldens the bindings reproduce.
 * @returns The expected search and numeric entries.
 */
export function storedSearches(): { searches: unknown; numeric: Record<string, unknown> } {
  const numeric = committed("golden", "search_numeric.json");

  return {
    numeric: Object.fromEntries(NUMERIC_KEYS.map((key) => [key, member(numeric, key)])),
    searches: committed("golden", "search.json"),
  };
}
