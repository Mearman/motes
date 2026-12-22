import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { SpaceKind } from "@mearman/motes-wasm";
import { checkDocument } from "../src/document/index.ts";
import type { MotesDocument } from "../src/document/index.ts";
import { isRecord } from "./support/records.ts";
import { FIXTURES, TEMPLATES } from "./support/documents.ts";
import { isModelWorld, loadPrinted } from "./support/printed-corpus.ts";

/** A document and the tier whose space is of the kind it is listed under. */
interface Example {
  readonly path: string;
  readonly tier: number;
}

/** For every kind of space the engine defines, a document of the corpus or a template whose world has a space of that kind. Keyed by the `kind` of `SpaceKind`, so a kind added to the engine's union fails to compile here until a document can declare it. */
const EXAMPLES: Readonly<Record<SpaceKind["kind"], Example>> = {
  continuous: { path: join(FIXTURES, "corpus", "continuous.json"), tier: 0 },
  cubic: { path: join(FIXTURES, "corpus", "period.json"), tier: 0 },
  geodesic: { path: join(FIXTURES, "corpus", "sphere.json"), tier: 0 },
  hex: { path: join(FIXTURES, "corpus", "hex.json"), tier: 0 },
  network: { path: join(FIXTURES, "corpus", "small-world.json"), tier: 0 },
  orbitalSystem: { path: join(TEMPLATES, "heavens-river.json"), tier: 0 },
  topopolis: { path: join(TEMPLATES, "heavens-river.json"), tier: 1 },
};

const SEED = 1;
const GOLDEN = join(
  import.meta.dirname,
  "..",
  "crates",
  "motes",
  "tests",
  "golden",
  "v3_manifest.json",
);

const directory = mkdtempSync(join(tmpdir(), "motes-space-kinds-"));
afterAll(() => {
  rmSync(directory, { force: true, recursive: true });
});

/**
 * A document read and checked.
 * @param path - Its file.
 * @returns The document.
 * @throws Error when it is not valid.
 */
function documentAt(path: string): MotesDocument {
  const checked = checkDocument(JSON.parse(readFileSync(path, "utf8")));
  if (!checked.ok) {
    throw new Error(`${path} is not valid: ${JSON.stringify(checked.diagnostics)}`);
  }

  return checked.document;
}

/**
 * The kind of every space of the engine's golden spaces.
 * @returns The kinds, each once.
 * @throws TypeError when the manifest has no spaces or a space has no kind.
 */
function engineKinds(): ReadonlySet<string> {
  const parsed: unknown = JSON.parse(readFileSync(GOLDEN, "utf8"));
  if (!isRecord(parsed) || !isRecord(parsed.spaces)) {
    throw new TypeError("the golden manifest has no spaces");
  }

  return new Set(
    Object.values(parsed.spaces).map((entry) => {
      if (!isRecord(entry) || !isRecord(entry.kind) || typeof entry.kind.kind !== "string") {
        throw new TypeError("a golden space has no kind");
      }

      return entry.kind.kind;
    }),
  );
}

describe("the kinds of space a document declares", () => {
  it("are every kind of space the engine's golden spaces hold", () => {
    const byName = (a: string, b: string): number => a.localeCompare(b);
    expect([...engineKinds()].toSorted(byName)).toStrictEqual(
      Object.keys(EXAMPLES).toSorted(byName),
    );
  });

  for (const [kind, example] of Object.entries(EXAMPLES)) {
    it(`include a space of kind ${kind}, printed and built on the engine`, async () => {
      const program = await loadPrinted(documentAt(example.path), `space-${kind}`, directory);
      const world = program.build(SEED);
      if (!isModelWorld(world)) {
        throw new TypeError(`the printed program of ${example.path} built no world`);
      }
      using built = world;
      expect(built.tierSpace(example.tier).spaceKind.kind).toBe(kind);
    });
  }
});
