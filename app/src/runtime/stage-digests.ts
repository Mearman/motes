import type { DigestRequest, DigestResponse } from "@mearman/motes/web";

/** The digests of the stage's world the page has asked its runner for. */
export interface StageDigests {
  /**
   * Asks for the digest of the stage's world at a tick, which leaves the stage where it is.
   * @param tick - The tick.
   * @returns The digest. Rejects when the stage has no world, or stops having the one asked about before it answers.
   */
  readonly at: (tick: number) => Promise<string>;
  /**
   * Takes an answer of the runner; one nothing waits for any longer is left alone.
   * @param response - The answer.
   */
  readonly received: (response: DigestResponse) => void;
  /**
   * Fails every digest still waited for, since the world they are of is gone.
   * @param reason - Why, as the page tells the user.
   */
  readonly cancel: (reason: string) => void;
}

/** What waits for a digest. */
interface Waiting {
  readonly resolve: (digest: string) => void;
  readonly reject: (error: Error) => void;
}

/** What the page says of a stage that has no world to read. */
export const NO_STAGE_WORLD = "The stage has no world to compare with.";
/** What the page says of a check the stage's next build ended. */
export const STAGE_REBUILT =
  "The model on the stage was built again during the check. Check it again.";

/**
 * Matches the runner's digests with what asked for them.
 * @param send - Sends the runner a request, and says whether it can answer it.
 * @returns The digests.
 */
export function createStageDigests(send: (request: DigestRequest) => boolean): StageDigests {
  const waiting = new Map<number, Waiting>();
  let numbered = 0;

  return {
    at: async (tick) =>
      new Promise((resolve, reject) => {
        numbered += 1;
        waiting.set(numbered, { reject, resolve });
        if (!send({ key: numbered, tick, type: "digest" })) {
          waiting.delete(numbered);
          reject(new Error(NO_STAGE_WORLD));
        }
      }),
    cancel: (reason) => {
      const ended = [...waiting.values()];
      waiting.clear();
      for (const { reject } of ended) {
        reject(new Error(reason));
      }
    },
    received: ({ digest, key }) => {
      const asked = waiting.get(key);
      waiting.delete(key);
      if (digest === undefined) {
        asked?.reject(new Error(NO_STAGE_WORLD));
      } else {
        asked?.resolve(digest);
      }
    },
  };
}
