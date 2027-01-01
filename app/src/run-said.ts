/** A run to a tick, as far as a reader has been told of it. */
export interface RunSaid {
  readonly target: number;
  /** The tick the run ended at, or null when it ended before any tick was drawn. Absent while it goes on. */
  readonly ended?: number | null;
}

/**
 * Follows a run to a tick from one render to the next.
 * @param run - What has been told so far.
 * @param seeking - The run under way, or undefined.
 * @param tick - The tick drawn, or undefined before the first frame.
 * @returns The run as it now stands, which is `run` itself when nothing changed.
 */
export function advanceRun(
  run: RunSaid | undefined,
  seeking: { readonly target: number } | undefined,
  tick: number | undefined,
): RunSaid | undefined {
  if (seeking !== undefined) {
    return run?.target !== seeking.target || run.ended !== undefined
      ? { target: seeking.target }
      : run;
  }
  if (run !== undefined && run.ended === undefined) {
    // A run that fails before the first frame ends with no tick drawn, and the page says so as well as the alert does.
    return { ended: tick ?? null, target: run.target };
  }

  return run;
}

/**
 * What a screen reader is told of a run: that it is under way and, once, how it ended.
 * @param run - The run, or undefined before any.
 * @returns The words, empty before any run.
 */
export function runWords(run: RunSaid | undefined): string {
  if (run === undefined) {
    return "";
  }
  if (run.ended === undefined) {
    return `Running to tick ${run.target.toLocaleString("en-GB")}.`;
  }
  if (run.ended === null) {
    return "The run stopped before any tick was drawn.";
  }

  return `${run.ended === run.target ? "Reached" : "Stopped at"} tick ${run.ended.toLocaleString("en-GB")}.`;
}
