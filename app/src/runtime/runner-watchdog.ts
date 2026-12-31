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

/** The longest delay a timer keeps: a longer one overflows a 32-bit number of milliseconds and fires at once. */
const LONGEST_TIMER_MS = 2_147_483_647;

/** What a trace takes of the runner: building a world, which counts as a tick, and one tick. */
const TRACED_TICKS = 2;

/**
 * How many ticks a request makes the runner compute before it next says anything, which its wait is multiplied by: a move to a tick that has reported how far it has got reports again within a tick of each slice, and until then a build computes up to the tick it opens at (and builds the world, which counts as one more), a seek or a digest at most the tick it goes to, a trace the world it builds and the one tick it computes there, and a frame of a playing run as many as the speed asks for in a frame.
 * @param request - The request.
 * @returns At least 1.
 */
function ticksOf(request: WorkerRequest): number {
  if (request.type === "digest" || request.type === "init" || request.type === "seek") {
    return request.tick + 1;
  }
  if (request.type === "trace") {
    return TRACED_TICKS;
  }

  return request.type === "play"
    ? Math.max(1, Math.round(request.ticksPerSecond / FRAMES_PER_SECOND))
    : 1;
}

/**
 * Whether a request moves the run to a tick it names, which the runner reports on as it goes.
 * @param request - The request.
 * @returns True for a build and a seek.
 */
function moves(request: WorkerRequest): boolean {
  return request.type === "init" || request.type === "seek";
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
   * @param id - The request's number, which its answer carries.
   * @param request - The request.
   */
  readonly sent: (id: number, request: WorkerRequest) => void;
  /**
   * Notes a response. Only a request's own `answered` ends the wait for it: any other response, whichever request it belongs to, only shows that the runner is alive.
   * @param response - The response.
   */
  readonly received: (response: WorkerResponse) => void;
  /** Waits for nothing until `release`, for a runner whose start may take longer than a tick; the requests sent meanwhile are still noted. */
  readonly hold: () => void;
  /** Starts the wait for the requests noted since `hold`. */
  readonly release: () => void;
  /** Stops watching and forgets every request, for a runner that is gone. */
  readonly dispose: () => void;
}

/**
 * Watches a runner: every request sent must be answered, and while playing frames must keep coming.
 *
 * The page cannot tell which unanswered request the runner is computing: it takes them in order, but a build's program loads outside its queue, so later requests can overtake the build. The wait is therefore as long as the longest of them may take, and starts again with each response. A build is no longer waited for once a later one is answered, since the runner then never starts it, even if its program never loads.
 * @param onStall - Called once when the runner has gone quiet for too long; the page ends the runner there and starts another.
 * @param delay - How long the runner may be quiet for each tick it is asked to compute, in milliseconds.
 * @returns The watchdog.
 */
export function createRunnerWatchdog(
  onStall: () => void,
  delay: number = TICK_WATCHDOG_MS,
): RunnerWatchdog {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let playing = false;
  let stalled = false;
  let held = false;
  /** The requests not answered yet, by their numbers. */
  const unanswered = new Map<number, WorkerRequest>();
  /** Whether the move to a tick under way reports how far it has got, so it is waited for a tick at a time. */
  let reporting = false;
  /** The wait of each frame while playing: the ticks of a frame, set by the play request. */
  let frameTicks = 1;
  const disarm = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  /**
   * The ticks of the longest request unanswered.
   * @returns 0 when every request is answered.
   */
  const longest = (): number =>
    Math.max(
      0,
      ...Array.from(unanswered.values(), (request) =>
        reporting && moves(request) ? 1 : ticksOf(request),
      ),
    );
  /** Starts the wait again: for the longest request unanswered, or else for the next frame of a playing run. */
  const wait = (): void => {
    disarm();
    const ticks = unanswered.size === 0 && playing ? frameTicks : longest();
    if (held || ticks === 0) {
      return;
    }
    timer = setTimeout(
      () => {
        timer = undefined;
        stalled = true;
        playing = false;
        unanswered.clear();
        onStall();
      },
      Math.min(delay * ticks, LONGEST_TIMER_MS),
    );
  };

  return {
    accepts: (request) => !stalled || request.type === "init",
    dispose: () => {
      disarm();
      playing = false;
      unanswered.clear();
    },
    hold: () => {
      held = true;
      disarm();
    },
    received: (response) => {
      if (response.type === "answered") {
        const request = unanswered.get(response.id);
        unanswered.delete(response.id);
        if (request?.type === "init") {
          for (const [id, { type }] of unanswered) {
            if (type === "init" && id < response.id) {
              unanswered.delete(id);
            }
          }
        }
      } else if (response.type === "seeking") {
        reporting = true;
      } else if (response.type === "frame") {
        reporting = false;
        playing = response.playing;
      } else if (response.type === "error") {
        playing = false;
      }
      wait();
    },
    release: () => {
      held = false;
      wait();
    },
    sent: (id, request) => {
      if (moves(request)) {
        reporting = false;
      }
      const awaited = longest();
      if (request.type === "init") {
        stalled = false;
      }
      if (request.type === "play") {
        frameTicks = ticksOf(request);
      }
      unanswered.set(id, request);
      // A request that takes no longer than those waited for leaves the wait as it is, so asking a hung runner for the same again and again never puts the end of the wait off.
      if (longest() > awaited) {
        wait();
      }
    },
  };
}
