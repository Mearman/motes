import { describe, expect, it } from "vitest";
import { Pace, startBeats } from "../e2e/support/pace.ts";
import type { Beats } from "../e2e/support/pace.ts";
import { budgetFor } from "./support/test-budget.ts";

/** What a wait may take in these checks, in beats. */
const ALLOWED = 3;

/** What starting the thread and one beat of it cost on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_BEAT = 1_200;
/** The beats that pass before a wait allowed one is refused. */
const BEATS_TO_REFUSAL = 2;

/** Beats a check makes itself, so what a wait does depends only on how many have passed. */
class HandMadeBeats implements Beats {
  #count = 0;

  readonly #listeners = new Set<() => void>();

  count(): number {
    return this.#count;
  }

  subscribe(passed: () => void): () => void {
    this.#listeners.add(passed);

    return () => {
      this.#listeners.delete(passed);
    };
  }

  /**
   * Lets beats pass.
   * @param beats - How many.
   */
  pass(beats: number): void {
    for (let beat = 0; beat < beats; beat += 1) {
      this.#count += 1;
      for (const listener of this.#listeners) {
        listener();
      }
    }
  }

  /**
   * How many waits are listening.
   * @returns The count.
   */
  listening(): number {
    return this.#listeners.size;
  }
}

/**
 * Work that never ends, as a page that hangs gives.
 * @returns A promise that never settles.
 */
async function hang(): Promise<never> {
  return new Promise<never>(() => undefined);
}

describe("a wait bounded by beats", () => {
  it("passes when its work ends with the last beat it is allowed", async () => {
    const beats = new HandMadeBeats();
    const pace = new Pace(beats);
    const wait = pace.within("the work", ALLOWED, async () => {
      beats.pass(ALLOWED);

      return Promise.resolve("done");
    });
    await expect(wait).resolves.toBe("done");
    expect(pace.spent()).toEqual([{ allowed: ALLOWED, beats: ALLOWED, what: "the work" }]);
    expect(beats.listening()).toBe(0);
  });

  it("fails by name when its work hangs, one beat past what it is allowed", async () => {
    const beats = new HandMadeBeats();
    const wait = new Pace(beats).within("the work", ALLOWED, hang);
    beats.pass(ALLOWED + 1);
    await expect(wait).rejects.toThrow(`the work did not finish in ${String(ALLOWED)} beats`);
    expect(beats.listening()).toBe(0);
  });

  it("is not charged for the beats that passed before it began", async () => {
    const beats = new HandMadeBeats();
    beats.pass(ALLOWED + 1);
    const pace = new Pace(beats);
    await pace.within("the work", ALLOWED, async () => Promise.resolve());
    expect(pace.spent()).toEqual([{ allowed: ALLOWED, beats: 0, what: "the work" }]);
  });

  it("fails with the work's own error when the work fails first", async () => {
    const wait = new Pace(new HandMadeBeats()).within("the work", ALLOWED, async () =>
      Promise.reject(new Error("no such button")),
    );
    await expect(wait).rejects.toThrow("no such button");
  });
});

describe("the reference work", () => {
  it(
    "goes on beating while a wait hangs, so the wait ends",
    { timeout: budgetFor(BEATS_TO_REFUSAL, MS_PER_BEAT) },
    async () => {
      const beats = startBeats();
      try {
        await expect(new Pace(beats).within("the work", 1, hang)).rejects.toThrow(
          "the work did not finish",
        );
      } finally {
        await beats.stop();
      }
    },
  );

  it("fails the waits under way and the ones after when its thread fails, rather than leaving them with no bound", async () => {
    const beats = startBeats(new URL("data:text/javascript,throw new Error('no memory')"));
    try {
      const pace = new Pace(beats);
      await expect(pace.within("the work", ALLOWED, hang)).rejects.toThrow(
        "the reference work ended",
      );
      await expect(pace.within("the next work", ALLOWED, hang)).rejects.toThrow(
        "the reference work ended",
      );
    } finally {
      await beats.stop();
    }
  });
});
