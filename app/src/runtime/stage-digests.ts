import type { DigestResponse, WorkerRequest } from "@mearman/motes/web";
import { createStageAnswers } from "./stage-answers.ts";
import type { StageAnswers } from "./stage-answers.ts";

/** The digests of the stage's world the page has asked its runner for. */
export interface StageDigests extends Pick<StageAnswers<DigestResponse>, "cancel" | "received"> {
  /**
   * Asks for the digest of the stage's world at a tick, which leaves the stage where it is.
   * @param tick - The tick.
   * @returns The digest. Rejects when the stage has no world, or stops having the one asked about before it answers.
   */
  readonly at: (tick: number) => Promise<string>;
}

/** What the page says of a stage that has no world to read. */
export const NO_STAGE_WORLD = "The stage has no world to read.";
/** What the page says of a question the stage's next build ended. */
export const STAGE_REBUILT = "The model on the stage was built again meanwhile. Try again.";

/**
 * Matches the runner's digests with what asked for them.
 * @param send - Sends the runner a request, and says whether it can answer it.
 * @returns The digests.
 */
export function createStageDigests(send: (request: WorkerRequest) => boolean): StageDigests {
  const { ask, cancel, received } = createStageAnswers<DigestResponse>(send, NO_STAGE_WORLD);

  return {
    at: async (tick) => {
      const { digest } = await ask((key) => ({ key, tick, type: "digest" }));
      if (digest === undefined) {
        throw new Error(NO_STAGE_WORLD);
      }

      return digest;
    },
    cancel,
    received,
  };
}
