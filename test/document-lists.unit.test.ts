import { describe, expect, it } from "vitest";
import { DOCUMENT_VERSION, checkDocument } from "../src/document/index.ts";
import type { Diagnostic } from "../src/document/index.ts";
import { fixture, withValue } from "./support/documents.ts";
import type { Step } from "./support/documents.ts";

/** One edit to the Game of Life fixture. */
interface Edit {
  readonly path: readonly Step[];
  readonly value: unknown;
}

const RULE_BODY = ["rules", 0, "body"] as const;
const SIZES = ["space", "sizes"] as const;
const ME = { k: "me" };
const ALL_CELLS = { k: "all", kind: "cell" };
const VACANT = { k: "local", name: "vacant" };
const AFTER_THE_RULE_BODY = 2;
const AFTER_ONE_MORE = AFTER_THE_RULE_BODY + 1;
const NEGATIVE_SIZE = -2;
const FRACTIONAL_SIZE = 0.5;
const SECOND_SIZE = 1;
const RULE_CHOICE = { choices: ["voter", "majority"], def: "voter", id: "rule", t: "choice" };
const AGENT_KIND = { fields: [{ id: "energy", init: 0, t: "f64" }], id: "ant", patch: false };
const ADD_RULE: Edit = { path: ["params", 2], value: RULE_CHOICE };
const SEQUENTIAL: Edit = { path: ["rules", 0, "mode"], value: "seq" };
const ADD_ANT: Edit = { path: ["kinds", 1], value: AGENT_KIND };
const SIZE = { k: "param", name: "size" };

/** The findings of the Game of Life document after some edits. */
function findings(edits: readonly Edit[]): readonly Diagnostic[] {
  const edited = edits.reduce(
    (document, edit) => withValue(document, edit.path, edit.value),
    fixture("life", DOCUMENT_VERSION),
  );
  const result = checkDocument(edited);

  return result.ok ? [] : result.diagnostics;
}

/** A step appended to the rule's body. */
function step(value: unknown, at = AFTER_THE_RULE_BODY): Edit {
  return { path: [...RULE_BODY, at], value };
}

const NEW_VACANT = { k: "let", name: "vacant", value: { k: "motes", kind: "cell" } };

describe("a text choice read in an expression", () => {
  const test = (is: string, param = "rule"): Edit =>
    step({
      k: "let",
      name: "got",
      value: { k: "cond", otherwise: 0, then: 1, when: { is, k: "choice", param } },
    });

  it("is accepted when it names one of the parameter's choices", () => {
    expect(findings([ADD_RULE, test("majority")])).toEqual([]);
  });

  it("is refused when the text is not one of the choices", () => {
    expect(findings([ADD_RULE, test("minority")])).toContainEqual(
      expect.objectContaining({
        path: [...RULE_BODY, 2, "value", "when", "is"],
        rule: "choice-literal",
      }),
    );
  });

  it("is refused for a parameter that has no text choices", () => {
    expect(findings([test("size", "density")])).toContainEqual(
      expect.objectContaining({
        path: [...RULE_BODY, 2, "value", "when", "param"],
        rule: "choice-literal",
      }),
    );
  });

  it("is refused for a parameter that is not declared", () => {
    expect(findings([test("size", "ghost")])).toContainEqual(
      expect.objectContaining({ rule: "unknown-parameter" }),
    );
  });

  it("is still refused as a number, since the parameter has none", () => {
    expect(
      findings([ADD_RULE, { path: ["metrics", 0, "e"], value: { k: "param", name: "rule" } }]),
    ).toContainEqual(expect.objectContaining({ path: ["metrics", 0, "e"], rule: "type-mismatch" }));
  });

  it("may be the condition of a generated field, which computes from the parameters alone", () => {
    expect(
      findings([
        ADD_RULE,
        {
          path: ["kinds", 0, "fields", 0],
          value: {
            chunk: 4,
            e: {
              k: "cond",
              otherwise: 0,
              then: 1,
              when: { is: "voter", k: "choice", param: "rule" },
            },
            id: "alive",
            t: "generated",
          },
        },
      ]),
    ).toEqual([]);
  });
});

describe("a list of motes a rule builds", () => {
  const built = [
    NEW_VACANT,
    {
      body: [{ k: "append", name: "vacant", value: { k: "local", name: "c" } }],
      k: "each",
      list: ALL_CELLS,
      var: "c",
    },
  ];
  const withBuilt = (...more: readonly unknown[]): Edit[] => [
    SEQUENTIAL,
    ...[...built, ...more].map((entry, index) => step(entry, AFTER_THE_RULE_BODY + index)),
  ];

  it("is read by item, take, minus, length and pick, each giving what its input is", () => {
    expect(
      findings(
        withBuilt(
          { k: "let", name: "first", value: { index: 0, k: "item", list: VACANT } },
          { k: "let", name: "chosen", value: { k: "pick", list: VACANT } },
          {
            k: "let",
            name: "rest",
            value: { k: "minus", list: VACANT, removed: { count: 2, k: "take", list: VACANT } },
          },
          {
            field: "alive",
            k: "set",
            mote: { k: "local", name: "first" },
            value: { k: "length", list: { k: "local", name: "rest" } },
          },
          { field: "alive", k: "set", mote: { k: "local", name: "chosen" }, value: 1 },
        ),
      ),
    ).toEqual([]);
  });

  it("holds motes of the kind it was made for", () => {
    expect(
      findings([
        ADD_ANT,
        step(NEW_VACANT),
        {
          ...step(
            { k: "append", name: "vacant", value: { k: "pick", list: { k: "all", kind: "ant" } } },
            AFTER_ONE_MORE,
          ),
        },
      ]),
    ).toContainEqual(
      expect.objectContaining({
        path: [...RULE_BODY, AFTER_ONE_MORE, "value"],
        rule: "kind-mismatch",
      }),
    );
  });

  it("takes no number, and a list of numbers takes no mote", () => {
    expect(
      findings([step(NEW_VACANT), step({ k: "append", name: "vacant", value: 1 }, AFTER_ONE_MORE)]),
    ).toContainEqual(
      expect.objectContaining({
        path: [...RULE_BODY, AFTER_ONE_MORE, "value"],
        rule: "type-mismatch",
      }),
    );
    expect(
      findings([
        step({ k: "let", name: "numbers", value: { items: [], k: "numbers" } }),
        step({ k: "append", name: "numbers", value: ME }, AFTER_ONE_MORE),
      ]),
    ).toContainEqual(
      expect.objectContaining({
        path: [...RULE_BODY, AFTER_ONE_MORE, "value"],
        rule: "type-mismatch",
      }),
    );
  });

  it("has an element replaced by a mote of its kind, and is asked whether it holds one", () => {
    const replaced = (value: unknown): readonly Diagnostic[] =>
      findings([ADD_ANT, ...withBuilt({ index: 0, k: "setItem", name: "vacant", value })]);
    const held = (value: unknown): readonly Diagnostic[] =>
      findings([
        ADD_ANT,
        ...withBuilt({
          clauses: [{ body: [], when: { k: "contains", list: VACANT, value } }],
          k: "if",
          otherwise: [],
        }),
      ]);
    const at = [...RULE_BODY, AFTER_THE_RULE_BODY + built.length];
    const ant = { k: "moteAt", kind: "ant", slot: 0 };
    expect(replaced(ME)).toEqual([]);
    expect(replaced(1)).toEqual([
      expect.objectContaining({ path: [...at, "value"], rule: "type-mismatch" }),
    ]);
    expect(replaced(ant)).toEqual([
      expect.objectContaining({ path: [...at, "value"], rule: "kind-mismatch" }),
    ]);
    const value = [...at, "clauses", 0, "when", "value"];
    expect(held(ME)).toEqual([]);
    expect(held(1)).toEqual([expect.objectContaining({ path: value, rule: "type-mismatch" })]);
    expect(held(ant)).toEqual([expect.objectContaining({ path: value, rule: "kind-mismatch" })]);
  });

  it("is left out of by a list of the same kind only", () => {
    expect(
      findings([
        step(NEW_VACANT),
        step(
          {
            k: "let",
            name: "mixed",
            value: { k: "minus", list: VACANT, removed: { items: [1], k: "numbers" } },
          },
          AFTER_ONE_MORE,
        ),
      ]),
    ).toContainEqual(
      expect.objectContaining({
        path: [...RULE_BODY, AFTER_ONE_MORE, "value", "removed"],
        rule: "type-mismatch",
      }),
    );
  });

  it("is not a condition, so a local never holds one", () => {
    expect(findings([step({ k: "let", name: "flag", value: { k: "true" } })])).toContainEqual(
      expect.objectContaining({ rule: "type-mismatch" }),
    );
  });
});

describe("the size of an axis computed from the parameters", () => {
  const sized = (second: unknown): readonly Diagnostic[] =>
    findings([{ path: [...SIZES, SECOND_SIZE], value: second }]);
  const plus = (a: unknown, b: unknown) => ({ a, b, k: "arith", op: "+" });

  it("may be arithmetic and maths over numbers and parameters", () => {
    expect(sized(plus(SIZE, 2))).toEqual([]);
    expect(sized({ fn: "max", k: "math", x: SIZE, y: plus(SIZE, 1) })).toEqual([]);
    expect(sized({ a: SIZE, b: 2, k: "rem" })).toEqual([]);
  });

  it("may not draw, read the world or use a local", () => {
    for (const outside of [{ k: "random" }, { k: "tick" }, { k: "count", kind: "cell" }]) {
      expect(sized(plus(SIZE, outside))).toContainEqual(
        expect.objectContaining({ path: [...SIZES, SECOND_SIZE, "b"], rule: "space-size" }),
      );
    }
  });

  it("may not read a parameter that has no number", () => {
    expect(
      findings([
        ADD_RULE,
        { path: [...SIZES, SECOND_SIZE], value: plus({ k: "param", name: "rule" }, 1) },
      ]),
    ).toContainEqual(expect.objectContaining({ rule: "type-mismatch" }));
  });

  it("is a whole number of at least 1 when it is a constant", () => {
    for (const bad of [0, NEGATIVE_SIZE, FRACTIONAL_SIZE]) {
      expect(sized(bad)).toContainEqual(
        expect.objectContaining({ path: [...SIZES, SECOND_SIZE], rule: "space-size" }),
      );
    }
  });
});
