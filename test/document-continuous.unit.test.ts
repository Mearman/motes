import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkDocument,
  isContinuous,
  parsePython,
  parseTypeScript,
  printPython,
  printTypeScript,
} from "../src/document/index.ts";
import type { Diagnostic, MotesDocument } from "../src/document/index.ts";
import { FIXTURES, withValue } from "./support/documents.ts";
import type { Step } from "./support/documents.ts";

/** One edit to the corpus program on a continuous space. */
interface Edit {
  readonly path: readonly Step[];
  readonly value: unknown;
}

const DRIFT: unknown = JSON.parse(
  readFileSync(join(FIXTURES, "corpus", "continuous.json"), "utf8"),
);
const DIMENSIONS = { k: "param", name: "dimensions" };
const RADIUS = { k: "param", name: "radius" };
const ME = { k: "me" };
const NEGATIVE = -1;
const FRACTIONAL = 2.5;
const THREE_AXES = 3;
/** The statements of the share rule, so one put at this index runs after the rule's own. */
const RULE_STATEMENTS = 6;
const RULE_END = ["rules", 0, "body", RULE_STATEMENTS] as const;
/** The most dimensions the corpus program's parameter allows. */
const MOST_AXES = 4;
/** The side of each axis of the lattice that replaces the continuous space. */
const LATTICE_SIDE = 6;
/** The rule's own `let touching = me.near(particle, radius)`. */
const TOUCHING = ["rules", 0, "body", 0, "value"] as const;
/** The setup's spawn, inside the repeat over the particles. */
const SPAWN = ["setup", "body", 0, "body", 2] as const;

/** A point with a number of coordinates, each its own axis's index. */
function pointOf(coordinates: number): readonly number[] {
  return Array.from({ length: coordinates }, (_, axis) => axis);
}

function edited(edits: readonly Edit[]): unknown {
  return edits.reduce((document, edit) => withValue(document, edit.path, edit.value), DRIFT);
}

function findings(edits: readonly Edit[]): readonly Diagnostic[] {
  const result = checkDocument(edited(edits));

  return result.ok ? [] : result.diagnostics;
}

function valid(edits: readonly Edit[]): MotesDocument {
  const result = checkDocument(edited(edits));
  if (!result.ok) {
    throw new Error(JSON.stringify(result.diagnostics));
  }

  return result.document;
}

const space = (members: Readonly<Record<string, unknown>>): Edit => ({
  path: ["space"],
  value: {
    bin: RADIUS,
    dimensions: DIMENSIONS,
    edge: "torus",
    extent: 6,
    shape: "continuous",
    ...members,
  },
});

describe("a continuous space", () => {
  it("is a valid space whose dimensions are an integer parameter and whose bin is a real one", () => {
    expect(findings([])).toEqual([]);
    expect(isContinuous(valid([]).space)).toBe(true);
  });

  it.each([
    ["no dimensions", 0],
    ["negative dimensions", NEGATIVE],
    ["fractional dimensions", FRACTIONAL],
  ])("refuses %s", (_name, dimensions) => {
    expect(findings([space({ dimensions })])).toContainEqual(
      expect.objectContaining({ path: ["space", "dimensions"], rule: "space-size" }),
    );
  });

  it.each([
    ["extent", 0],
    ["extent", NEGATIVE],
    ["bin", 0],
    ["bin", NEGATIVE],
  ])("refuses an %s of %d, which is not positive", (member, value) => {
    expect(findings([space({ [member]: value })])).toContainEqual(
      expect.objectContaining({ path: ["space", member], rule: "space-size" }),
    );
  });

  it("takes a fractional extent and bin, which are lengths rather than counts", () => {
    expect(findings([space({ bin: 0.75, extent: 6.5 })])).toEqual([]);
  });

  it("refuses a length parameter that can be zero or less", () => {
    expect(
      findings([
        {
          path: ["params", 2],
          value: { def: 1.5, id: "radius", max: 3, min: 0, t: "real" },
        },
      ]),
    ).toContainEqual(expect.objectContaining({ path: ["space", "bin"], rule: "space-size" }));
  });

  it("refuses a size that reads a parameter that is not declared", () => {
    expect(findings([space({ dimensions: { k: "param", name: "ghost" } })])).toContainEqual(
      expect.objectContaining({ path: ["space", "dimensions"], rule: "unknown-parameter" }),
    );
  });

  it("places a mote by as many coordinates as the dimensions can be", () => {
    const at = (coords: readonly number[]): Edit => ({
      path: [...SPAWN, "at"],
      value: { coords, k: "pos" },
    });
    const arity = (edits: readonly Edit[]): readonly string[] =>
      findings(edits)
        .map((found) => found.rule)
        .filter((rule) => rule === "position-arity");
    expect(arity([at(pointOf(1))])).toEqual([]);
    expect(arity([at(pointOf(MOST_AXES))])).toEqual([]);
    expect(arity([at(pointOf(MOST_AXES + 1))])).toEqual(["position-arity"]);
    expect(arity([space({ dimensions: THREE_AXES }), at(pointOf(THREE_AXES))])).toEqual([]);
    expect(arity([space({ dimensions: THREE_AXES }), at(pointOf(THREE_AXES - 1))])).toEqual([
      "position-arity",
    ]);
  });

  it("takes a list of numbers wherever a position goes, its length checked when the world is built", () => {
    // The setup spawns at a list and the rule moves to one; a lattice takes a list the same way.
    expect(findings([])).toEqual([]);
    expect(findings([{ path: [...SPAWN, "at"], value: { items: [1, 2], k: "numbers" } }])).toEqual(
      [],
    );
  });
});

describe("the position of another free mote", () => {
  it("is read in a rule, as the model API reads it where the pass began", () => {
    expect(
      findings([
        {
          path: RULE_END,
          value: {
            body: [
              {
                k: "let",
                name: "where",
                value: { k: "cellIndex", mote: { k: "local", name: "other" } },
              },
            ],
            k: "each",
            list: { k: "local", name: "touching" },
            var: "other",
          },
        },
      ]),
    ).toEqual([]);
  });
});

describe("the free motes near a mote", () => {
  it("are a list of the kind named, from any mote", () => {
    expect(findings([])).toEqual([]);
  });

  it("refuses a patches kind, which has no free motes to find", () => {
    expect(
      findings([
        { path: ["kinds", 1], value: { fields: [], id: "ground", patch: true } },
        { path: [...TOUCHING, "kind"], value: "ground" },
      ]),
    ).toContainEqual(
      expect.objectContaining({ path: [...TOUCHING, "kind"], rule: "wrong-kind-class" }),
    );
  });

  it("refuses a negative radius", () => {
    expect(findings([{ path: [...TOUCHING, "radius"], value: NEGATIVE }])).toContainEqual(
      expect.objectContaining({ path: [...TOUCHING, "radius"], rule: "repeat-count" }),
    );
  });

  it("refuses a space that is not continuous", () => {
    expect(
      findings([
        {
          path: ["space"],
          value: { edge: "torus", nbr: "moore", sizes: [LATTICE_SIDE, LATTICE_SIDE] },
        },
        { path: [...SPAWN, "at"], value: { coords: [1, 2], k: "pos" } },
      ]),
    ).toContainEqual(expect.objectContaining({ path: TOUCHING, rule: "space-block" }));
  });

  it("are found from the visited mote", () => {
    expect(valid([]).rules[0]?.body[0]).toEqual({
      k: "let",
      name: "touching",
      value: { k: "near", kind: "particle", of: ME, radius: RADIUS },
    });
  });
});

describe("the printed continuous space", () => {
  const document = valid([]);

  it("is the model API's continuous call in both languages, wrapped when nothing says otherwise", () => {
    expect(printTypeScript(document).text).toContain("drift.continuous(dimensions, 6, radius);");
    expect(printPython(document).text).toContain("drift.continuous(dimensions, 6, radius)\n");
    expect(printTypeScript(document).text).toContain(
      "let touching = me.near(particle, radius.value);",
    );
    expect(printPython(document).text).toContain("touching = me.near(particle, radius.value)");
  });

  it("says when the axes are open, and a choice parameter that chooses", () => {
    const open = valid([space({ edge: "bounded" })]);
    expect(printTypeScript(open).text).toContain("drift.continuous(dimensions, 6, radius, false);");
    expect(printPython(open).text).toContain(
      "drift.continuous(dimensions, 6, radius, wrapped=False)",
    );
    const chosen = valid([
      {
        path: ["params", THREE_AXES],
        value: { choices: ["periodic", "open"], def: "periodic", id: "boundary", t: "choice" },
      },
      space({ edge: { is: "periodic", k: "choice", param: "boundary" } }),
    ]);
    expect(printTypeScript(chosen).text).toContain(
      'drift.continuous(dimensions, 6, radius, () => boundary.value === "periodic");',
    );
    expect(printPython(chosen).text).toContain(
      'drift.continuous(dimensions, 6, radius, wrapped=lambda: boundary.value == "periodic")',
    );
  });

  it.each([
    ["wrapped", []],
    ["open", [space({ edge: "bounded" })]],
    ["computed", [space({ extent: { a: RADIUS, b: 4, k: "arith", op: "*" } })]],
  ] as const)("is read back as the same document from either language when %s", (_name, edits) => {
    const printed = valid(edits);
    const fromTypeScript = parseTypeScript(printTypeScript(printed).text);
    const fromPython = parsePython(printPython(printed).text);
    expect(fromTypeScript.ok ? fromTypeScript.document : fromTypeScript.diagnostics).toEqual(
      printed,
    );
    expect(fromPython.ok ? fromPython.document : fromPython.diagnostics).toEqual(printed);
  });
});
