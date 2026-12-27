import { describe, expect, it } from "vitest";
import { findings } from "./support/life-findings.ts";

const ME = { k: "me" };
const RULE_BODY = ["rules", 0, "body"] as const;
const FIRST_ROUTINE = ["routines", 0] as const;
/** The place of a second kind, after the patches the Game of Life has. */
const ANT_KIND = ["kinds", 1] as const;

describe("a reporter that gives a mote or a list", () => {
  const PLOT = { k: "local", name: "plot" };
  const AROUND = { k: "neighbours", of: PLOT };
  const cell = (t: "mote" | "motes"): unknown => ({ kind: "cell", t });
  const reporter = (gives: unknown, e: unknown): unknown => ({
    body: [],
    e,
    gives,
    id: "found",
    params: [{ kind: "cell", name: "plot", t: "mote" }],
    t: "reporter",
  });
  const CALL = { args: [ME], k: "call", name: "found" };
  const checked = (gives: unknown, e: unknown, ...steps: readonly unknown[]) =>
    findings([
      { path: FIRST_ROUTINE, value: reporter(gives, e) },
      { path: ["kinds", 1], value: { fields: [], id: "ant", patch: false } },
      ...steps.map((value, index) => ({ path: [...RULE_BODY, 2 + index], value })),
    ]).map(({ path, rule }) => ({ path, rule }));

  it("is read as what it gives", () => {
    const crowd = { field: "alive", k: "sum", kind: "cell", list: CALL };
    const read = { field: "alive", k: "of", mote: CALL };
    expect(checked(cell("motes"), AROUND, { k: "let", name: "crowd", value: crowd })).toEqual([]);
    expect(
      checked(cell("mote"), { k: "pick", list: AROUND }, { k: "let", name: "held", value: read }),
    ).toEqual([]);
    const numbers = { items: [1, 2], k: "numbers" };
    const length = { k: "length", list: CALL };
    expect(checked("numbers", numbers, { k: "let", name: "count_of", value: length })).toEqual([]);
  });

  it("gives what it says, of the kind it names", () => {
    const at = ["routines", 0, "e"];
    expect(checked(cell("mote"), AROUND)).toEqual([{ path: at, rule: "type-mismatch" }]);
    expect(checked("numbers", AROUND)).toEqual([{ path: at, rule: "type-mismatch" }]);
    expect(checked({ kind: "ant", t: "motes" }, AROUND)).toEqual([
      { path: at, rule: "kind-mismatch" },
    ]);
    expect(checked({ kind: "ghost", t: "mote" }, PLOT)).toContainEqual({
      path: ["routines", 0, "gives", "kind"],
      rule: "unknown-kind",
    });
  });

  it("is refused where its value does not fit", () => {
    const bump = { k: "let", name: "crowd", value: { a: CALL, b: 1, k: "arith", op: "+" } };
    expect(checked(cell("mote"), PLOT, bump)).toEqual([
      { path: [...RULE_BODY, 2, "value", "a"], rule: "type-mismatch" },
    ]);
  });

  it("gives a mote a synchronous rule may not write, since the mote may be any", () => {
    const write = { field: "alive", k: "set", mote: CALL, value: 1 };
    expect(checked(cell("mote"), PLOT, write)).toEqual([
      { path: [...RULE_BODY, 2, "mote"], rule: "sequential-only" },
    ]);
  });

  it("takes a list of motes of its parameter's kind", () => {
    const plots = {
      body: [],
      e: { k: "length", list: { k: "local", name: "plots" } },
      gives: "number",
      id: "found",
      params: [{ kind: "cell", name: "plots", t: "motes" }],
      t: "reporter",
    };
    const given = (list: unknown): readonly string[] =>
      findings([
        { path: FIRST_ROUTINE, value: plots },
        { path: ["kinds", 1], value: { fields: [], id: "ant", patch: false } },
        {
          path: [...RULE_BODY, 2],
          value: { k: "let", name: "count_of", value: { args: [list], k: "call", name: "found" } },
        },
      ]).map(({ rule }) => rule);
    expect(given({ k: "neighbours", of: ME })).toEqual([]);
    expect(given({ k: "motes", kind: "ant" })).toEqual(["kind-mismatch"]);
    expect(given(ME)).toEqual(["type-mismatch"]);
    expect(given({ items: [], k: "numbers" })).toEqual(["type-mismatch"]);
  });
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
        { path: ANT_KIND, value: agent },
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
