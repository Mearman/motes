import { MAX_LOOP_PRODUCT } from "@mearman/motes/document";
import type { WorkerRequest, WorkerResponse } from "@mearman/motes/web";
import type { CodeLanguage } from "../document-editor/controller.ts";

/** The microseconds one step of a tick's work takes on an idle machine: a mote a rule visits, a pass of a loop or an element of a list, each through the engine and the printed program. */
const STEP_MICROSECONDS = 1;
/** How many times slower a page may run than on an idle machine: it shares its machine with other pages and engines, as the browser checks of CI do. */
const SHARED_MACHINE_SLOWDOWN = 10;
const MICROSECONDS_PER_SECOND = 1_000_000;
const MILLISECONDS_PER_SECOND = 1000;
/** The ticks a second of a playing run is drawn in frames of: the runner draws at most this many frames a second and computes several ticks per frame above it. */
const FRAMES_PER_SECOND = 60;

/**
 * How long the page waits for the runner to finish one tick before it gives up on the model.
 *
 * The work budget of a tick (`TICK_WORK_BUDGET`, which the validator's `MAX_LOOP_PRODUCT` equals) ends a tick that does too many steps, so a tick the budget allows is at most that many steps. At the most one step takes on an idle machine, slowed as far as a shared machine slows it, that is the whole budget in microseconds, rounded up to a whole second. A tick that outlasts it is doing work the budget cannot count (native code the engine runs, such as the noise functions with a huge number of octaves, or the copy of an ever longer list), not steps, so the page stops waiting. This is a safety net for the user and no part of the determinism contract: no digest depends on it.
 */
export const TICK_WATCHDOG_MS =
  Math.ceil(
    (MAX_LOOP_PRODUCT * STEP_MICROSECONDS * SHARED_MACHINE_SLOWDOWN) / MICROSECONDS_PER_SECOND,
  ) * MILLISECONDS_PER_SECOND;

/** How many times longer the page waits for a tick of a model written in Python: a step passes through the Python interpreter, which is itself WebAssembly. */
const PYTHON_SLOWDOWN = 3;

/**
 * How long the page waits for one tick, for a model of a language.
 * @param language - The language the runner's models are written in.
 * @returns The wait in milliseconds.
 */
export function tickWatchdogMs(language: CodeLanguage): number {
  return language === "python" ? TICK_WATCHDOG_MS * PYTHON_SLOWDOWN : TICK_WATCHDOG_MS;
}

/**
 * How many ticks a request makes the runner compute before it answers, which its wait is multiplied by: a build computes up to the tick it opens at (and builds the world, which counts as one more), a seek at most the tick it goes to, and a frame of a playing run as many as the speed asks for in a frame.
 * @param request - The request.
 * @returns At least 1.
 */
function ticksOf(request: WorkerRequest): number {
  if (request.type === "init" || request.type === "seek") {
    return request.tick + 1;
  }

  return request.type === "play"
    ? Math.max(1, Math.round(request.ticksPerSecond / FRAMES_PER_SECOND))
    : 1;
}

/** What the page tells the user when the watchdog stops the runner. */
export const TICK_STALLED_MESSAGE =
  "The model did not finish a tick, so the page stopped it. A loop, a list or a size in the model is probably too large: edit the model to run it again.";

/** What the page tells the user when the runner's worker cannot start or dies: its script failed to load or threw, so no request will ever be answered and the watchdog's wait would only delay saying so. */
export const RUNNER_FAILED_MESSAGE =
  "The model runner failed to start, so the page cannot run the model. Reload the page to try again.";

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
  /** The wait of each frame while playing: the ticks of a frame, set by the play request. */
  let frameTicks = 1;
  const disarm = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  const arm = (ticks: number): void => {
    disarm();
    timer = setTimeout(() => {
      timer = undefined;
      stalled = true;
      playing = false;
      onStall();
    }, delay * ticks);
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
        arm(frameTicks);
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
        frameTicks = ticksOf(request);
      }
      if (request.type === "pause") {
        playing = false;
      }
      arm(ticksOf(request));
    },
  };
}
