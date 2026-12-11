import type { Searcher, SearcherContext } from "../../src/search/searcher.ts";
import { createAnnealingSearcher } from "../../src/search/searchers/annealing.ts";
import { createBayesianSearcher } from "../../src/search/searchers/bayesian.ts";
import { createCmaesSearcher } from "../../src/search/searchers/cmaes.ts";
import { createGeneticSearcher } from "../../src/search/searchers/genetic.ts";
import { createGridSearcher } from "../../src/search/searchers/grid.ts";
import { createLatinHypercubeSearcher } from "../../src/search/searchers/latin-hypercube.ts";
import { createNsga2Searcher } from "../../src/search/searchers/nsga2.ts";
import { createRandomSearcher } from "../../src/search/searchers/random.ts";
import { createSobolSearcher } from "../../src/search/searchers/sobol.ts";

/** A searcher under test: how to build it, and optionally rebuild it from a saved state. */
export interface SearcherCase {
  readonly name: string;
  readonly create: (context: SearcherContext, restored?: unknown) => Searcher;
}

/** Every searcher, configured small enough for a test. */
export const searcherCases: readonly SearcherCase[] = [
  {
    name: "grid",
    create: (context, restored) => createGridSearcher({ ...context, levels: 4 }, restored),
  },
  { name: "random", create: (context, restored) => createRandomSearcher(context, restored) },
  {
    name: "latin-hypercube",
    create: (context, restored) =>
      createLatinHypercubeSearcher({ ...context, samples: 200 }, restored),
  },
  { name: "sobol", create: (context, restored) => createSobolSearcher(context, restored) },
  {
    name: "annealing",
    create: (context, restored) =>
      createAnnealingSearcher(
        {
          ...context,
          initialTemperature: 5,
          finalTemperature: 0.05,
          coolingMoves: 60,
          stepSize: 0.15,
        },
        restored,
      ),
  },
  {
    name: "bayesian",
    create: (context, restored) =>
      createBayesianSearcher({ ...context, candidateCount: 64, localCount: 16 }, restored),
  },
  {
    name: "cmaes",
    create: (context, restored) => createCmaesSearcher({ ...context, populationSize: 8 }, restored),
  },
  {
    name: "genetic",
    create: (context, restored) =>
      createGeneticSearcher({ ...context, populationSize: 8 }, restored),
  },
  {
    name: "nsga2",
    create: (context, restored) => createNsga2Searcher({ ...context, populationSize: 8 }, restored),
  },
];
