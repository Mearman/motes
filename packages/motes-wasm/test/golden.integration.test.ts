import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import * as motes from "@mearman/motes-wasm";
import { goldenWorlds } from "./golden-worlds.ts";

/** The committed golden worlds, regenerated only by `cargo run -p motes --example golden`. */
const golden: unknown = JSON.parse(
  readFileSync(
    join(
      import.meta.dirname,
      "..",
      "..",
      "..",
      "crates",
      "motes",
      "tests",
      "golden",
      "worlds.json",
    ),
    "utf8",
  ),
);

test("the Node build reproduces every golden world from TypeScript behaviours", () => {
  expect(goldenWorlds(motes)).toEqual(golden);
});
