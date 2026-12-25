import { createModelWorld } from "@mearman/motes-wasm";
import type { ShownCell } from "@mearman/motes-wasm";
import { parseTypeScript } from "@mearman/motes/document";
import type { MotesDocument } from "@mearman/motes/document";
import { fnv1a64 } from "@mearman/motes/web";
import { describe, expect, it } from "vitest";
import { templateOf } from "../../test/support/documents.ts";
import {
  FAILING_SIDE,
  FAILING_STEPS,
  failingModel,
  FAILS_AFTER,
} from "../../test/support/failing-models.ts";
import { MS_PER_TICK, msPerTick } from "../../test/support/model-costs.ts";
import { budgetFor } from "../../test/support/test-budget.ts";
import { loadPrintedModel, loadTracedProgram } from "../src/runtime/printed-model.ts";
import { MOST_STEPS, traceStep, valueText } from "../src/runtime/trace-step.ts";
import { rulesOf, tracedProgram } from "../src/runtime/traced-program.ts";
import type { TracedProgram } from "../src/runtime/traced-program.ts";

const SEED = 7;
/** The ticks each traced world runs: more than one, so a trace of what a world became is told apart too. */
const TICKS = 2;
/** How many times the cost of a tick a tick costs while every step of one rule is told. */
const TRACED_FACTOR = 3;
const PICKED = 5;
/** Where the statement that failed is from the end of the steps, its list being the last. */
const LAST_STATEMENT = -2;
/** A number that no sum of binary fractions gives. */
const TENTH = 0.1;

function documentOf(source: string): MotesDocument {
  const read = parseTypeScript(source);
  if (!read.ok) {
    throw new Error(read.diagnostics.map(({ reason }) => reason).join("\n"));
  }

  return read.document;
}

/** A small model in the block dialect whose rules read, loop, choose and call a routine. */
const HERDING = documentOf(
  [
    'import { cellIndex, model, u8 } from "@mearman/motes-wasm/model";',
    "",
    'const herding = model("herding");',
    'herding.torus([4, 4], "moore");',
    'const cell = herding.patches("cell", { grass: u8(0) });',
    "function doubled(value: number): number {",
    "  return value * 2;",
    "}",
    "herding.setup(0x1, () => {",
    "  for (const c of cell.all()) {",
    "    c.set(cell.grass, doubled(1));",
    "  }",
    "});",
    'herding.rule("idle", cell, "synchronous", (me) => {',
    "});",
    'herding.rule("grow", cell, "synchronous", (me) => {',
    "  let near = me.neighbours(); // those around",
    "  // how much is eaten",
    "  if (cellIndex(me) > 5 && me.grass > 1) {",
    "    me.set(cell.grass, 0);",
    "  } else {",
    "    me.set(cell.grass, doubled(me.grass));",
    "  }",
    "});",
    'herding.layer(cell.grass, "Grass", "binary", [0, 1]);',
    "export const build = herding.build;",
    "",
  ].join("\n"),
);

function ruleOf(document: MotesDocument, name: string): TracedProgram {
  const rule = rulesOf(document).find((one) => one.name === name);
  if (rule === undefined) {
    throw new Error(`there is no rule ${name}`);
  }

  return tracedProgram(document, rule.path);
}

/** The world a document builds, as the stage holds it at a tick. */
async function worldAt(
  document: MotesDocument,
  tick: number,
): Promise<Parameters<typeof traceStep>[1]> {
  const [rule] = rulesOf(document);
  if (rule === undefined) {
    throw new Error("the document has no rule");
  }
  const { build, listen } = await loadTracedProgram(tracedProgram(document, rule.path).program);
  listen({
    enter: () => undefined,
    exit: () => undefined,
    expression: () => undefined,
    fail: () => undefined,
    statement: () => undefined,
  });
  using world = build(SEED);
  world.run(tick);

  return { seed: SEED, snapshot: world.serialise(), values: world.values };
}

/** The library models that have a rule, as one that is computed whole by its setup has not. */
const RULED = Object.keys(MS_PER_TICK).filter((id) => rulesOf(templateOf(id)).length > 0);

const at = (cell: number): ShownCell => ({ cell, tier: 0 });
/** The cells of a picture that shows them from the last to the first, so a cell and its entry are told apart. */
const DRAWN = Array.from(
  { length: FAILING_SIDE ** 2 },
  (_, entry) => FAILING_SIDE ** 2 - 1 - entry,
);

describe("a traced program", () => {
  describe.each(RULED)("of %s", (id) => {
    const document = templateOf(id);
    const rules = rulesOf(document);
    it(
      "makes the world the untraced one does, whichever rule it tells of",
      { timeout: budgetFor((rules.length + 1) * TICKS, msPerTick(id) * TRACED_FACTOR) },
      async () => {
        using registered = createModelWorld(id, {}, SEED);
        registered.run(TICKS);
        const expected = fnv1a64(registered.serialise());
        await Promise.all(
          rules.map(async ({ name, path }) => {
            const { probes, program } = tracedProgram(document, path);
            const { build, listen } = await loadTracedProgram(program);
            let depth = 0;
            const told = new Set<number>();
            listen({
              enter: () => {
                depth += 1;
              },
              exit: () => {
                depth -= 1;
              },
              expression: (probe) => {
                told.add(probe);
              },
              fail: () => undefined,
              statement: (probe) => {
                told.add(probe);
              },
            });
            using traced = build(SEED);
            traced.run(TICKS);
            expect(fnv1a64(traced.serialise()), name).toBe(expected);
            expect(depth, name).toBe(0);
            expect(Math.max(-1, ...told), name).toBeLessThan(probes.length);
          }),
        );
      },
    );
  });

  it("tells of each statement it comes to and each value computed, in order, and of no other branch", async () => {
    const { probes, program } = ruleOf(HERDING, "grow");
    const world = await worldAt(HERDING, 0);
    const stepsAt = async (cell: number): Promise<readonly string[]> => {
      const trace = await traceStep(program, world, at(cell), DRAWN);
      if (trace.outcome !== "traced") {
        throw new Error(trace.reason);
      }
      expect(trace).toMatchObject({ omitted: 0, tick: 0, visited: 16 });
      expect(trace.visits.map(({ kind, slot }) => [kind, slot])).toEqual([["cell", cell]]);

      return (trace.visits[0]?.steps ?? []).map(({ probe, value }) => {
        const text = probes[probe]?.text ?? "";

        return value === undefined ? text : `${text} -> ${value}`;
      });
    };
    const neighbours =
      "me.neighbours() -> [cell 0, cell 1, cell 2, cell 4, cell 6, cell 8, cell 9, cell 10]";
    const first = [
      "let near = me.neighbours();",
      neighbours,
      "if (cellIndex(me) > 5 && me.grass > 1) {",
    ];
    await expect(stepsAt(PICKED)).resolves.toEqual([
      ...first,
      "cellIndex(me) -> 5",
      "cellIndex(me) > 5 -> false",
      "cellIndex(me) > 5 && me.grass > 1 -> false",
      "me.set(cell.grass, doubled(me.grass));",
      "me.grass -> 2",
      "value -> 2",
      "value * 2 -> 4",
      "doubled(me.grass) -> 4",
    ]);
    await expect(stepsAt(PICKED + 1)).resolves.toEqual([
      first[0],
      expect.stringContaining("me.neighbours()"),
      first[2],
      "cellIndex(me) -> 6",
      "cellIndex(me) > 5 -> true",
      "me.grass -> 2",
      "me.grass > 1 -> true",
      "cellIndex(me) > 5 && me.grass > 1 -> true",
      "me.set(cell.grass, 0);",
    ]);
  });

  it("tells of a rule with no steps that it visited", async () => {
    const { probes, program } = ruleOf(HERDING, "idle");
    expect(probes.filter(({ path }) => path[0] === "rules")).toEqual([]);
    await expect(
      traceStep(program, await worldAt(HERDING, 0), at(PICKED), DRAWN),
    ).resolves.toMatchObject({
      visits: [{ kind: "cell", slot: PICKED, steps: [] }],
    });
  });

  it("starts from the world's own tick and values, and tells what a failing tick did before it failed", async () => {
    const document = documentOf(failingModel("rule"));
    const { probes, program } = ruleOf(document, "graze");
    const trace = await traceStep(program, await worldAt(document, FAILS_AFTER), at(0), DRAWN);
    if (trace.outcome !== "traced") {
      throw new Error(trace.reason);
    }
    expect(trace.failure).toBe("pick needs a non-empty list");
    expect(trace.tick).toBe(FAILS_AFTER);
    const texts = trace.visits[0]?.steps.map(({ probe }) => probes[probe]?.text);
    expect(texts?.at(LAST_STATEMENT)).toBe(FAILING_STEPS.rule);
    expect(texts?.at(-1)).toBe("me.occupants(cow)");
  });

  it("names the cell the rule failed at, and the entry of the picture it is picked by, when another is followed", async () => {
    const document = documentOf(failingModel("rule"));
    const { program } = ruleOf(document, "graze");
    const world = await worldAt(document, FAILS_AFTER);
    await expect(traceStep(program, world, at(PICKED), DRAWN)).resolves.toMatchObject({
      failedAt: { kind: "cell", shown: { cell: 0, entry: DRAWN.indexOf(0) }, slot: 0 },
      failure: "pick needs a non-empty list",
      visits: [],
    });
    await expect(traceStep(program, world, at(PICKED), [PICKED])).resolves.toMatchObject({
      failedAt: { kind: "cell", slot: 0 },
    });
  });

  it("says which part of the model failed when it was not the rule followed", async () => {
    const document = documentOf(failingModel("rule"));
    const { program } = ruleOf(document, "grow");
    const trace = await traceStep(program, await worldAt(document, FAILS_AFTER), at(0), DRAWN);
    expect(trace).toMatchObject({
      failure: 'The rule "graze" failed: pick needs a non-empty list',
    });
    expect(trace).not.toHaveProperty("failedAt");
  });

  it("leaves out the steps past the most an answer holds, and counts them", async () => {
    /** The declaration and the loop, each a step. */
    const BEFORE_PASSES = 2;
    const long = documentOf(
      [
        'import { model, range, u8 } from "@mearman/motes-wasm/model";',
        "",
        'const long = model("long");',
        'long.torus([2, 2], "moore");',
        'const cell = long.patches("cell", { grass: u8(0) });',
        "long.setup(0x1, () => {",
        "});",
        'long.rule("count", cell, "synchronous", (me) => {',
        "  let sum = 0;",
        `  for (const i of range(${String(MOST_STEPS)})) {`,
        "    sum += 1;",
        "  }",
        "});",
        'long.layer(cell.grass, "Grass", "binary", [0, 1]);',
        "export const build = long.build;",
        "",
      ].join("\n"),
    );
    const { program } = ruleOf(long, "count");
    const trace = await traceStep(program, await worldAt(long, 0), at(1), DRAWN);
    if (trace.outcome !== "traced") {
      throw new Error(trace.reason);
    }
    const steps = trace.visits[0]?.steps ?? [];
    expect(steps).toHaveLength(MOST_STEPS);
    expect(steps.length + trace.omitted).toBe(MOST_STEPS + BEFORE_PASSES);
  });

  it("is refused when the program tells of nothing", async () => {
    const { program } = ruleOf(HERDING, "grow");
    const untold = program.slice(0, program.indexOf("let _probes;"));
    await expect(loadPrintedModel(untold)).resolves.toBeTypeOf("function");
    await expect(loadTracedProgram(untold)).rejects.toThrow("tells of no steps");
  });
});

describe("a traced value", () => {
  it("is written in full, a long list by its first entries and the number of the rest", () => {
    expect(
      [TENTH + 2 * TENTH, -0, true, [1, 2 + TENTH], [], Array.from({ length: 10 }, () => 0)].map(
        valueText,
      ),
    ).toEqual([
      "0.30000000000000004",
      "0",
      "true",
      "[1, 2.1]",
      "[]",
      "[0, 0, 0, 0, 0, 0, 0, 0, 2 more]",
    ]);
  });
});
