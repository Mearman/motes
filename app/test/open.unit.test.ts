import { describe, expect, it } from "vitest";
import { encodeState, deflateCodec } from "@mearman/motes/web";
import { findModel } from "../src/catalogue.ts";
import { openRoute } from "../src/open.ts";
import { defaultState } from "../src/viewer-state.ts";

const life = findModel("life");
if (life === undefined) {
  throw new Error("the engine registers no life model");
}
const FUTURE_ENGINE = 99;
const LATER_TICK = 40;
const BAD_SIZE = -1;

async function run(
  state: Parameters<typeof encodeState>[0],
): Promise<Parameters<typeof openRoute>[0]> {
  return { kind: "run", state: await encodeState(state, deflateCodec) };
}

describe("opening a route", () => {
  it("opens a model at its defaults", async () => {
    const opened = await openRoute({ id: "life", kind: "model" });
    expect(opened).toEqual({ kind: "open", model: life, state: defaultState(life) });
  });

  it("opens a stored state", async () => {
    const state = { ...defaultState(life), tick: LATER_TICK };
    expect(await openRoute(await run(state))).toMatchObject({ kind: "open", state });
  });

  it("says what is wrong instead of failing", async () => {
    const problems = await Promise.all([
      openRoute({ id: "nope", kind: "model" }),
      openRoute(await run({ ...defaultState(life), model: { id: "nope", kind: "id" } })),
      openRoute(await run({ ...defaultState(life), engine: FUTURE_ENGINE })),
      openRoute({ kind: "run", state: "garbage" }),
      openRoute(await run({ ...defaultState(life), values: { size: BAD_SIZE } })),
      openRoute(await run({ ...defaultState(life), model: { kind: "source", source: "x" } })),
    ]);
    for (const opened of problems) {
      expect(opened.kind).toBe("problem");
    }
    const version = problems[2];
    expect(version.kind === "problem" ? version.message : "").toContain(
      `version ${String(FUTURE_ENGINE)}`,
    );
  });
});
