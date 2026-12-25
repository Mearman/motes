import { describe, expect, it } from "vitest";
import { checkInPython } from "../src/runtime/python-check.ts";
import type { CheckedStage, PythonCheckResult } from "../src/runtime/python-check.ts";
import type { PythonDigestRequest, PythonDigestResult } from "../src/runtime/python.ts";
import { createStageDigests, NO_STAGE_WORLD, STAGE_REBUILT } from "../src/runtime/stage-digests.ts";
import type { StageDigests } from "../src/runtime/stage-digests.ts";
import type { DigestRequest } from "@mearman/motes/web";
import { budgetFor } from "../../test/support/test-budget.ts";

const SEED = 5;
const VALUES = { density: 0.5 };
const LAST = 100;
/** The most ticks a check of a run of {@link LAST} ticks compares: the last, then one for each halving of the ticks from before the first to it. */
const MOST_COMPARED = 1 + Math.ceil(Math.log2(LAST + 1));

/** What comparing two worlds that are told by their ticks alone costs a test on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_COMPARISON = 0.1;

/** A stage at a tick, whose world at each tick is told by the tick alone. */
function stageAt(tick: number): CheckedStage {
  return {
    digestAt: async (at) => Promise.resolve(`at ${String(at)}`),
    seed: SEED,
    tick,
    values: VALUES,
  };
}

/**
 * Checks a program whose world is the stage's before a tick and another from it on.
 * @param last - The stage's tick.
 * @param parts - The tick it parts at, or undefined for a program that never does.
 * @returns What the check finds and what it asked of Python.
 */
async function checked(
  last: number,
  parts: number | undefined,
): Promise<{
  readonly asked: readonly PythonDigestRequest[];
  readonly result: PythonCheckResult;
}> {
  const asked: PythonDigestRequest[] = [];
  const result = await checkInPython("code", stageAt(last), async (request) => {
    asked.push(request);
    const apart = parts !== undefined && request.tick >= parts;

    return Promise.resolve({
      digest: `${apart ? "python " : ""}at ${String(request.tick)}`,
      type: "digested",
    });
  });

  return { asked, result };
}

describe("a check of a Python program against the stage", () => {
  it("runs the program at the stage's seed, values and tick, once when they agree", async () => {
    const { asked, result } = await checked(LAST, undefined);
    expect(asked).toEqual([{ seed: SEED, source: "code", tick: LAST, values: VALUES }]);
    expect(result).toEqual({ digest: `at ${String(LAST)}`, tick: LAST, type: "identical" });
  });

  it(
    "finds the first tick they differ at, whichever it is, by halving",
    { timeout: budgetFor((LAST + 1) * MOST_COMPARED, MS_PER_COMPARISON) },
    async () => {
      await Promise.all(
        Array.from({ length: LAST + 1 }, async (_, parts) => {
          const { asked, result } = await checked(LAST, parts);
          expect(result).toEqual({
            python: `python at ${String(parts)}`,
            stage: `at ${String(parts)}`,
            tick: parts,
            type: "differs",
          });
          expect(asked.length).toBeLessThanOrEqual(MOST_COMPARED);
        }),
      );
    },
  );

  it("compares the world as built when the stage is at tick 0", async () => {
    await expect(checked(0, undefined)).resolves.toMatchObject({ result: { type: "identical" } });
    await expect(checked(0, 0)).resolves.toMatchObject({ result: { tick: 0, type: "differs" } });
  });

  it("gives the exception the program raised, with its line", async () => {
    const failure: PythonDigestResult = { line: 3, message: "ValueError: no", type: "failed" };
    await expect(
      checkInPython("code", stageAt(LAST), async () => Promise.resolve(failure)),
    ).resolves.toEqual(failure);
  });

  it("says why the stage gave no digest", async () => {
    const stage = {
      ...stageAt(LAST),
      digestAt: async (): Promise<string> => Promise.reject(new Error(STAGE_REBUILT)),
    };
    await expect(
      checkInPython("code", stage, async () => Promise.resolve({ digest: "", type: "digested" })),
    ).resolves.toEqual({ line: undefined, message: STAGE_REBUILT, type: "failed" });
  });
});

describe("the digests asked of the stage", () => {
  function asking(accepts = true): {
    readonly digests: StageDigests;
    readonly sent: readonly DigestRequest[];
  } {
    const sent: DigestRequest[] = [];
    const digests = createStageDigests((request) => {
      if (request.type !== "digest") {
        throw new Error(`a digest was asked for with a ${request.type} request`);
      }
      sent.push(request);

      return accepts;
    });

    return { digests, sent };
  }

  it("go to what asked for each, in whatever order they come", async () => {
    const { digests, sent } = asking();
    const both = Promise.all([digests.at(1), digests.at(2)]);
    expect(sent.map(({ tick }) => tick)).toEqual([1, 2]);
    for (const { key, tick } of sent.toReversed()) {
      digests.received({ digest: `at ${String(tick)}`, key, type: "digest" });
    }
    await expect(both).resolves.toEqual(["at 1", "at 2"]);
  });

  it("fail when the stage has no world or cannot be asked", async () => {
    const { digests, sent } = asking();
    const none = digests.at(1);
    digests.received({ digest: undefined, key: sent[0]?.key ?? Number.NaN, type: "digest" });
    await expect(none).rejects.toThrow(NO_STAGE_WORLD);
    await expect(asking(false).digests.at(1)).rejects.toThrow(NO_STAGE_WORLD);
  });

  it("fail when the stage is built again, and the old world's answer is not taken for the new one's", async () => {
    const { digests, sent } = asking();
    const old = digests.at(1);
    digests.cancel(STAGE_REBUILT);
    await expect(old).rejects.toThrow(STAGE_REBUILT);
    const again = digests.at(1);
    const [first, second] = sent;
    if (first === undefined || second === undefined) {
      throw new Error("the stage was not asked twice");
    }
    digests.received({ digest: "old", key: first.key, type: "digest" });
    digests.received({ digest: "new", key: second.key, type: "digest" });
    await expect(again).resolves.toBe("new");
  });
});
