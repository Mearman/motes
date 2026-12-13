import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { corpusCases, runTypeScript, writePython } from "../test/support/printed-corpus.ts";

/**
 * Prints every program of the document corpus as Python into a directory and writes beside each the outcome of the same document printed as TypeScript and run on the WebAssembly engine, which the Python tests of `crates/motes-py` read. Nothing it writes is committed: the printed programs are generated each run.
 *
 * Usage: `node scripts/emit-corpus.ts <directory>`.
 */
const directory = process.argv[2];
if (directory === undefined) {
  throw new Error("usage: node scripts/emit-corpus.ts <directory>");
}
mkdirSync(directory, { recursive: true });
await Promise.all(
  corpusCases().map(async (entry) => {
    writePython(entry, directory);
    const outcome = await runTypeScript(entry, join(directory, "typescript"));
    writeFileSync(join(directory, `${entry.id}.expected.json`), `${JSON.stringify(outcome)}\n`);
  }),
);
