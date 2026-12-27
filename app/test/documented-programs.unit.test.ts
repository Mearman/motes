import { describe, expect, it } from "vitest";
import { runsOnStage } from "../src/runtime/code-language.ts";
import { loadProgram } from "../src/runtime/printed-model.ts";
import { documentedPrograms } from "../../test/support/documented-programs.ts";

const SEED = 3;

/** The programs a reader can paste into "My models" to run: those written with the model API. */
const PASTED = documentedPrograms("ts").filter(({ code }) => runsOnStage(code));

describe("a TypeScript model the documentation shows", () => {
  it("is on more than one page, so the checks below hold of something", () => {
    expect(PASTED.length).toBeGreaterThan(1);
  });

  it.each(PASTED)("runs in the app as pasted: $at", async ({ code }) => {
    const { build } = await loadProgram(code);
    using world = build(SEED);
    world.step(1);
    expect(world.tick).toBe(1);
  });
});
