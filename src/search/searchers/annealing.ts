import { exp, pow } from "../../core/math.ts";
import { createRng, createRngFromState } from "../../core/rng.ts";
import type { RngState } from "../../core/rng.ts";
import {
  at,
  expectCount,
  expectNumber,
  expectNumberArray,
  expectRecord,
  expectRngState,
  field,
  mixSeed,
  SEARCHER_STREAM,
} from "../internal.ts";
import { decodeUnit, encodeUnit, parameterNames, validateSpace } from "../parameter.ts";
import type { Candidate } from "../parameter.ts";
import type { Evaluation, Searcher, SearcherContext } from "../searcher.ts";
import { clampUnit, gaussian } from "../variation.ts";

export interface AnnealingOptions extends SearcherContext {
  /** The temperature at the first accepted-or-rejected move, in the units of the objective. */
  readonly initialTemperature: number;
  /** The temperature the schedule cools to. It must be below the initial one and positive. */
  readonly finalTemperature: number;
  /** The number of moves over which the temperature falls geometrically from the initial to the final value; it stays there afterwards. */
  readonly coolingMoves: number;
  /** The standard deviation of a proposal's step in each coordinate of the unit cube. */
  readonly stepSize: number;
}

/** The state of the annealing searcher. `current` is null until the starting points have been evaluated. */
export interface AnnealingState {
  readonly rng: RngState;
  readonly nextId: number;
  readonly temperature: number;
  readonly current: { readonly point: readonly number[]; readonly objective: number } | null;
}

/**
 * Simulated annealing for one objective on the unit cube. The first candidates are uniform random points and the best of them is the start. Each later candidate is the current point plus a clamped Gaussian step of size `stepSize` in every coordinate; a move is accepted when it does not worsen the objective, or with probability exp(-delta / temperature) when it does, and the temperature falls geometrically after every move. When several candidates are asked for at once they are all proposed from the same current point and judged in id order.
 * @param options - The context and the schedule.
 * @param restored - A value from `state()` to resume from.
 * @returns The searcher.
 * @throws RangeError when there is not exactly one objective or the schedule is invalid.
 */
export function createAnnealingSearcher(
  options: AnnealingOptions,
  restored?: unknown,
): Searcher<AnnealingState> {
  validateSpace(options.space);
  if (options.objectiveCount !== 1) {
    throw new RangeError("annealing optimises one objective");
  }
  const { initialTemperature, finalTemperature, coolingMoves, stepSize } = options;
  if (!(finalTemperature > 0) || !(initialTemperature >= finalTemperature)) {
    throw new RangeError("temperatures must satisfy 0 < final <= initial");
  }
  if (!Number.isInteger(coolingMoves) || coolingMoves < 1 || !(stepSize > 0)) {
    throw new RangeError("coolingMoves must be a positive integer and stepSize positive");
  }
  const dimensions = parameterNames(options.space).length;
  const cooling = pow(finalTemperature / initialTemperature, 1 / coolingMoves);
  let rng = createRng(mixSeed(options.seed, SEARCHER_STREAM));
  let nextId = 0;
  let temperature = initialTemperature;
  let current: AnnealingState["current"] = null;
  if (restored !== undefined) {
    const record = expectRecord(restored, "the annealing state");
    rng = createRngFromState(expectRngState(field(record, "rng"), "rng"));
    nextId = expectCount(field(record, "nextId"), "nextId");
    temperature = expectNumber(field(record, "temperature"), "temperature");
    const held = field(record, "current");
    if (held !== null) {
      const heldRecord = expectRecord(held, "current");
      const point = expectNumberArray(field(heldRecord, "point"), "current point");
      if (point.length !== dimensions) {
        throw new RangeError("the restored point does not fit the space");
      }
      current = {
        point,
        objective: expectNumber(field(heldRecord, "objective"), "current objective"),
      };
    }
  }

  return {
    name: "annealing",
    ask(count: number): Candidate[] {
      return Array.from({ length: count }, () => {
        const point =
          current === null
            ? Array.from({ length: dimensions }, () => rng.nextFloat())
            : current.point.map((coordinate) => clampUnit(coordinate + stepSize * gaussian(rng)));

        return { id: nextId++, values: decodeUnit(options.space, point) };
      });
    },
    tell(results: readonly Evaluation[]): void {
      const starting = current === null;
      for (const result of results) {
        if (result.objectives.length !== 1) {
          throw new RangeError("annealing optimises one objective");
        }
        const objective = at(result.objectives, 0);
        const point = encodeUnit(options.space, result.candidate.values);
        if (starting) {
          if (current === null || objective < current.objective) {
            current = { point, objective };
          }
        } else if (current !== null) {
          const change = objective - current.objective;
          if (change <= 0 || rng.nextFloat() < exp(-change / temperature)) {
            current = { point, objective };
          }
          temperature = Math.max(finalTemperature, temperature * cooling);
        }
      }
    },
    state: () => ({ rng: rng.state(), nextId, temperature, current }),
  };
}
