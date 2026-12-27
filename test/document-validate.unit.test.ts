import { describe, expect, it } from "vitest";
import {
  MAX_LOOP_COUNT,
  MAX_LOOP_DEPTH,
  MAX_LOOP_PRODUCT,
  VALIDATION_RULES,
} from "../src/document/index.ts";
import type { RuleId } from "../src/document/index.ts";
import type { Step } from "./support/documents.ts";
import { findings } from "./support/life-findings.ts";
import type { Edit } from "./support/life-findings.ts";
import { TIER_REJECTIONS } from "./support/tier-rejections.ts";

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
  "effect-place": {
    edits: [
      {
        path: ["setup", "body", 1],
        value: { k: "die", mote: { k: "moteAt", kind: "cell", slot: 0 } },
      },
    ],
    path: ["setup", "body", 1],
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
  "pen-mote": {
    edits: [
      {
        path: [...RULE_BODY, 2],
        value: {
          body: [{ k: "penDown", mote: { k: "local", name: "other" } }],
          k: "each",
          list: { k: "neighbours", of: ME },
          var: "other",
        },
      },
    ],
    path: [...RULE_BODY, 2, "body", 0, "mote"],
  },
  "read-place": {
    edits: [
      {
        path: [...RULE_BODY, 2],
        value: { k: "let", name: "all", value: { k: "count", kind: "cell" } },
      },
    ],
    path: [...RULE_BODY, 2, "value"],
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

  describe("a procedure that writes, called from a rule", () => {
    const CELL_PARAMETER = { kind: "cell", name: "plot", t: "mote" };
    const PLOT = { k: "local", name: "plot" };
    const NEIGHBOUR = { k: "pick", list: { k: "neighbours", of: ME } };
    const procedure = (id: string, body: readonly unknown[]): unknown => ({
      body,
      id,
      params: [CELL_PARAMETER],
      t: "procedure",
    });
    const clear = procedure("clear", [{ field: "alive", k: "set", mote: PLOT, value: 0 }]);
    const call = (name: string, mote: unknown): unknown => ({ args: [mote], k: "invoke", name });
    const found = (
      mode: "seq" | "sync",
      routines: readonly unknown[],
      step: unknown,
    ): readonly string[] =>
      findings([
        { path: ["routines"], value: routines },
        { path: [...RULE_BODY, 2], value: step },
        { path: ["rules", 0, "mode"], value: mode },
      ]).map(({ rule }) => rule);

    it("writes the visited mote in either mode", () => {
      expect(found("sync", [clear], call("clear", ME))).toEqual([]);
      expect(found("seq", [clear], call("clear", ME))).toEqual([]);
    });

    it("writes the visited mote through a procedure that hands it on", () => {
      const outer = procedure("outer", [call("clear", PLOT)]);
      expect(found("sync", [clear, outer], call("outer", ME))).toEqual([]);
      expect(found("sync", [outer, clear], call("outer", ME))).toEqual([]);
    });

    it("writes another mote only in a sequential rule", () => {
      const outer = procedure("outer", [call("clear", PLOT)]);
      expect(found("sync", [clear], call("clear", NEIGHBOUR))).toEqual(["sequential-only"]);
      expect(found("sync", [clear, outer], call("outer", NEIGHBOUR))).toEqual(["sequential-only"]);
      expect(found("seq", [clear], call("clear", NEIGHBOUR))).toEqual([]);
    });

    it("writes a mote it finds itself only in a sequential rule", () => {
      const spread = procedure("spread", [
        {
          field: "alive",
          k: "set",
          mote: { k: "pick", list: { k: "neighbours", of: PLOT } },
          value: 1,
        },
      ]);
      expect(found("sync", [spread], call("spread", ME))).toEqual(["sequential-only"]);
      expect(found("seq", [spread], call("spread", ME))).toEqual([]);
    });

    it("no longer writes the visited mote once it gives its parameter another", () => {
      const moved = procedure("moved", [
        {
          k: "assign",
          name: "plot",
          value: { k: "pick", list: { k: "neighbours", of: PLOT } },
        },
        { field: "alive", k: "set", mote: PLOT, value: 1 },
      ]);
      expect(found("sync", [moved], call("moved", ME))).toEqual(["sequential-only"]);
    });

    it("removes the visited agent in either mode, and another only in a sequential rule", () => {
      const agent = { fields: [{ id: "energy", init: 0, t: "f64" }], id: "ant", patch: false };
      const end = {
        body: [{ k: "die", mote: { k: "local", name: "beast" } }],
        id: "end",
        params: [{ kind: "ant", name: "beast", t: "mote" }],
        t: "procedure",
      };
      const dying = (mode: "seq" | "sync", mote: unknown): readonly string[] =>
        findings([
          { path: KINDS_END, value: agent },
          { path: ["routines"], value: [end] },
          {
            path: ["rules", 1],
            value: { body: [call("end", mote)], mode, name: "age", on: "ant" },
          },
        ]).map(({ rule }) => rule);
      const other = { k: "moteAt", kind: "ant", slot: 0 };
      expect(dying("sync", ME)).toEqual([]);
      expect(dying("sync", other)).toEqual(["sequential-only"]);
      expect(dying("seq", other)).toEqual([]);
    });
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
