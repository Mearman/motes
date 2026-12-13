import { describe, expect, it } from "vitest";
import { VALIDATION_RULES, checkDocument } from "../src/document/index.ts";
import type { Diagnostic, RuleId } from "../src/document/index.ts";
import { fixture, withValue } from "./support/documents.ts";
import type { Step } from "./support/documents.ts";

/** One edit to the Game of Life fixture. */
interface Edit {
  readonly path: readonly Step[];
  readonly value: unknown;
}

/** A way to break one rule: edits that make the Game of Life document violate it, and where the finding must point. */
interface Rejection {
  readonly edits: readonly Edit[];
  readonly path: readonly Step[];
}

/** A number where a condition is needed. */
const NOT_A_CONDITION = 3;
/** Where the scope case appends its second step: after the rule's own two and the case's first. */
const AFTER_USE = 3;
const ME = { k: "me" };
const RULE_BODY = ["rules", 0, "body"] as const;
/** The index of the block after the one a rejection case adds at index 2. */
const FOLLOWING = 3;
/** A second kind, free, for the cases that need an agent. */
const AGENT_KIND = { fields: [{ id: "energy", init: 0, t: "f64" }], id: "ant", patch: false };
const KINDS_END = ["kinds", 1] as const;

/** One rejection per rule of the validator, keyed by the rule so a rule without one fails the coverage test below. */
const REJECTIONS: Readonly<Record<RuleId, Rejection>> = {
  "change-form": {
    edits: [
      {
        path: [...RULE_BODY, 2],
        value: {
          field: "alive",
          k: "set",
          mote: ME,
          value: { a: { field: "alive", k: "of", mote: ME }, b: 1, k: "arith", op: "+" },
        },
      },
    ],
    path: [...RULE_BODY, 2],
  },
  "colour-class": {
    edits: [
      { path: KINDS_END, value: AGENT_KIND },
      {
        path: ["agentLayers", 0],
        value: { colour: { by: "class", class: 99 }, kind: "ant", label: "Ants" },
      },
    ],
    path: ["agentLayers", 0, "colour", "class"],
  },
  "comment-form": {
    edits: [
      { path: [...RULE_BODY, 2], value: { k: "comment", text: "note" } },
      { path: [...RULE_BODY, FOLLOWING], value: { field: "alive", k: "set", mote: ME, value: 1 } },
    ],
    path: [...RULE_BODY, 2],
  },
  "conserved-write": {
    edits: [
      { path: ["kinds", 0, "fields", 1], value: { exp: -20, id: "heat", init: 0, t: "conserved" } },
      { path: [...RULE_BODY, 2], value: { field: "heat", k: "set", mote: ME, value: 1 } },
    ],
    path: [...RULE_BODY, 2, "field"],
  },
  "duplicate-name": {
    edits: [{ path: ["params", 1, "id"], value: "size" }],
    path: ["params", 1, "id"],
  },
  "field-init": {
    edits: [{ path: ["kinds", 0, "fields", 0, "init"], value: 300 }],
    path: ["kinds", 0, "fields", 0, "init"],
  },
  "immutable-local": {
    edits: [{ path: ["setup", "body", 0, "body", 1], value: { k: "assign", name: "c", value: 1 } }],
    path: ["setup", "body", 0, "body", 1, "name"],
  },
  "kind-mismatch": {
    edits: [
      { path: KINDS_END, value: AGENT_KIND },
      { path: [...RULE_BODY, 0, "value", "kind"], value: "ant" },
    ],
    path: [...RULE_BODY, 0, "value", "kind"],
  },
  "layer-range": {
    edits: [{ path: ["layers", 0, "range"], value: [1, 1] }],
    path: ["layers", 0, "range"],
  },
  "math-arity": {
    edits: [{ path: ["metrics", 0, "e"], value: { fn: "min", k: "math", x: 1 } }],
    path: ["metrics", 0, "e"],
  },
  "metric-reporter": {
    edits: [{ path: ["metrics", 0, "e"], value: { k: "random" } }],
    path: ["metrics", 0, "e"],
  },
  "no-patches": {
    edits: [
      { path: ["kinds", 0, "patch"], value: false },
      {
        path: [...RULE_BODY, 2],
        value: { k: "let", name: "under", value: { k: "cell", mote: ME } },
      },
    ],
    path: [...RULE_BODY, 2, "value"],
  },
  "no-visited-mote": {
    edits: [{ path: ["setup", "body", 0, "body", 0, "mote"], value: ME }],
    path: ["setup", "body", 0, "body", 0, "mote"],
  },
  "parameter-range": {
    edits: [{ path: ["params", 0, "def"], value: 1000 }],
    path: ["params", 0, "def"],
  },
  "patch-kind-count": {
    edits: [{ path: KINDS_END, value: { fields: [], id: "second", patch: true } }],
    path: [...KINDS_END, "patch"],
  },
  "position-arity": {
    edits: [
      {
        path: [...RULE_BODY, 2],
        value: { k: "let", name: "where", value: { coords: [1], k: "pos" } },
      },
    ],
    path: [...RULE_BODY, 2, "value", "coords"],
  },
  "redeclared-local": {
    edits: [{ path: [...RULE_BODY, 2], value: { k: "let", name: "neighbours", value: 1 } }],
    path: [...RULE_BODY, 2, "name"],
  },
  "repeat-count": {
    edits: [{ path: [...RULE_BODY, 2], value: { body: [], count: 1.5, k: "repeat", var: "i" } }],
    path: [...RULE_BODY, 2, "count"],
  },
  "reserved-identifier": {
    edits: [{ path: ["params", 0, "id"], value: "floor" }],
    path: ["params", 0, "id"],
  },
  schema: { edits: [{ path: ["rules", 0, "mode"], value: "both" }], path: ["rules", 0, "mode"] },
  "sequential-only": {
    edits: [
      {
        path: [...RULE_BODY, 2],
        value: {
          body: [{ field: "alive", k: "set", mote: { k: "local", name: "other" }, value: 1 }],
          k: "each",
          list: { k: "neighbours", of: ME },
          var: "other",
        },
      },
    ],
    path: [...RULE_BODY, 2, "body", 0, "mote"],
  },
  "space-neighbourhood": {
    edits: [{ path: ["space", "nbr"], value: { k: "param", name: "density" } }],
    path: ["space", "nbr"],
  },
  "space-size": {
    edits: [{ path: ["space", "sizes", 0], value: { k: "param", name: "density" } }],
    path: ["space", "sizes", 0],
  },
  "transfer-field": {
    edits: [
      {
        path: [...RULE_BODY, 2],
        value: { amount: 1, field: "alive", from: ME, k: "transfer", kind: "cell", to: ME },
      },
    ],
    path: [...RULE_BODY, 2, "field"],
  },
  "type-mismatch": {
    edits: [{ path: [...RULE_BODY, 1, "value", "when"], value: NOT_A_CONDITION }],
    path: [...RULE_BODY, 1, "value", "when"],
  },
  "unknown-field": {
    edits: [{ path: [...RULE_BODY, 1, "field"], value: "missing" }],
    path: [...RULE_BODY, 1, "field"],
  },
  "unknown-kind": {
    edits: [{ path: ["rules", 0, "on"], value: "nothing" }],
    path: ["rules", 0, "on"],
  },
  "unknown-local": {
    edits: [{ path: [...RULE_BODY, 1, "value"], value: { k: "local", name: "ghost" } }],
    path: [...RULE_BODY, 1, "value"],
  },
  "unknown-parameter": {
    edits: [{ path: ["metrics", 0, "e"], value: { k: "param", name: "ghost" } }],
    path: ["metrics", 0, "e"],
  },
  version: { edits: [{ path: ["v"], value: 99 }], path: ["v"] },
  "wrong-kind-class": {
    edits: [{ path: [...RULE_BODY, 2], value: { k: "die", mote: ME } }],
    path: [...RULE_BODY, 2, "mote"],
  },
};

/** The findings of the Game of Life document after some edits. */
function findings(edits: readonly Edit[]): readonly Diagnostic[] {
  const edited = edits.reduce(
    (document, edit) => withValue(document, edit.path, edit.value),
    fixture("life", 1),
  );
  const result = checkDocument(edited);

  return result.ok ? [] : result.diagnostics;
}

describe("the validator's rules", () => {
  it("has a rejection test for every rule", () => {
    expect(Object.keys(REJECTIONS).toSorted()).toEqual(Object.keys(VALIDATION_RULES).toSorted());
  });

  for (const [rule, rejection] of Object.entries(REJECTIONS)) {
    it(`rejects a document that breaks ${rule}`, () => {
      expect(findings(rejection.edits)).toContainEqual(
        expect.objectContaining({ path: rejection.path, rule }),
      );
    });
  }

  it("gives every finding a reason", () => {
    for (const rejection of Object.values(REJECTIONS)) {
      for (const finding of findings(rejection.edits)) {
        expect(finding.message.length).toBeGreaterThan(0);
      }
    }
  });
});

describe("what the rules allow", () => {
  const writeToOther = {
    body: [{ field: "alive", k: "set", mote: { k: "local", name: "other" }, value: 1 }],
    k: "each",
    list: { k: "neighbours", of: ME },
    var: "other",
  };

  it("lets a sequential rule write to another mote, which a synchronous one may not", () => {
    const sync = findings([{ path: [...RULE_BODY, 2], value: writeToOther }]);
    expect(sync.map((finding) => finding.rule)).toEqual(["sequential-only"]);
    const sequential = findings([
      { path: [...RULE_BODY, 2], value: writeToOther },
      { path: ["rules", 0, "mode"], value: "seq" },
    ]);
    expect(sequential).toEqual([]);
  });

  it("lets a synchronous rule write to the visited mote", () => {
    expect(findings([])).toEqual([]);
  });

  it("lets an agent die and spawn in a sequential rule", () => {
    const agent = { fields: [{ id: "energy", init: 0, t: "f64" }], id: "ant", patch: false };
    expect(
      findings([
        { path: KINDS_END, value: agent },
        {
          path: ["rules", 1],
          value: {
            body: [
              {
                k: "spawn",
                at: { k: "at", mote: ME },
                fields: [{ field: "energy", value: 1 }],
                kind: "ant",
              },
              { k: "die", mote: ME },
            ],
            mode: "seq",
            name: "ants",
            on: "ant",
          },
        },
      ]),
    ).toEqual([]);
  });

  it("scopes a local to its block", () => {
    const outside = findings([
      {
        path: [...RULE_BODY, 2],
        value: {
          k: "if",
          clauses: [{ body: [{ k: "let", name: "inner", value: 1 }], when: { k: "true" } }],
          otherwise: [],
        },
      },
      {
        path: [...RULE_BODY, AFTER_USE],
        value: { k: "let", name: "after", value: { k: "local", name: "inner" } },
      },
    ]);
    expect(outside).toContainEqual(
      expect.objectContaining({ path: [...RULE_BODY, AFTER_USE, "value"], rule: "unknown-local" }),
    );
  });

  it("reports one mistake once", () => {
    const [only, ...rest] = findings([
      { path: [...RULE_BODY, 1, "value", "when"], value: NOT_A_CONDITION },
    ]);
    expect(only).toBeDefined();
    expect(rest).toEqual([]);
  });
});
