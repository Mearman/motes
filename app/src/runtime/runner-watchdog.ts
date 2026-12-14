import { MAX_LOOP_PRODUCT } from "@mearman/motes/document";
import type { WorkerRequest, WorkerResponse } from "@mearman/motes/web";

/** The most microseconds one step of a tick's work is allowed to take on the slowest engine the app runs in: a mote a rule visits, a pass of a loop or an element of a list, each through the engine and the printed program. */
const STEP_MICROSECONDS = 1;
const MICROSECONDS_PER_SECOND = 1_000_000;
const MILLISECONDS_PER_SECOND = 1000;

/**
 * How long the page waits for the runner's next answer before it gives up on the model.
 *
 * The work budget of a tick (`TICK_WORK_BUDGET`, which the validator's `MAX_LOOP_PRODUCT` equals) ends a tick that does too many steps, so a tick the budget allows is at most that many steps. At the most one step takes, that is the whole budget in microseconds, rounded up to a whole second. A tick that outlasts it is doing work the budget cannot count (native code the engine runs, such as the noise functions with a huge number of octaves), not steps, so the page stops waiting. This is a safety net for the user and no part of the determinism contract: no digest depends on it.
 */
export const TICK_WATCHDOG_MS =
  Math.ceil((MAX_LOOP_PRODUCT * STEP_MICROSECONDS) / MICROSECONDS_PER_SECOND) *
  MILLISECONDS_PER_SECOND;

/** What the page tells the user when the watchdog stops the runner. */
export const TICK_STALLED_MESSAGE =
  "The model did not finish a tick, so the page stopped it. A loop, a list or a size in the model is probably too large: edit the model to run it again.";

/** The page's watch over a runner: it tells when a request has gone unanswered for too long. */
export interface RunnerWatchdog {
  /**
   * Whether the runner can still be asked: once stopped it answers only a new build.
   * @param request - The request the page is about to send.
   * @returns False for a request a stopped runner cannot answer.
   */
  readonly accepts: (request: WorkerRequest) => boolean;
  /**
   * Notes a request the page sent, which the runner is now expected to answer.
   * @param request - The request.
   */
  readonly sent: (request: WorkerRequest) => void;
  /**
   * Notes an answer. While the system plays, the next frame is expected; otherwise nothing is.
   * @param response - The response.
   */
  readonly received: (response: WorkerResponse) => void;
  /** Stops watching, for a page that is going away. */
  readonly dispose: () => void;
}

/**
 * Watches a runner: every request sent must be answered, and while playing frames must keep coming, within `TICK_WATCHDOG_MS` of the last answer.
 * @param onStall - Called once when the runner has gone quiet for too long; the page ends the runner there and starts another.
 * @param delay - How long the runner may be quiet, in milliseconds.
 * @returns The watchdog.
 */
export function createRunnerWatchdog(
  onStall: () => void,
  delay: number = TICK_WATCHDOG_MS,
): RunnerWatchdog {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let playing = false;
  let stalled = false;
  const disarm = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  const arm = (): void => {
    disarm();
    timer = setTimeout(() => {
      timer = undefined;
      stalled = true;
      playing = false;
      onStall();
    }, delay);
  };

  return {
    accepts: (request) => !stalled || request.type === "init",
    dispose: disarm,
    received: (response) => {
      // The answer to a build comes in two parts, `ready` and then a frame at the starting tick, and the ticks to that tick are computed between them.
      if (response.type === "ready") {
        return;
      }
      if (response.type === "frame") {
        playing = response.playing;
      } else if (response.type === "error") {
        playing = false;
      }
      if (playing) {
        arm();
      } else {
        disarm();
      }
    },
    sent: (request) => {
      if (request.type === "init") {
        stalled = false;
      }
      if (request.type === "play") {
        playing = true;
      }
      if (request.type === "pause") {
        playing = false;
      }
      arm();
    },
  };
}
