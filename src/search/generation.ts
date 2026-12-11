import { createRng, createRngFromState } from "../core/rng.ts";
import type { Rng, RngState } from "../core/rng.ts";
import {
  at,
  expectArray,
  expectCount,
  expectNumberArray,
  expectRecord,
  expectRngState,
  field,
  mixSeed,
  range,
  SEARCHER_STREAM,
} from "./internal.ts";
import { decodeUnit, parameterNames, validateSpace } from "./parameter.ts";
import type { Candidate, ParameterSpace } from "./parameter.ts";
import type { Evaluation, Searcher } from "./searcher.ts";

/** A member of a population: its genes in the unit cube and its oriented objective values. */
export interface Individual {
  readonly point: readonly number[];
  readonly objectives: readonly number[];
}

/**
 * Everything a generational searcher holds, as plain JSON. The `plan` is the offspring of the current generation as unit-cube points, issued in order from `issued`; `offspring` holds the evaluated ones (null until told). Candidate ids run consecutively, so the id of `plan[k]` is `planStart + k`.
 */
export interface GenerationState {
  readonly rng: RngState;
  readonly generation: number;
  readonly population: readonly Individual[];
  readonly plan: readonly (readonly number[])[];
  readonly planStart: number;
  readonly issued: number;
  readonly offspring: readonly (Individual | null)[];
}

/** What distinguishes one generational algorithm from another. */
export interface GenerationRules {
  readonly name: string;
  readonly space: ParameterSpace;
  readonly seed: number;
  readonly objectiveCount: number;
  /** The size of the first generation, drawn uniformly at random. */
  readonly populationSize: number;
  /** Chooses the next generation's offspring (unit-cube points) from the current population. */
  readonly breed: (population: readonly Individual[], rng: Readonly<Rng>) => number[][];
  /** Chooses the next population from the old one and its evaluated offspring. */
  readonly survive: (
    population: readonly Individual[],
    offspring: readonly Individual[],
  ) => Individual[];
}

function readIndividual(value: unknown, dimensions: number, objectiveCount: number): Individual {
  const record = expectRecord(value, "an individual");
  const point = expectNumberArray(field(record, "point"), "an individual's point");
  const objectives = expectNumberArray(field(record, "objectives"), "an individual's objectives");
  if (point.length !== dimensions || objectives.length !== objectiveCount) {
    throw new RangeError("an individual does not fit the space and objectives");
  }

  return { point, objectives };
}

function readState(value: unknown, dimensions: number, objectiveCount: number): GenerationState {
  const record = expectRecord(value, "the generational state");
  const population = expectArray(field(record, "population"), "population").map((entry) =>
    readIndividual(entry, dimensions, objectiveCount),
  );
  const plan = expectArray(field(record, "plan"), "plan").map((entry) => {
    const point = expectNumberArray(entry, "a planned point");
    if (point.length !== dimensions) {
      throw new RangeError("a planned point does not fit the space");
    }

    return point;
  });
  const offspring = expectArray(field(record, "offspring"), "offspring").map((entry) =>
    entry === null ? null : readIndividual(entry, dimensions, objectiveCount),
  );
  const issued = expectCount(field(record, "issued"), "issued");
  if (offspring.length !== plan.length || issued > plan.length) {
    throw new RangeError("the plan, its issue count and its results disagree");
  }

  return {
    rng: expectRngState(field(record, "rng"), "rng"),
    generation: expectCount(field(record, "generation"), "generation"),
    population,
    plan,
    planStart: expectCount(field(record, "planStart"), "planStart"),
    issued,
    offspring,
  };
}

/**
 * Builds a searcher that evolves a population in generations: the first generation is random, each later one is bred from the population by `breed` and merged back by `survive` once every offspring is evaluated. It offers no candidates while it waits for results.
 * @param rules - The algorithm.
 * @param restored - A value from `state()` to resume from.
 * @returns The searcher, whose `state()` is a {@link GenerationState}.
 * @throws RangeError when the space or population size is invalid or `restored` does not fit.
 */
export function createGenerationalSearcher(
  rules: GenerationRules,
  restored?: unknown,
): Searcher<GenerationState> {
  validateSpace(rules.space);
  if (!Number.isInteger(rules.populationSize) || rules.populationSize < 2) {
    throw new RangeError("the population needs at least two individuals");
  }
  const dimensions = parameterNames(rules.space).length;
  let rng = createRng(mixSeed(rules.seed, SEARCHER_STREAM));
  let generation = 0;
  let population: Individual[] = [];
  let plan: (readonly number[])[] = Array.from({ length: rules.populationSize }, () =>
    Array.from({ length: dimensions }, () => rng.nextFloat()),
  );
  let planStart = 0;
  let issued = 0;
  let offspring: (Individual | null)[] = plan.map(() => null);
  if (restored !== undefined) {
    const state = readState(restored, dimensions, rules.objectiveCount);
    rng = createRngFromState(state.rng);
    ({ generation, planStart, issued } = state);
    population = [...state.population];
    plan = [...state.plan];
    offspring = [...state.offspring];
  }

  function advance(): void {
    const evaluated = offspring.filter((entry): entry is Individual => entry !== null);
    population =
      generation === 0 && population.length === 0
        ? evaluated
        : rules.survive(population, evaluated);
    generation += 1;
    planStart += plan.length;
    plan = rules.breed(population, rng);
    issued = 0;
    offspring = plan.map(() => null);
  }

  return {
    name: rules.name,
    ask(count: number): Candidate[] {
      const take = Math.min(count, plan.length - issued);
      const candidates = range(take).map((k) => ({
        id: planStart + issued + k,
        values: decodeUnit(rules.space, at(plan, issued + k)),
      }));
      issued += take;

      return candidates;
    },
    tell(results: readonly Evaluation[]): void {
      for (const result of results) {
        const index = result.candidate.id - planStart;
        if (index < 0 || index >= issued || offspring[index] !== null) {
          throw new RangeError(`candidate ${String(result.candidate.id)} is not awaiting a result`);
        }
        if (result.objectives.length !== rules.objectiveCount) {
          throw new RangeError(`expected ${String(rules.objectiveCount)} objectives`);
        }
        offspring[index] = { point: at(plan, index), objectives: [...result.objectives] };
      }
      if (offspring.every((entry) => entry !== null)) {
        advance();
      }
    },
    state: () => ({ rng: rng.state(), generation, population, plan, planStart, issued, offspring }),
  };
}
