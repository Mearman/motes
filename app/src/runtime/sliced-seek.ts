import type { TimeTravel, WorkerResponse } from "@mearman/motes/web";

/** The milliseconds of ticks a move to another tick computes before it says how far it has got and yields, so the page shows the progress of a long one and a pause stops it. It bounds how long a pause waits and decides no state: every tick is computed the same way however the move is cut. */
const SEEK_SLICE_MS = 100;

/** What a move to a tick needs of the runner it moves. */
export interface SlicedSeekHost {
  /** Sends a response to the page. */
  readonly emit: (response: WorkerResponse) => void;
  /** The clock a move is cut into slices by, in milliseconds. */
  readonly now: () => number;
  /** The run on the stage. */
  readonly run: () => TimeTravel;
  /** Computes ticks of the run, and says false when one failed, which it has then answered. */
  readonly compute: (ticks: (run: TimeTravel) => void) => boolean;
  /** Draws the run where the move arrived. */
  readonly arrived: () => void;
  /** Answers an error thrown in a slice run outside a request's handler. */
  readonly failed: (error: unknown) => void;
}

/** The moves to a tick of one runner, of which at most one is under way. */
export interface SlicedSeek {
  /**
   * Moves the run to a tick and draws it there, or at the last whole tick on the way when one fails. A move that outlasts a slice says how far it has got and goes on in a task of its own. The caller abandons the move under way first.
   * @param target - The tick.
   * @returns Settles once the run arrives, fails or is abandoned; `undefined` for a move already over.
   */
  readonly to: (target: number) => Promise<void> | undefined;
  /** Ends the move under way where it is, and settles its promise. Does nothing when none is. */
  readonly abandon: () => void;
  /** Whether a move has yielded and not yet arrived. */
  readonly underWay: () => boolean;
}

/**
 * The moves to a tick of a runner, computed in slices so that requests are answered between them.
 * @param host - What the moves need of the runner.
 * @returns The moves.
 */
export function createSlicedSeek(host: SlicedSeekHost): SlicedSeek {
  /** The next slice of the move under way, and what settles its promise. */
  let pending:
    { readonly timer: ReturnType<typeof setTimeout>; readonly settle: () => void } | undefined;

  /**
   * Computes the ticks of one slice.
   * @param target - The tick moved to.
   * @returns Whether the move goes on.
   */
  const advance = (target: number): boolean => {
    const from = host.now();
    const computed = host.compute((run) => {
      // The nearest snapshot at or before the target is loaded at once; only the ticks after it are computed a slice at a time.
      const nearest = Math.max(...run.snapshotTicks.filter((tick) => tick <= target));
      if (run.tick > target || run.tick < nearest) {
        run.seek(nearest);
      }
      while (run.tick < target) {
        run.step();
        if (host.now() - from >= SEEK_SLICE_MS) {
          break;
        }
      }
    });
    if (!computed) {
      return false;
    }
    const { tick } = host.run();
    if (tick === target) {
      host.arrived();

      return false;
    }
    host.emit({ target, tick, type: "seeking" });

    return true;
  };

  const schedule = (target: number, settle: () => void): void => {
    pending = {
      settle,
      timer: setTimeout(() => {
        try {
          if (advance(target)) {
            schedule(target, settle);

            return;
          }
        } catch (error) {
          host.failed(error);
        }
        pending = undefined;
        settle();
      }, 0),
    };
  };

  return {
    abandon: () => {
      if (pending !== undefined) {
        clearTimeout(pending.timer);
        const { settle } = pending;
        pending = undefined;
        settle();
      }
    },
    to: (target): Promise<void> | undefined => {
      if (!advance(target)) {
        return undefined;
      }

      return new Promise<void>((resolve) => {
        schedule(target, resolve);
      });
    },
    underWay: () => pending !== undefined,
  };
}
