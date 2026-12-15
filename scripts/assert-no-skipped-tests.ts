import { readFileSync } from "node:fs";
import { skippedTests } from "./playwright-skipped.ts";

/**
 * Fails a Playwright run in which any test was skipped.
 *
 * Usage: `node scripts/assert-no-skipped-tests.ts <report.json>`, where the report is Playwright's JSON reporter output. Exits 1 naming each skipped test, and non-zero with the error when the report is missing or unreadable.
 */
const [path] = process.argv.slice(2);
if (path === undefined) {
  throw new Error("usage: node scripts/assert-no-skipped-tests.ts <report.json>");
}
const skipped = skippedTests(JSON.parse(readFileSync(path, "utf8")));
if (skipped.length > 0) {
  console.error(
    `${String(skipped.length)} skipped test(s): a browser check that cannot run must fail, not skip`,
  );
  for (const test of skipped) {
    console.error(`  ${test}`);
  }
  process.exitCode = 1;
}
