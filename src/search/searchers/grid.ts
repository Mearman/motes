import { at, expectCount, expectRecord, field } from "../internal.ts";
import { decodeUnit, validateSpace } from "../parameter.ts";
import type { Candidate } from "../parameter.ts";
import type { Searcher, SearcherContext } from "../searcher.ts";

export interface GridOptions extends SearcherContext {
  /** The number of levels of every real and integer parameter, or the number for each named parameter. A real's levels are evenly spaced over its range, ends included (one level is the middle); an integer has at most one level per integer; a choice always has one level per choice. */
  readonly levels: number | Readonly<Record<string, number>>;
}

/** The state of the grid searcher: how many grid points have been issued. */
export interface GridState {
  readonly next: number;
}

const MIDDLE = 0.5;

function levelCount(name: string, spec: GridOptions["levels"]): number {
  const count = typeof spec === "number" ? spec : spec[name];
  if (count === undefined || !Number.isInteger(count) || count < 1) {
    throw new RangeError(`parameter ${name} needs a positive integer number of levels`);
  }

  return count;
}

function axis(count: number): number[] {
  return Array.from({ length: count }, (_, k) => (count === 1 ? MIDDLE : k / (count - 1)));
}

/**
 * A searcher that visits every point of a regular grid, the first parameter varying slowest and the last fastest. It is deterministic and ignores the seed and the results, and finishes after the last point.
 * @param options - The space and the levels.
 * @param restored - A value from `state()` to resume from.
 * @returns The searcher.
 * @throws RangeError when the space is invalid, a parameter has no valid level count or `restored` is not a grid state.
 */
export function createGridSearcher(
  options: GridOptions,
  restored?: unknown,
): Searcher & { state: () => GridState } {
  validateSpace(options.space);
  if (typeof options.levels !== "number") {
    const unknown = Object.keys(options.levels).filter((name) => !(name in options.space));
    if (unknown.length > 0) {
      throw new RangeError(`levels given for unknown parameters: ${unknown.join(", ")}`);
    }
  }
  const axes = Object.entries(options.space).map(([name, spec]) => {
    if (spec.kind === "choice") {
      return spec.choices.map((_, i) => (i + MIDDLE) / spec.choices.length);
    }
    const requested = levelCount(name, options.levels);

    return axis(spec.kind === "integer" ? Math.min(requested, spec.max - spec.min + 1) : requested);
  });
  const total = axes.reduce((product, levels) => product * levels.length, 1);
  let next = 0;
  if (restored !== undefined) {
    next = expectCount(field(expectRecord(restored, "the grid state"), "next"), "next");
    if (next > total) {
      throw new RangeError("the restored position is beyond the grid");
    }
  }

  return {
    name: "grid",
    ask(count: number): Candidate[] {
      const issued: Candidate[] = [];
      while (issued.length < count && next < total) {
        let remainder = next;
        const point: number[] = Array.from({ length: axes.length }, () => 0);
        for (let d = axes.length - 1; d >= 0; d--) {
          const levels = at(axes, d);
          point[d] = at(levels, remainder % levels.length);
          remainder = Math.floor(remainder / levels.length);
        }
        issued.push({ id: next, values: decodeUnit(options.space, point) });
        next += 1;
      }

      return issued;
    },
    tell(): void {
      // A grid is fixed in advance.
    },
    state: () => ({ next }),
  };
}
