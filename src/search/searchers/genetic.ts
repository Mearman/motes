import { createGenerationalSearcher } from "../generation.ts";
import type { GenerationState, Individual } from "../generation.ts";
import { at, range } from "../internal.ts";
import { parameterNames } from "../parameter.ts";
import type { Searcher, SearcherContext } from "../searcher.ts";
import { polynomialMutation, simulatedBinaryCrossover } from "../variation.ts";

export interface GeneticOptions extends SearcherContext {
  /** Individuals per generation, at least two. Defaults to {@link DEFAULT_POPULATION_SIZE}. */
  readonly populationSize?: number;
  /** The best individuals carried unchanged into the next generation, fewer than the population. Defaults to one. */
  readonly eliteCount?: number;
  /** Individuals compared in each tournament. Defaults to two. */
  readonly tournamentSize?: number;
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
const DEFAULT_ELITE_COUNT = 1;
const DEFAULT_TOURNAMENT_SIZE = 2;
const DEFAULT_CROSSOVER_PROBABILITY = 0.9;
const DEFAULT_CROSSOVER_INDEX = 15;
const DEFAULT_MUTATION_INDEX = 20;

function objectiveOf(individual: Individual): number {
  return at(individual.objectives, 0);
}

/**
 * A real-coded genetic algorithm for one objective on the unit cube: tournament selection, simulated binary crossover, polynomial mutation and elitism, so the best objective in the population never worsens from one generation to the next.
 * @param options - The context and the algorithm's parameters.
 * @param restored - A value from `state()` to resume from.
 * @returns The searcher.
 * @throws RangeError when there is not exactly one objective or a parameter is out of range.
 */
export function createGeneticSearcher(
  options: GeneticOptions,
  restored?: unknown,
): Searcher<GenerationState> {
  if (options.objectiveCount !== 1) {
    throw new RangeError("the genetic algorithm optimises one objective; use NSGA-II for several");
  }
  const populationSize = options.populationSize ?? DEFAULT_POPULATION_SIZE;
  const eliteCount = options.eliteCount ?? DEFAULT_ELITE_COUNT;
  const tournamentSize = options.tournamentSize ?? DEFAULT_TOURNAMENT_SIZE;
  const crossoverProbability = options.crossoverProbability ?? DEFAULT_CROSSOVER_PROBABILITY;
  const crossoverIndex = options.crossoverIndex ?? DEFAULT_CROSSOVER_INDEX;
  const mutationIndex = options.mutationIndex ?? DEFAULT_MUTATION_INDEX;
  const mutationProbability =
    options.mutationProbability ?? 1 / parameterNames(options.space).length;
  if (!Number.isInteger(eliteCount) || eliteCount < 0 || eliteCount >= populationSize) {
    throw new RangeError("eliteCount must be an integer below the population size");
  }
  if (!Number.isInteger(tournamentSize) || tournamentSize < 1) {
    throw new RangeError("tournamentSize must be a positive integer");
  }
  const offspringCount = populationSize - eliteCount;

  return createGenerationalSearcher(
    {
      name: "genetic",
      space: options.space,
      seed: options.seed,
      objectiveCount: 1,
      populationSize,
      breed(population, rng) {
        const select = (): readonly number[] => {
          let winner = at(population, rng.nextInt(population.length));
          for (let k = 1; k < tournamentSize; k++) {
            const rival = at(population, rng.nextInt(population.length));
            if (objectiveOf(rival) < objectiveOf(winner)) {
              winner = rival;
            }
          }

          return winner.point;
        };
        const children: number[][] = [];
        while (children.length < offspringCount) {
          const [a, b] = simulatedBinaryCrossover(rng, select(), select(), {
            index: crossoverIndex,
            probability: crossoverProbability,
          });
          children.push(
            polynomialMutation(rng, a, mutationIndex, mutationProbability),
            polynomialMutation(rng, b, mutationIndex, mutationProbability),
          );
        }

        return children.slice(0, offspringCount);
      },
      survive(population, offspring) {
        const elites = range(population.length)
          .toSorted(
            (x, y) => objectiveOf(at(population, x)) - objectiveOf(at(population, y)) || x - y,
          )
          .slice(0, eliteCount)
          .map((index) => at(population, index));

        return [...elites, ...offspring];
      },
    },
    restored,
  );
}
