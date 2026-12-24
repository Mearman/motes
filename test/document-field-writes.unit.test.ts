import { describe, expect, it } from "vitest";
import type { Step } from "./support/documents.ts";
import { findings } from "./support/life-findings.ts";
import type { Edit } from "./support/life-findings.ts";

const ME = { k: "me" };
const RULE_BODY = ["rules", 0, "body"] as const;
const FIRST_ROUTINE = ["routines", 0] as const;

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
