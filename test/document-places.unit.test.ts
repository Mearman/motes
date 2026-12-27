import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { DOCUMENT_VERSION, documentSchema, validateDocument } from "../src/document/index.ts";
import type {
  Expression,
  ExpressionKind,
  MotesDocument,
  RuleId,
  Statement,
  StatementKind,
} from "../src/document/index.ts";
import { runPrinted } from "./support/printed-corpus.ts";
import { budgetFor } from "./support/test-budget.ts";

/** The agents kind and the patches kind of every document here, each with a plain field and a conserved one. */
const KINDS = {
  cell: { conserved: "heat", field: "grass" },
  sheep: { conserved: "gold", field: "energy" },
} as const;
type KindName = keyof typeof KINDS;

/** A mote a block acts on, and its kind. */
interface Subject {
  readonly kind: KindName;
  readonly mote: Expression;
}

/** The motes the blocks of one body act on: `own` is the one written, moved, removed and drawn with. */
interface Subjects {
  readonly agent: Expression;
  readonly own: Subject;
  readonly patch: Expression;
}

/** Steps that use a block of one kind. */
type Probe = (subjects: Subjects) => readonly Statement[];

const moteAt = (kind: KindName, slot: number): Expression => ({ k: "moteAt", kind, slot });
const held = (value: Expression): readonly Statement[] => [{ k: "let", name: "found", value }];
const tested = (when: Expression): readonly Statement[] => [
  { clauses: [{ body: [], when }], k: "if", otherwise: [] },
];
const NUMBERS: Expression = { items: [1, 2], k: "numbers" };
const POINT: Expression = { items: [1, 2], k: "numbers" };
const TRUE: Expression = { k: "true" };
/** The channel the signals and links are read on. */
const CHANNEL = 5;
/** The slot of the mote a transfer gives to, which no body acts on otherwise. */
const RECEIVER = 2;

/** Every kind of expression in steps that use it. The type makes a kind the schema gains fail to compile until it is put through every place. */
const EXPRESSIONS: Readonly<Record<Exclude<ExpressionKind, "number">, Probe>> = {
  all: ({ own }) => held({ k: "all", kind: own.kind }),
  and: () => tested({ a: TRUE, b: TRUE, k: "and" }),
  arith: () => held({ a: 1, b: 2, k: "arith", op: "+" }),
  ascending: () => held({ k: "ascending", list: NUMBERS }),
  at: ({ own }) => held({ k: "at", mote: own.mote }),
  below: () => held({ k: "below", n: 6 }),
  best: ({ patch }) =>
    held({ field: "grass", k: "best", kind: "cell", list: { k: "neighbours", of: patch } }),
  byCell: ({ own }) => held({ k: "byCell", kind: own.kind }),
  call: () => held({ args: [1], k: "call", name: "echo" }),
  cell: ({ agent }) => held({ k: "cell", mote: agent }),
  cellIndex: ({ own }) => held({ k: "cellIndex", mote: own.mote }),
  cellOf: () => held({ k: "cellOf", point: { cell: 0, k: "centreOf" } }),
  cellsWithin: () => held({ cell: 0, k: "cellsWithin", radius: 1 }),
  centreOf: () => held({ cell: 0, k: "centreOf" }),
  chance: () => tested({ k: "chance", p: 0.5 }),
  choice: () => tested({ is: "majority", k: "choice", param: "vote" }),
  cmp: () => tested({ a: 1, b: 2, k: "cmp", op: "<" }),
  cond: () => held({ k: "cond", otherwise: 2, then: 1, when: TRUE }),
  const: () => held({ k: "const", name: "fixed" }),
  contains: () => tested({ k: "contains", list: NUMBERS, value: 1 }),
  coordinate: () => held({ at: { cell: 0, k: "centreOf" }, axis: 0, k: "coordinate" }),
  count: ({ own }) => held({ k: "count", kind: own.kind }),
  countWhere: ({ patch }) =>
    held({
      field: "grass",
      k: "countWhere",
      kind: "cell",
      list: { k: "neighbours", of: patch },
      value: 0,
    }),
  false: () => tested({ k: "false" }),
  firstOccupant: ({ patch }) => [
    {
      clauses: [
        {
          body: [
            { k: "let", name: "found", value: { at: patch, k: "firstOccupant", kind: "sheep" } },
          ],
          when: { a: { at: patch, k: "occupantCount", kind: "sheep" }, b: 0, k: "cmp", op: ">" },
        },
      ],
      k: "if",
      otherwise: [],
    },
  ],
  fractalNoise: () => held({ k: "fractalNoise", octaves: 2, point: POINT, seed: { k: "seed" } }),
  groupSizes: () =>
    held({ k: "groupSizes", link: 1, list: { k: "byCell", kind: "sheep" }, size: 4 }),
  infinity: () => held({ k: "infinity" }),
  item: () => held({ index: 0, k: "item", list: NUMBERS }),
  length: () => held({ k: "length", list: NUMBERS }),
  lightDelay: () => held({ from: 0, k: "lightDelay", to: 1 }),
  linkDelays: () => held({ channel: CHANNEL, k: "linkDelays" }),
  linkTargets: () => held({ channel: CHANNEL, k: "linkTargets" }),
  local: () => [
    { k: "let", name: "found", value: 1 },
    { k: "let", name: "again", value: { k: "local", name: "found" } },
  ],
  math: () => held({ fn: "floor", k: "math", x: 2.5 }),
  me: () => held({ k: "me" }),
  meanNearestNeighbour: () =>
    held({ k: "meanNearestNeighbour", list: { k: "byCell", kind: "sheep" }, size: 4 }),
  minus: () => held({ k: "minus", list: NUMBERS, removed: NUMBERS }),
  moteAt: ({ own }) => held(moteAt(own.kind, 0)),
  motes: ({ own }) => held({ k: "motes", kind: own.kind }),
  near: ({ own }) => held({ k: "near", kind: "sheep", of: own.mote, radius: 1 }),
  neighbours: ({ patch }) => held({ k: "neighbours", of: patch }),
  neighboursOf: () => held({ cell: 0, k: "neighboursOf" }),
  not: () => tested({ a: TRUE, k: "not" }),
  numbers: () => held(NUMBERS),
  occupantCount: ({ patch }) => held({ at: patch, k: "occupantCount", kind: "sheep" }),
  occupants: ({ patch }) => held({ at: patch, k: "occupants", kind: "sheep" }),
  occupantsAt: () => held({ cell: 0, k: "occupantsAt", kind: "sheep" }),
  of: ({ own }) => held({ field: KINDS[own.kind].field, k: "of", mote: own.mote }),
  or: () => tested({ a: TRUE, b: TRUE, k: "or" }),
  orbitPosition: () => held({ cell: 0, k: "orbitPosition" }),
  param: () => held({ k: "param", name: "rate" }),
  pick: () => held({ k: "pick", list: NUMBERS }),
  pos: () => held({ coords: [1, 2], k: "pos" }),
  random: () => held({ k: "random" }),
  received: () => held({ channel: CHANNEL, k: "received" }),
  rem: () => held({ a: 5, b: 4, k: "rem" }),
  seed: () => held({ k: "seed" }),
  slot: ({ own }) => held({ k: "slot", mote: own.mote }),
  sum: ({ patch }) =>
    held({ field: "grass", k: "sum", kind: "cell", list: { k: "neighbours", of: patch } }),
  take: () => held({ count: 1, k: "take", list: NUMBERS }),
  tick: () => held({ k: "tick" }),
  total: ({ own }) => held({ field: KINDS[own.kind].field, k: "total", kind: own.kind }),
  true: () => tested(TRUE),
  valueNoise: () => held({ k: "valueNoise", point: POINT, seed: { k: "seed" } }),
  within: ({ patch }) => held({ k: "within", of: patch, radius: 1 }),
  woken: ({ own }) => held({ k: "woken", kind: own.kind }),
};

const LIST_LOCAL: Statement = { k: "let", name: "found", value: NUMBERS };
const NUMBER_LOCAL: Statement = { k: "let", name: "found", value: 1 };

/** Every kind of statement in steps that use it, as {@link EXPRESSIONS} has every kind of expression. */
const STATEMENTS: Readonly<Record<StatementKind, Probe>> = {
  append: () => [LIST_LOCAL, { k: "append", name: "found", value: 3 }],
  assign: () => [NUMBER_LOCAL, { k: "assign", name: "found", value: 2 }],
  break: () => [{ body: [{ k: "break" }], count: 2, k: "repeat", var: "turn" }],
  bump: () => [NUMBER_LOCAL, { k: "bump", name: "found", value: 2 }],
  change: ({ own }) => [{ field: KINDS[own.kind].field, k: "change", mote: own.mote, value: 1 }],
  clearDrawing: ({ own }) => [{ k: "clearDrawing", mote: own.mote }],
  comment: () => [{ k: "comment", text: "a note" }],
  continue: () => [{ body: [{ k: "continue" }], count: 2, k: "repeat", var: "turn" }],
  die: ({ own }) => [{ k: "die", mote: own.mote }],
  each: () => [{ body: [], k: "each", list: NUMBERS, var: "one" }],
  emit: () => [
    {
      arrives: { a: { k: "tick" }, b: 1, k: "arith", op: "+" },
      channel: CHANNEL,
      k: "emit",
      kind: 1,
      source: { k: "cellIndex", mote: { k: "me" } },
      target: 0,
      value: 1,
    },
  ],
  focus: () => [{ at: 0, id: 0, k: "focus", radius: 1 }],
  if: () => tested(TRUE),
  invoke: () => [{ args: [1], k: "invoke", name: "nothing" }],
  let: () => [NUMBER_LOCAL],
  move: () => [{ k: "move", to: { cell: 1, k: "centreOf" } }],
  penColour: ({ own }) => [{ colour: 1, k: "penColour", mote: own.mote }],
  penDown: ({ own }) => [{ k: "penDown", mote: own.mote }],
  penUp: ({ own }) => [{ k: "penUp", mote: own.mote }],
  penWidth: ({ own }) => [{ k: "penWidth", mote: own.mote, width: 1 }],
  repeat: () => [{ body: [], count: 2, k: "repeat", var: "turn" }],
  repeatUntil: () => [{ body: [], k: "repeatUntil", limit: 2, until: TRUE, var: "turn" }],
  set: ({ own }) => [{ field: KINDS[own.kind].field, k: "set", mote: own.mote, value: 1 }],
  setItem: () => [LIST_LOCAL, { index: 0, k: "setItem", name: "found", value: 3 }],
  spawn: () => [{ at: { cell: 3, k: "centreOf" }, fields: [], k: "spawn", kind: "sheep" }],
  stop: () => [{ k: "stop" }],
  transfer: ({ own }) => [
    {
      amount: 0.5,
      field: KINDS[own.kind].conserved,
      from: own.mote,
      k: "transfer",
      kind: own.kind,
      to: moteAt(own.kind, RECEIVER),
    },
  ],
  watermark: () => [{ cell: 0, k: "watermark", kind: "water", tick: { k: "tick" } }],
};

/** How many cells each axis of the first tier has, and how many agents its setup spawns, a cell each. */
const SIDE = 4;
const GRID: MotesDocument["space"] = { edge: "torus", nbr: "moore", sizes: [SIDE, SIDE] };
const RING: MotesDocument["space"] = {
  axial: 1,
  circ: 1,
  segments: 12,
  shape: "topopolis",
  shells: 1,
};
/** The space of the first tier for the kinds that need another than a grid. */
const SPACES: Readonly<Record<string, MotesDocument["space"]>> = {
  lightDelay: RING,
  near: { bin: 1, dimensions: 2, edge: "torus", extent: SIDE, shape: "continuous" },
  orbitPosition: {
    bodies: [{ angle: 0, au: 0, kind: "star", name: "Sun", speed: 0 }],
    ring: "sea",
    sectors: 4,
    shape: "ringSystem",
    spin: 0.001,
    star: "Sun",
  },
};

/** Every kind of block with its steps. The two that end what comes after them, by removing a mote or by ending the body, are last. */
const PROBES: readonly (readonly [string, Probe])[] = Object.entries<Probe>({
  ...EXPRESSIONS,
  ...STATEMENTS,
}).toSorted(([left], [right]) => {
  const place = (kind: string): number => ["die", "stop"].indexOf(kind);

  return place(left) - place(right);
});

/** Where a body runs: the setup, a metric, a coupling, or a rule of a mode on a kind. */
type Place =
  "coupling" | "metric" | "setup" | { readonly mode: "seq" | "sync"; readonly on: KindName };

/** A body's place and the motes its blocks act on. */
interface Scene {
  readonly name: string;
  readonly place: Place;
  readonly subjects: Subjects;
}

const ME: Expression = { k: "me" };
const FIRST = { agent: moteAt("sheep", 0), patch: moteAt("cell", 0) };
const KIND_NAMES = ["cell", "sheep"] as const satisfies readonly KindName[];

const SCENES: readonly Scene[] = [
  ...(["setup", "metric", "coupling"] as const).flatMap((place) =>
    KIND_NAMES.map((kind) => ({
      name: `a ${place} acting on a ${kind}`,
      place,
      subjects: { ...FIRST, own: { kind, mote: moteAt(kind, 0) } },
    })),
  ),
  ...KIND_NAMES.flatMap((on) =>
    (["seq", "sync"] as const).flatMap((mode) => {
      const visited = on === "sheep" ? { ...FIRST, agent: ME } : { ...FIRST, patch: ME };
      const other: KindName = on === "sheep" ? "cell" : "sheep";

      return [
        { mote: ME, name: "itself", to: on },
        { mote: moteAt(on, 1), name: `another ${on}`, to: on },
        { mote: moteAt(other, 1), name: `a ${other}`, to: other },
      ].map(({ mote, name, to }): Scene => ({
        name: `a ${mode} rule on a ${on} acting on ${name}`,
        place: { mode, on },
        subjects: { ...visited, own: { kind: to, mote } },
      }));
    }),
  ),
];

/** Whether the blocks are in the body itself or in procedures it calls. */
const ROUTES = ["directly", "through a procedure"] as const;
type Route = (typeof ROUTES)[number];

/** The motes as a procedure's parameters name them. */
const parameters = (own: KindName): Subjects => ({
  agent: { k: "local", name: "beast" },
  own: { kind: own, mote: { k: "local", name: "mine" } },
  patch: { k: "local", name: "plot" },
});

/**
 * The document with the steps of some kinds of block in one place.
 * @param scene - The place and the motes.
 * @param route - Whether the steps are in the place itself or in procedures it calls.
 * @param probes - The kinds, each with its steps.
 * @param space - The space of the first tier.
 * @returns The document, which has the schema's shape but need not be valid.
 */
function documentOf(
  scene: Scene,
  route: Route,
  probes: readonly (readonly [string, Probe])[],
  space: MotesDocument["space"],
): MotesDocument {
  const { place, subjects } = scene;
  const own = subjects.own.kind;
  const steps = probes.map(([, probe], index): Statement => ({
    clauses: [
      {
        body:
          route === "directly"
            ? [...probe(subjects)]
            : [
                {
                  args: [subjects.own.mote, subjects.agent, subjects.patch],
                  k: "invoke",
                  name: `act_${String(index)}`,
                },
              ],
        when: TRUE,
      },
    ],
    k: "if",
    otherwise: [],
  }));
  const at = (here: Place): readonly Statement[] => (here === place ? steps : []);
  const kind = (id: KindName): MotesDocument["kinds"][number] => ({
    fields: [
      { id: KINDS[id].field, init: 0, t: "f64" },
      { exp: -4, id: KINDS[id].conserved, init: 8, t: "conserved" },
    ],
    id,
    patch: id === "cell",
  });

  return documentSchema.parse({
    agentLayers: [],
    constants: [{ e: 1, id: "fixed" }],
    couplings: [
      {
        child: "sea",
        down: at("coupling"),
        every: 1,
        ledgers: [],
        name: "tide",
        parent: "land",
        up: [],
      },
    ],
    kinds: KIND_NAMES.map(kind),
    layers: [],
    metrics: [{ body: at("metric"), e: 0, id: "reading" }],
    name: "places",
    params: [
      { def: 0.5, id: "rate", max: 1, min: 0, t: "real" },
      { choices: ["voter", "majority"], def: "voter", id: "vote", t: "choice" },
    ],
    routines: [
      {
        body: [],
        e: { k: "local", name: "given" },
        gives: "number",
        id: "echo",
        params: [{ name: "given", t: "number" }],
        t: "reporter",
      },
      { body: [], id: "nothing", params: [{ name: "given", t: "number" }], t: "procedure" },
      ...(route === "directly"
        ? []
        : probes.map(([, probe], index) => ({
            body: probe(parameters(own)),
            id: `act_${String(index)}`,
            params: [
              { kind: own, name: "mine", t: "mote" },
              { kind: "sheep", name: "beast", t: "mote" },
              { kind: "cell", name: "plot", t: "mote" },
            ],
            t: "procedure",
          }))),
    ],
    rules:
      typeof place === "string"
        ? []
        : [
            {
              // One mote runs the steps, so a mote one visit removes is not there to be removed again.
              body: [
                {
                  clauses: [
                    { body: steps, when: { a: { k: "slot", mote: ME }, b: 0, k: "cmp", op: "==" } },
                  ],
                  k: "if",
                  otherwise: [],
                },
              ],
              mode: place.mode,
              name: "act",
              on: place.on,
            },
          ],
    setup: {
      body: [
        ...Array.from({ length: SIDE }, (_, cell) => ({
          at: { cell, k: "centreOf" },
          fields: [],
          k: "spawn",
          kind: "sheep",
        })),
        ...at("setup"),
      ],
      salt: 1,
    },
    space,
    tier: "land",
    tiers: [
      {
        id: "sea",
        kinds: [{ fields: [{ id: "depth", init: 0, t: "f64" }], id: "water", patch: true }],
        rules: [],
        space: RING,
      },
    ],
    v: DOCUMENT_VERSION,
  });
}

const directory = mkdtempSync(join(tmpdir(), "motes-places-"));
afterAll(() => {
  rmSync(directory, { force: true, recursive: true });
});

/** How many programs have been run, which names each one's file: a module is loaded once for its name. */
let programs = 0;

/**
 * What the engine says of a document it does not run.
 * @param document - The document, valid or not.
 * @returns The refusal, or `undefined` when a world is built, steps once and gives its metrics.
 */
async function refusal(document: MotesDocument): Promise<string | undefined> {
  programs += 1;
  try {
    await runPrinted(document, `places-${String(programs)}`, directory, { seed: 1, ticks: 1 });

    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** How the engine words a refusal of a block for where it runs. */
const PLACE_REFUSAL = /is available only|but the rule visits|a synchronous pass cannot/u;

/** The rules that refuse a block for where it runs because the engine does not run it there. The others that name a place are stricter than the engine on purpose: the cells a tier woke are read only in a metric, and a routine never reads signals or adds a focus region or a watermark. */
const PLACE_RULES: ReadonlySet<RuleId> = new Set<RuleId>([
  "coupling-effect",
  "effect-place",
  "metric-reporter",
  "pen-mote",
  "read-place",
  "sequential-only",
]);

/** What one program costs to print, load and step once on an idle host, in milliseconds. */
const MS_PER_PROGRAM = 30;

describe("where a block runs", () => {
  for (const scene of SCENES) {
    for (const route of ROUTES) {
      const named = `${scene.name} ${route}`;
      const checked = PROBES.map(([kind, probe]) => {
        const space = SPACES[kind] ?? GRID;
        const document = documentOf(scene, route, [[kind, probe]], space);

        return {
          document,
          kind,
          probe,
          rules: validateDocument(document).map(({ rule }) => rule),
          space,
        };
      });
      const accepted = checked.filter(({ rules }) => rules.length === 0);
      const refused = checked.filter(
        ({ rules }) => rules.length > 0 && rules.every((rule) => PLACE_RULES.has(rule)),
      );
      const spaces = [...new Set(accepted.map(({ space }) => space))];

      it(
        `the engine runs every block the validator accepts in ${named}`,
        { timeout: budgetFor(spaces.length, MS_PER_PROGRAM) },
        async () => {
          const refusals = await Promise.all(
            spaces.map(async (space) =>
              refusal(
                documentOf(
                  scene,
                  route,
                  accepted
                    .filter((entry) => entry.space === space)
                    .map(({ kind, probe }) => [kind, probe]),
                  space,
                ),
              ),
            ),
          );
          expect(refusals).toEqual(spaces.map(() => undefined));
        },
      );

      it(
        `the engine refuses every block the validator refuses for its place in ${named}`,
        { timeout: budgetFor(refused.length, MS_PER_PROGRAM) },
        async () => {
          const ran = await Promise.all(
            refused.map(async ({ document, kind }) => {
              const why = await refusal(document);

              return why !== undefined && PLACE_REFUSAL.test(why)
                ? []
                : [`${kind}: ${why ?? "ran"}`];
            }),
          );
          expect(ran.flat()).toEqual([]);
        },
      );
    }
  }
});
