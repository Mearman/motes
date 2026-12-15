import { describe, expect, it } from "vitest";
import {
  DOCUMENT_VERSION,
  MAX_LOOP_COUNT,
  MAX_LOOP_DEPTH,
  MAX_LOOP_PRODUCT,
  VALIDATION_RULES,
  checkDocument,
} from "../src/document/index.ts";
import type { Diagnostic, RuleId } from "../src/document/index.ts";
import { fixture, withValue } from "./support/documents.ts";
import type { Step } from "./support/documents.ts";
import { TIER_REJECTIONS } from "./support/tier-rejections.ts";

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
/** A reporter that gives its argument, and the first routine of a document. */
const ECHO = {
  body: [],
  e: { k: "local", name: "x" },
  gives: "number",
  id: "echo",
  params: [{ name: "x", t: "number" }],
  t: "reporter",
};
const FIRST_ROUTINE = ["routines", 0] as const;
/** A text choice parameter, which Game of Life lacks, and a test of one of its choices. */
const RULE_CHOICE = {
  choices: ["voter", "majority"],
  def: "voter",
  id: "rule",
  t: "choice",
};
const ADD_RULE_PARAMETER: Edit = { path: ["params", 2], value: RULE_CHOICE };
const CHOICE_TEST = (is: string, param = "rule"): Edit => ({
  path: [...RULE_BODY, 2],
  value: {
    k: "let",
    name: "got",
    value: { k: "cond", otherwise: 0, then: 1, when: { is, k: "choice", param } },
  },
});
const LET_CALL = (name: string, args: readonly unknown[]): Edit => ({
  path: [...RULE_BODY, 2],
  value: { k: "let", name: "got", value: { args, k: "call", name } },
});

/**
 * Loops nested to a depth, each holding the next, with the innermost holding nothing.
 * @param depth - How many loops.
 * @param make - Makes one loop from its variable and the statements it holds.
 * @returns The outermost loop.
 */
function nestedLoops(
  depth: number,
  make: (variable: string, body: readonly unknown[]) => unknown,
): unknown {
  return Array.from({ length: depth }, (_, level) => depth - 1 - level).reduce<unknown>(
    (inner, level) => make(`pass${String(level)}`, inner === undefined ? [] : [inner]),
    undefined,
  );
}

/** A counted loop of a constant count. */
const repeating =
  (count: number) =>
  (variable: string, body: readonly unknown[]): unknown => ({
    body,
    count,
    k: "repeat",
    var: variable,
  });

/** A loop that repeats until a condition that never holds, with a guard. */
const guarded =
  (limit: number) =>
  (variable: string, body: readonly unknown[]): unknown => ({
    body,
    k: "repeatUntil",
    limit,
    until: { k: "false" },
    var: variable,
  });

/** One rejection per rule of the validator, keyed by the rule so a rule without one fails the coverage test below. */
const REJECTIONS: Readonly<Record<RuleId, Rejection>> = {
  ...TIER_REJECTIONS,
  "axis-range": {
    edits: [
      {
        path: ["metrics", 0, "e"],
        value: { at: { coords: [1, 2], k: "pos" }, axis: 2, k: "coordinate" },
      },
    ],
    path: ["metrics", 0, "e", "axis"],
  },
  "free-position": {
    edits: [
      { path: KINDS_END, value: AGENT_KIND },
      {
        path: [...RULE_BODY, 2],
        value: {
          k: "let",
          name: "where",
          value: { k: "cellIndex", mote: { at: ME, k: "firstOccupant", kind: "ant" } },
        },
      },
    ],
    path: [...RULE_BODY, 2, "value", "mote"],
  },
  "generated-field": {
    edits: [
      {
        path: KINDS_END,
        value: {
          fields: [{ chunk: 4, e: 0, id: "depth", t: "generated" }],
          id: "ant",
          patch: false,
        },
      },
    ],
    path: [...KINDS_END, "fields", 0],
  },
  "generator-purity": {
    edits: [
      {
        path: ["kinds", 0, "fields", 0],
        value: { chunk: 4, e: { k: "random" }, id: "alive", t: "generated" },
      },
    ],
    path: ["kinds", 0, "fields", 0, "e"],
  },
  "noise-octaves": {
    edits: [
      {
        path: ["metrics", 0, "e"],
        value: { k: "fractalNoise", octaves: 0, point: { items: [1], k: "numbers" }, seed: 1 },
      },
    ],
    path: ["metrics", 0, "e", "octaves"],
  },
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
  "call-arity": {
    edits: [{ path: FIRST_ROUTINE, value: ECHO }, LET_CALL("echo", [])],
    path: [...RULE_BODY, 2, "value", "args"],
  },
  "choice-literal": {
    edits: [ADD_RULE_PARAMETER, CHOICE_TEST("minority")],
    path: [...RULE_BODY, 2, "value", "when", "is"],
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
    edits: [{ path: ["params", 1, "id"], value: "density" }],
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
  "loop-control": {
    edits: [{ path: [...RULE_BODY, 2], value: { k: "break" } }],
    path: [...RULE_BODY, 2],
  },
  "stop-position": {
    edits: [{ path: ["metrics", 0, "body", 0], value: { k: "stop" } }],
    path: ["metrics", 0, "body", 0],
  },
  "math-arity": {
    edits: [{ path: ["metrics", 0, "e"], value: { fn: "min", k: "math", x: 1 } }],
    path: ["metrics", 0, "e"],
  },
  "metric-reporter": {
    edits: [{ path: ["metrics", 0, "e"], value: { k: "random" } }],
    path: ["metrics", 0, "e"],
  },
  "network-space": {
    edits: [
      {
        path: ["space"],
        value: { nodes: 6, reach: 3, rewiring: 0.1, salt: 1, shape: "smallWorld" },
      },
    ],
    path: ["space", "nodes"],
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
  "reporter-effect": {
    edits: [
      {
        path: FIRST_ROUTINE,
        value: {
          body: [{ field: "alive", k: "set", mote: { k: "local", name: "t" }, value: 1 }],
          e: 1,
          gives: "number",
          id: "writer",
          params: [{ kind: "cell", name: "t", t: "mote" }],
          t: "reporter",
        },
      },
    ],
    path: FIRST_ROUTINE,
  },
  "loop-nesting": {
    edits: [
      {
        path: [...RULE_BODY, 2],
        value: nestedLoops(MAX_LOOP_DEPTH + 1, repeating(1)),
      },
    ],
    path: [...RULE_BODY, 2, ...Array.from({ length: MAX_LOOP_DEPTH }, () => ["body", 0]).flat()],
  },
  "repeat-count": {
    edits: [{ path: [...RULE_BODY, 2], value: { body: [], count: 1.5, k: "repeat", var: "i" } }],
    path: [...RULE_BODY, 2, "count"],
  },
  "reserved-identifier": {
    edits: [{ path: ["kinds", 0, "id"], value: "floor" }],
    path: ["kinds", 0, "id"],
  },
  schema: { edits: [{ path: ["rules", 0, "mode"], value: "both" }], path: ["rules", 0, "mode"] },
  "routine-recursion": {
    edits: [
      {
        path: FIRST_ROUTINE,
        value: {
          body: [{ args: [], k: "invoke", name: "again" }],
          id: "again",
          params: [],
          t: "procedure",
        },
      },
    ],
    path: [...FIRST_ROUTINE, "id"],
  },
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
  "unknown-routine": {
    edits: [LET_CALL("ghost", [])],
    path: [...RULE_BODY, 2, "value", "name"],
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
    fixture("life", DOCUMENT_VERSION),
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

describe("what bounds a loop", () => {
  const loopPath = [...RULE_BODY, 2];
  const accepted = (value: unknown): boolean => findings([{ path: loopPath, value }]).length === 0;

  it("lets a constant count and a guard be the most a loop may have, and refuses one more", () => {
    expect(accepted(repeating(MAX_LOOP_COUNT)("i", []))).toBe(true);
    expect(accepted(guarded(MAX_LOOP_COUNT)("i", []))).toBe(true);
    expect(
      findings([{ path: loopPath, value: repeating(MAX_LOOP_COUNT + 1)("i", []) }]),
    ).toContainEqual(
      expect.objectContaining({ path: [...loopPath, "count"], rule: "repeat-count" }),
    );
    expect(
      findings([{ path: loopPath, value: guarded(MAX_LOOP_COUNT + 1)("i", []) }]),
    ).toContainEqual(expect.objectContaining({ path: [...loopPath, "limit"], rule: "schema" }));
  });

  it("lets loops nest to the depth bound, whatever kind they are, and refuses one deeper", () => {
    expect(accepted(nestedLoops(MAX_LOOP_DEPTH, repeating(1)))).toBe(true);
    expect(accepted(nestedLoops(MAX_LOOP_DEPTH, guarded(1)))).toBe(true);
    expect(
      findings([{ path: loopPath, value: nestedLoops(MAX_LOOP_DEPTH + 1, guarded(1)) }]),
    ).toContainEqual(expect.objectContaining({ rule: "loop-nesting" }));
  });

  it("refuses nested counts whose product passes the bound, once, at the loop that passes it", () => {
    const wide = Math.ceil(Math.sqrt(MAX_LOOP_PRODUCT));
    const found = findings([
      {
        path: loopPath,
        value: repeating(wide)("outer", [
          repeating(wide)("inner", [repeating(wide)("innermost", [])]),
        ]),
      },
    ]).filter((finding) => finding.rule === "loop-nesting");
    expect(found.map((finding) => finding.path)).toEqual([[...loopPath, "body", 0, "body", 0]]);
    expect(
      accepted(
        repeating(MAX_LOOP_PRODUCT / MAX_LOOP_COUNT)("outer", [
          guarded(MAX_LOOP_COUNT)("inner", []),
        ]),
      ),
    ).toBe(true);
  });
});

describe("what the rules allow of the space", () => {
  const BOUNDARY = {
    choices: ["periodic", "insulating"],
    def: "periodic",
    id: "boundary",
    t: "choice",
  };
  const edge = (param: string, is: string): readonly Edit[] => [
    { path: ["params", 2], value: BOUNDARY },
    { path: ["space", "edge"], value: { is, k: "choice", param } },
  ];
  const rules = (edits: readonly Edit[]): readonly string[] =>
    findings(edits).map((found) => found.rule);

  it("lets a choice parameter's text choice say whether the space wraps", () => {
    expect(rules(edge("boundary", "periodic"))).toEqual([]);
  });

  it("refuses a choice the parameter lacks, and points at it", () => {
    expect(findings(edge("boundary", "reflecting"))).toContainEqual(
      expect.objectContaining({ path: ["space", "edge", "is"], rule: "choice-literal" }),
    );
  });

  it("refuses a parameter that is not a choice of text", () => {
    expect(findings(edge("size", "periodic"))).toContainEqual(
      expect.objectContaining({ path: ["space", "edge", "param"], rule: "choice-literal" }),
    );
  });

  it("refuses a parameter that is not declared", () => {
    expect(findings(edge("ghost", "periodic"))).toContainEqual(
      expect.objectContaining({ path: ["space", "edge", "param"], rule: "unknown-parameter" }),
    );
  });
});

describe("what the rules allow of a network space", () => {
  const SPARSE = 0.25;
  const TOO_MUCH = 1.5;
  const NODES = { def: 40, id: "nodes", max: 200, min: 8, t: "int" };
  const REACH = { def: 2, id: "reach", max: 10, min: 1, t: "int" };
  const NODES_PARAM = { k: "param", name: "nodes" };
  const REACH_PARAM = { k: "param", name: "reach" };
  /** A ring of three nodes is below the least a network has, and of six holds a reach of two but not three. */
  const THREE = 3;
  /** The place of the reach parameter, after the two the model has and the nodes. */
  const REACH_SLOT = 3;
  const SIX = 6;
  const EIGHT = 8;
  const network = (
    rewiring: unknown,
    sizes: { readonly nodes?: unknown; readonly reach?: unknown } = {},
  ): Edit[] => [
    { path: ["params", 2], value: NODES },
    { path: ["params", REACH_SLOT], value: REACH },
    {
      path: ["space"],
      value: {
        nodes: sizes.nodes ?? NODES_PARAM,
        reach: sizes.reach ?? 2,
        rewiring,
        salt: 1,
        shape: "smallWorld",
      },
    },
  ];
  const rules = (edits: readonly Edit[]): readonly string[] =>
    findings(edits).map((found) => found.rule);
  const withNodes = (nodes: object, reach: unknown): Edit[] => [
    { path: ["params", 2], value: nodes },
    ...network(SPARSE, { reach }).slice(1),
  ];

  it("lets a ring of a parameter's nodes hold its reach, with a rewiring from 0 to 1", () => {
    expect(rules(network(SPARSE))).toEqual([]);
  });

  it("refuses a rewiring that is not a probability for any value, and points at it", () => {
    expect(findings(network(TOO_MUCH))).toContainEqual(
      expect.objectContaining({ path: ["space", "rewiring"], rule: "network-space" }),
    );
    expect(findings(network(-TOO_MUCH))).toContainEqual(
      expect.objectContaining({ path: ["space", "rewiring"], rule: "network-space" }),
    );
  });

  it("lets independent ranges of nodes and reach be jointly impossible at their extremes", () => {
    expect(rules(network(SPARSE, { reach: REACH_PARAM }))).toEqual([]);
    expect(rules(withNodes({ ...NODES, def: SIX, min: 4 }, REACH_PARAM))).toEqual([]);
  });

  it("refuses nodes that are too few for the reach for every value", () => {
    const few = { ...NODES, def: THREE, max: THREE, min: 2 };
    expect(findings(withNodes(few, REACH_PARAM))).toContainEqual(
      expect.objectContaining({ path: ["space", "nodes"], rule: "network-space" }),
    );
    const five = { ...NODES, def: 5, max: 5, min: 4 };
    expect(findings(withNodes(five, 2))).toContainEqual(
      expect.objectContaining({ path: ["space", "nodes"], rule: "network-space" }),
    );
    expect(findings(withNodes(five, REACH_PARAM))).toEqual([]);
  });

  it("refuses constant nodes and reach that cannot make a ring", () => {
    expect(findings(network(SPARSE, { nodes: SIX, reach: THREE }))).toContainEqual(
      expect.objectContaining({ path: ["space", "nodes"], rule: "network-space" }),
    );
    expect(rules(network(SPARSE, { nodes: EIGHT, reach: THREE }))).toEqual([]);
  });

  it("has one axis, the node's index, so a position of two coordinates is refused", () => {
    const position = {
      path: [...RULE_BODY, 2],
      value: { k: "let", name: "here", value: { coords: [0, 0], k: "pos" } },
    };
    expect(rules([...network(SPARSE), position])).toContain("position-arity");
  });
});

describe("what the rules allow of metrics, lists and routines", () => {
  const sum = [
    { k: "let", name: "s", value: 0 },
    {
      body: [
        {
          k: "bump",
          name: "s",
          value: { field: "alive", k: "of", mote: { k: "local", name: "c" } },
        },
      ],
      k: "each",
      list: { k: "all", kind: "cell" },
      var: "c",
    },
  ];
  const metric = (body: readonly unknown[], e: unknown): Edit => ({
    path: ["metrics", 1],
    value: { body, e, id: "folded" },
  });
  const rules = (edit: Edit): readonly string[] => findings([edit]).map((found) => found.rule);

  it("lets a metric fold over the cells and read a local", () => {
    expect(rules(metric(sum, { k: "local", name: "s" }))).toEqual([]);
  });

  it("refuses a metric that writes", () => {
    const write = { field: "alive", k: "set", mote: { k: "all", kind: "cell" }, value: 1 };
    expect(rules(metric([write], 0))).toContain("metric-reporter");
  });

  it("refuses a metric that calls a routine that draws, and lets it call one that does not", () => {
    const reporter = (e: unknown): Edit => ({
      path: FIRST_ROUTINE,
      value: {
        body: [],
        e,
        gives: e === 1 ? "number" : "condition",
        id: "roll",
        params: [],
        t: "reporter",
      },
    });
    const call = { args: [], k: "call", name: "roll" };
    const drawing = findings([
      reporter({ k: "chance", p: 0.5 }),
      metric([], { k: "cond", otherwise: 0, then: 1, when: call }),
    ]);
    expect(drawing.map((found) => found.rule)).toEqual(["metric-reporter"]);
    const plain = findings([reporter(1), metric([], { args: [], k: "call", name: "roll" })]);
    expect(plain).toEqual([]);
  });

  it("lets a sequential rule call a procedure that writes, and refuses a synchronous one", () => {
    const clear = {
      body: [{ field: "alive", k: "set", mote: { k: "local", name: "t" }, value: 0 }],
      id: "clear",
      params: [{ kind: "cell", name: "t", t: "mote" }],
      t: "procedure",
    };
    const invoke = { path: [...RULE_BODY, 2], value: { args: [ME], k: "invoke", name: "clear" } };
    const sync = findings([{ path: FIRST_ROUTINE, value: clear }, invoke]);
    expect(sync.map((found) => found.rule)).toEqual(["sequential-only"]);
    const sequential = findings([
      { path: FIRST_ROUTINE, value: clear },
      invoke,
      { path: ["rules", 0, "mode"], value: "seq" },
    ]);
    expect(sequential).toEqual([]);
  });

  it("holds a list of numbers in a local, and refuses one in a condition or where a number goes", () => {
    const list = { items: [1, 2], k: "numbers" };
    const used = [
      { k: "let", name: "l", value: list },
      { k: "append", name: "l", value: 3 },
      { index: 0, k: "setItem", name: "l", value: 4 },
    ];
    expect(rules(metric(used, { k: "length", list: { k: "local", name: "l" } }))).toEqual([]);
    expect(rules(metric(used, { k: "local", name: "l" }))).toEqual(["type-mismatch"]);
    expect(rules(metric([...used, { k: "append", name: "s", value: 1 }], 0))).toEqual([
      "unknown-local",
    ]);
  });

  it("picks from a list of numbers as from a list of motes", () => {
    const pick = { k: "pick", list: { items: [1, 2], k: "numbers" } };
    expect(
      rules({ path: [...RULE_BODY, 2], value: { k: "let", name: "got", value: pick } }),
    ).toEqual([]);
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

describe("what the rules allow of a conserved field", () => {
  const HEAT = {
    path: ["kinds", 0, "fields", 1],
    value: { exp: -20, id: "heat", init: 0, t: "conserved" },
  };
  const SETUP_BODY = ["setup", "body", 0, "body"] as const;
  const CELL = { k: "local", name: "c" };
  const write = (kind: "change" | "set", path: readonly Step[], mote: unknown): readonly Edit[] => [
    HEAT,
    { path, value: { field: "heat", k: kind, mote, value: 1 } },
  ];

  it("lets the setup set a conserved field, which fixes the total the rules conserve", () => {
    expect(findings(write("set", [...SETUP_BODY, 1], CELL))).toEqual([]);
  });

  it("lets the setup change a conserved field", () => {
    expect(findings(write("change", [...SETUP_BODY, 1], CELL))).toEqual([]);
  });

  for (const mode of ["seq", "sync"] as const) {
    for (const kind of ["change", "set"] as const) {
      it(`refuses a ${mode} rule that writes a conserved field with ${kind}`, () => {
        const edits = [
          ...write(kind, [...RULE_BODY, 2], ME),
          { path: ["rules", 0, "mode"], value: mode },
        ];
        expect(findings(edits).map((finding) => finding.rule)).toContain("conserved-write");
      });
    }
  }
});

describe("what the rules allow of a generated field", () => {
  const generated = (e: unknown): Edit => ({
    path: ["kinds", 0, "fields", 1],
    value: { chunk: 8, e, id: "height", t: "generated" },
  });
  const reporter = (e: unknown, params: readonly unknown[]): Edit => ({
    path: FIRST_ROUTINE,
    value: { body: [], e, gives: "number", id: "ground", params, t: "reporter" },
  });
  const rules = (...edits: readonly Edit[]): readonly string[] =>
    findings(edits).map((found) => found.rule);
  const noise = {
    k: "valueNoise",
    point: {
      items: [
        { a: { at: { k: "at", mote: ME }, axis: 0, k: "coordinate" }, b: 4, k: "arith", op: "/" },
      ],
      k: "numbers",
    },
    seed: { k: "seed" },
  };

  it("lets the value come from the cell's position, the seed and noise", () => {
    expect(rules(generated(noise))).toEqual([]);
  });

  it("lets it call a reporter that computes from its arguments alone", () => {
    const call = { args: [noise], k: "call", name: "ground" };
    const echo = reporter({ k: "local", name: "x" }, [{ name: "x", t: "number" }]);
    expect(rules(generated(call), echo)).toEqual([]);
  });

  it("refuses a reporter that reads a field, even through another reporter", () => {
    const reads = reporter({ field: "alive", k: "of", mote: { k: "local", name: "c" } }, [
      { kind: "cell", name: "c", t: "mote" },
    ]);
    const call = { args: [ME], k: "call", name: "ground" };
    expect(rules(generated(call), reads)).toContain("generator-purity");
  });

  it("refuses a read of the tick and of a field", () => {
    expect(rules(generated({ k: "tick" }))).toContain("generator-purity");
    expect(rules(generated({ field: "alive", k: "of", mote: ME }))).toContain("generator-purity");
  });

  it("lets a rule write a generated field, which keeps the write as an edit of the generated value", () => {
    const write = {
      path: [...RULE_BODY, 2],
      value: { field: "height", k: "set", mote: ME, value: 1 },
    };
    expect(rules(generated(noise), write)).toEqual([]);
  });
});
