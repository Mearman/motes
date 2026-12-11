import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { paletteFor, pythonLanguage } from "../src/blocks/index.ts";
import type { ApiTypes, PaletteEntry } from "../src/blocks/index.ts";
import { loadLanguages } from "./support/languages.ts";

beforeAll(loadLanguages);

const ROOT = join(import.meta.dirname, "..");
/** The stubs the Python package ships, the declarations Python models are checked against. */
const API: ApiTypes = {
  libraries: {},
  modules: {
    "/motes/_motes.pyi": readFileSync(
      join(ROOT, "crates", "motes-py", "python", "motes", "_motes.pyi"),
      "utf8",
    ),
  },
};

function named(entries: readonly PaletteEntry[], name: string): PaletteEntry | undefined {
  return entries.find((entry) => entry.name === name);
}

describe("the typed palette of Python", () => {
  it("offers the API's classes and functions as calls, qualified by the module's name", async () => {
    const { entries } = await paletteFor(pythonLanguage, "import motes\n", API);
    expect(named(entries, "CubicLattice")).toMatchObject({
      blockKind: "call",
      kind: "class",
      snippet: "motes.CubicLattice()",
    });
    expect(named(entries, "exact_power_of_two")).toMatchObject({
      kind: "function",
      snippet: "motes.exact_power_of_two()",
    });
    expect(named(entries, "DEFAULT_QUANTUM")).toMatchObject({
      blockKind: "attribute",
      kind: "constant",
      snippet: "motes.DEFAULT_QUANTUM",
    });
    expect(entries.some((entry) => entry.name.startsWith("_"))).toBe(false);
  });

  it("follows an import alias", async () => {
    const { entries } = await paletteFor(pythonLanguage, "import motes as m\nm.", API);
    expect(named(entries, "World")).toMatchObject({ snippet: "m.World()" });
  });

  it("offers the members of the class a parameter is annotated with, methods as calls", async () => {
    const program =
      "import motes\n\ndef run(mote: motes.Mote, context: motes.Context) -> None:\n    mote.";
    const { entries } = await paletteFor(pythonLanguage, program, API);
    expect(named(entries, "get")).toMatchObject({
      blockKind: "call",
      kind: "method",
      snippet: "mote.get()",
    });
    expect(named(entries, "slot")).toMatchObject({
      blockKind: "attribute",
      kind: "property",
      snippet: "mote.slot",
    });
    expect(named(entries, "transfer")).toBeUndefined();
  });

  it("offers the members of the class a name was built from", async () => {
    const program = "import motes\nworld = motes.World(spec)\nworld.";
    const { entries } = await paletteFor(pythonLanguage, program, API);
    expect(named(entries, "serialise")).toMatchObject({
      kind: "method",
      snippet: "world.serialise()",
    });
  });

  it("ranks the program's own names before the API's", async () => {
    const { entries } = await paletteFor(
      pythonLanguage,
      "import motes\n\ndef build():\n    pass\n",
      API,
    );
    expect(entries[0]).toMatchObject({ kind: "function", name: "build", snippet: "build()" });
  });

  it("flags an attribute the API does not have, and a syntax error, at their spans", async () => {
    const program = "import motes\nspace = motes.CubicLatice()\nx = (\n";
    const { diagnostics } = await paletteFor(pythonLanguage, program, API);
    const missing = diagnostics.find((diagnostic) => !diagnostic.syntactic);
    expect(missing).toMatchObject({
      length: "CubicLatice".length,
      start: program.indexOf("CubicLatice"),
    });
    expect(missing?.message).toContain("CubicLatice");
    expect(diagnostics.some((diagnostic) => diagnostic.syntactic)).toBe(true);
  });

  it("flags nothing in the shipped Python models", async () => {
    const program = readFileSync(join(ROOT, "src", "models", "python", "flocking.py"), "utf8");
    const { diagnostics } = await paletteFor(pythonLanguage, program, API);
    expect(diagnostics).toEqual([]);
  });
});
