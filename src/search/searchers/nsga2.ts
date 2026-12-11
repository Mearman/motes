import { createGenerationalSearcher } from "../generation.ts";
import type { GenerationState, Individual } from "../generation.ts";
import { at, range } from "../internal.ts";
import { parameterNames } from "../parameter.ts";
import { crowdingDistance, nonDominatedSort } from "../pareto.ts";
import type { Searcher, SearcherContext } from "../searcher.ts";
import { polynomialMutation, simulatedBinaryCrossover } from "../variation.ts";

export interface Nsga2Options extends SearcherContext {
  /** Individuals per generation, at least two. Defaults to {@link DEFAULT_POPULATION_SIZE}. */
  readonly populationSize?: number;
  /** The probability that a pair of parents cross. Defaults to 0.9. */
  readonly crossoverProbability?: number;
  /** The distribution index of simulated binary crossover. Defaults to 15. */
  readonly crossoverIndex?: number;
  /** The probability that a gene mutates. Defaults to one over the number of parameters. */
  readonly mutationProbability?: number;
  /** The distribution index of polynomial mutation. Defaults to 20. */
  readonly mutationIndex?: number;
}

export const DEFAULT_POPULATION_SIZE = 40;
const DEFAULT_CROSSOVER_PROBABILITY = 0.9;
const DEFAULT_CROSSOVER_INDEX = 15;
const DEFAULT_MUTATION_INDEX = 20;

/** The front each individual lies on and its crowding distance within that front. */
function rankAndCrowding(population: readonly Individual[]): {
  rank: number[];
  crowding: number[];
} {
  const objectives = population.map((individual) => individual.objectives);
  const rank = population.map(() => 0);
  const crowding = population.map(() => 0);
  for (const [level, front] of nonDominatedSort(objectives).entries()) {
    for (const [position, distance] of crowdingDistance(objectives, front).entries()) {
      rank[at(front, position)] = level;
      crowding[at(front, position)] = distance;
    }
  }

  return { rank, crowding };
}

/**
 * NSGA-II (Deb et al.) for several objectives on the unit cube: parents are chosen by binary tournament on front rank and then crowding distance, children by simulated binary crossover and polynomial mutation, and the next generation is the best `populationSize` of parents and children by non-dominated front, the last front cut by crowding distance. The population converges to the Pareto front.
 * @param options - The context and the algorithm's parameters.
 * @param restored - A value from `state()` to resume from.
 * @returns The searcher.
 * @throws RangeError when a parameter is out of range.
 */
export function createNsga2Searcher(
  options: Nsga2Options,
  restored?: unknown,
): Searcher<GenerationState> {
  const populationSize = options.populationSize ?? DEFAULT_POPULATION_SIZE;
  const crossoverProbability = options.crossoverProbability ?? DEFAULT_CROSSOVER_PROBABILITY;
  const crossoverIndex = options.crossoverIndex ?? DEFAULT_CROSSOVER_INDEX;
  const mutationIndex = options.mutationIndex ?? DEFAULT_MUTATION_INDEX;
  const mutationProbability =
    options.mutationProbability ?? 1 / parameterNames(options.space).length;

  return createGenerationalSearcher(
    {
      name: "nsga2",
      space: options.space,
      seed: options.seed,
      objectiveCount: options.objectiveCount,
      populationSize,
      breed(population, rng) {
        const { rank, crowding } = rankAndCrowding(population);
        const select = (): readonly number[] => {
          const a = rng.nextInt(population.length);
          const b = rng.nextInt(population.length);
          const better =
            at(rank, a) !== at(rank, b)
              ? at(rank, a) < at(rank, b)
              : at(crowding, a) >= at(crowding, b);

          return at(population, better ? a : b).point;
        };
        const children: number[][] = [];
        while (children.length < populationSize) {
          const [a, b] = simulatedBinaryCrossover(rng, select(), select(), {
            index: crossoverIndex,
            probability: crossoverProbability,
          });
          children.push(
            polynomialMutation(rng, a, mutationIndex, mutationProbability),
            polynomialMutation(rng, b, mutationIndex, mutationProbability),
          );
        }

        return children.slice(0, populationSize);
      },
      survive(population, offspring) {
        const combined = [...population, ...offspring];
        const objectives = combined.map((individual) => individual.objectives);
        const chosen: number[] = [];
        for (const front of nonDominatedSort(objectives)) {
          const room = populationSize - chosen.length;
          if (room <= 0) {
            break;
          }
          if (front.length <= room) {
            chosen.push(...front);
          } else {
            const distance = crowdingDistance(objectives, front);
            chosen.push(
              ...range(front.length)
                .toSorted((x, y) => {
                  const dx = at(distance, x);
                  const dy = at(distance, y);

                  return dx === dy ? x - y : dx > dy ? -1 : 1;
                })
                .slice(0, room)
                .map((position) => at(front, position)),
            );
          }
        }

        return chosen.map((index) => at(combined, index));
      },
    },
    restored,
  );
}
