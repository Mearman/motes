import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { SHAPE_DIGESTS_FILE, shapeChanges, shapeRuns } from "../test/support/shape-changes.ts";
import type { ShapeDigest } from "../test/support/shape-changes.ts";

/**
 * Writes the command line's digests of the worlds the viewer rebuilds when a parameter changes a model's space, which the viewer's check (`e2e/parameter-shape.e2e.spec.ts`) compares its digests with.
 *
 * Usage: `node scripts/parameter-shape-digests.ts <motes binary>`, the binary built from this checkout (`cargo build -p motes-cli --release`, then `target/release/motes`). Run it when a model or parameter that changes a space is added, removed or changed: `test/shape-changes.unit.test.ts` fails until the file lists exactly the runs, and `crates/motes-cli/tests/cli/parameter_shape.rs` fails when the binary no longer prints a digest it holds.
 */
const binary = process.argv[2];
if (binary === undefined) {
  throw new Error("usage: node scripts/parameter-shape-digests.ts <motes binary>");
}
const digests: ShapeDigest[] = shapeRuns(shapeChanges()).map((run) => {
  const parameters = Object.entries(run.values).flatMap(([name, value]) => [
    "--param",
    `${name}=${String(value)}`,
  ]);
  const digest = execFileSync(
    binary,
    ["digest", run.model, ...parameters, "--seed", String(run.seed), "--ticks", String(run.ticks)],
    { encoding: "utf8" },
  ).trim();

  // The keys in the order the repository's JSON keeps them (`json/sort-keys`); a run's values have one key at most.
  return { digest, model: run.model, seed: run.seed, ticks: run.ticks, values: run.values };
});
writeFileSync(SHAPE_DIGESTS_FILE, `${JSON.stringify(digests, undefined, 2)}\n`);
console.log(`${String(digests.length)} digests written to ${SHAPE_DIGESTS_FILE}`);
