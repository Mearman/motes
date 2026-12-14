/** The cells on a side of the widest square world a registered model offers. */
const LARGEST_SIDE = 256;

/** The passes the document format lets a loop make for each cell of the largest world, counting the constant counts and guards of loops nested in one another (`MAX_LOOP_PRODUCT` in `src/document/loop-bounds.ts`). */
const PASSES_PER_CELL = 256;

/**
 * The most steps of work one tick may do: 256 passes for each cell of the largest world, which is the most one nest of loops may make in a document, so a tick may do as much as one such nest. A step is a pass of a loop helper (`attempts`), an element `range` makes, an element a list helper scans, a mote a list of motes is made of, a call of a helper that copies a list with one change (`withAppended`, `withItemAt`, `takeFirst`), or a mote the engine's systems visit; the model API of each language and the engine count them against the same number (`TICK_WORK_BUDGET` in the member table). A copy is native work that one step stands for, so the budget does not count it by the element: a tick that copies ever longer lists is ended by the app's watchdog. A setup, a tick and a reading of the metrics each have a budget of their own.
 */
export const TICK_WORK_BUDGET = PASSES_PER_CELL * LARGEST_SIDE * LARGEST_SIDE;

/** The steps the running callbacks of one world have done in the setup, tick or metrics reading in progress. */
export class Work {
  #spent = 0;

  /** Starts a budget of its own: for the setup, each tick and each reading of the metrics. */
  reset(): void {
    this.#spent = 0;
  }

  /**
   * Counts steps against the budget.
   * @param steps - A non-negative whole number of steps.
   * @throws RangeError when the steps done in this tick pass `TICK_WORK_BUDGET`.
   */
  spend(steps: number): void {
    this.#spent += steps;
    if (this.#spent > TICK_WORK_BUDGET) {
      throw new RangeError(`a tick ran past its work budget of ${String(TICK_WORK_BUDGET)} steps`);
    }
  }
}

/**
 * The integers from 0 up to a count, as doubles, without counting any work: for the model API's own use, where the work is counted by what it is for.
 * @param count - A non-negative whole number.
 * @returns `[0, 1, ..., count - 1]`.
 */
export function indicesBelow(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index);
}
