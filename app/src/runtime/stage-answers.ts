import type { WorkerRequest } from "@mearman/motes/web";

/** What the page has asked its runner for and waits to be answered by key, since the runner answers each request in its own time. */
export interface StageAnswers<Answer extends { readonly key: number }> {
  /**
   * Asks the runner.
   * @param requestOf - The request, given the key its answer will carry.
   * @returns The answer. Rejects when the runner cannot be asked, or stops having the world asked about before it answers.
   */
  readonly ask: (requestOf: (key: number) => WorkerRequest) => Promise<Answer>;
  /**
   * Takes an answer of the runner; one nothing waits for any longer is left alone.
   * @param answer - The answer.
   */
  readonly received: (answer: Answer) => void;
  /**
   * Fails everything still waited for, since the world it was asked about is gone.
   * @param reason - Why, as the page tells the user.
   */
  readonly cancel: (reason: string) => void;
}

/** What waits for an answer. */
interface Waiting<Answer> {
  readonly resolve: (answer: Answer) => void;
  readonly reject: (error: Error) => void;
}

/**
 * Matches the runner's answers of one type with what asked for them.
 * @param send - Sends the runner a request, and says whether it can answer it.
 * @param unasked - What a request the runner cannot answer fails with.
 * @returns The answers.
 */
export function createStageAnswers<Answer extends { readonly key: number }>(
  send: (request: WorkerRequest) => boolean,
  unasked: string,
): StageAnswers<Answer> {
  const waiting = new Map<number, Waiting<Answer>>();
  let numbered = 0;

  return {
    ask: async (requestOf) =>
      new Promise((resolve, reject) => {
        numbered += 1;
        waiting.set(numbered, { reject, resolve });
        if (!send(requestOf(numbered))) {
          waiting.delete(numbered);
          reject(new Error(unasked));
        }
      }),
    cancel: (reason) => {
      const ended = [...waiting.values()];
      waiting.clear();
      for (const { reject } of ended) {
        reject(new Error(reason));
      }
    },
    received: (answer) => {
      const asked = waiting.get(answer.key);
      waiting.delete(answer.key);
      asked?.resolve(answer);
    },
  };
}
