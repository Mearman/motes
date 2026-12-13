import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createModelWorld } from "@mearman/motes-wasm";
import { corpusCases, isModelWorld, loadTypeScript } from "./support/printed-corpus.ts";

const directory = mkdtempSync(join(tmpdir(), "motes-generated-"));
afterAll(() => {
  rmSync(directory, { force: true, recursive: true });
});

const SEEDS = [0, 1, 2];
const TERRAIN_SIZE = 24;

/** A generated field of a document and the registered model whose generated field it reproduces. */
interface Reproduction {
  /** The corpus case holding the document. */
  readonly document: string;
  /** The field. */
  readonly field: string;
  /** The kind of the patches. */
  readonly kind: string;
  /** The registered model. */
  readonly registered: string;
  /** The values both worlds are built with. */
  readonly values: Readonly<Record<string, number>>;
}

const REPRODUCTIONS: readonly Reproduction[] = [
  {
    document: "generated-terrain",
    field: "height",
    kind: "cell",
    registered: "terrain-dig",
    values: { size: TERRAIN_SIZE },
  },
  {
    document: "generated-capacity",
    field: "capacity",
    kind: "patch",
    registered: "sugarscape",
    values: {},
  },
];

describe("a generated field written in a document", () => {
  describe.each(REPRODUCTIONS)("$document", (reproduction) => {
    it.each(SEEDS)(
      `holds, for seed %i, the values of ${reproduction.registered}'s generated ${reproduction.field}, bit for bit`,
      async (seed) => {
        const entry = corpusCases().find((found) => found.id === reproduction.document);
        if (entry === undefined) {
          throw new Error(`the corpus has no case ${reproduction.document}`);
        }
        const { build } = await loadTypeScript(entry, directory);
        const world = build(seed, reproduction.values);
        if (!isModelWorld(world)) {
          throw new TypeError("the program's build did not give a world");
        }
        using mine = world;
        using registered = createModelWorld(reproduction.registered, reproduction.values, seed);
        const written = mine.layerData(reproduction.kind, reproduction.field).values;
        const expected = registered.layerData(reproduction.kind, reproduction.field).values;
        expect(written.length).toBeGreaterThan(0);
        expect(Array.from(written, (value) => Object.is(value, -0))).toEqual(
          Array.from(expected, (value) => Object.is(value, -0)),
        );
        expect(Array.from(written)).toEqual(Array.from(expected));
      },
    );
  });
});
