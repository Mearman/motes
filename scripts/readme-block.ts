/**
 * Prints one fenced block of the root README, so CI runs its examples from the page a reader copies them from.
 *
 * Usage: node scripts/readme-block.ts <heading> <language>
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readmeBlock } from "./readme-blocks.ts";

const [heading, language] = process.argv.slice(2);
if (heading === undefined || language === undefined) {
  throw new Error("usage: node scripts/readme-block.ts <heading> <language>");
}
const readme = readFileSync(join(import.meta.dirname, "..", "README.md"), "utf8");
process.stdout.write(readmeBlock(readme, heading, language));
