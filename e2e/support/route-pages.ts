import type { Route } from "../../app/src/route.ts";
import { CODE_HEADINGS, codeLink, ownExperimentLink } from "./code-links.ts";
import { experimentLink } from "./experiment-search.ts";

/** A page a check opens: what the check calls it (the checks' titles follow it with "page"), the fragment that opens it and the level-one heading that shows it has drawn. */
export interface RoutePage {
  readonly name: string;
  readonly hash: string;
  readonly heading: string;
}

/** The worked example an experiment link holds in the checks: two objectives, so its finished search draws a Pareto front. */
export const LINKED_EXAMPLE = "predator-prey-coexistence";
/** The heading of that example's experiment page. */
export const LINKED_HEADING = "Experiment: Predator and prey";

/** The pages of every kind of route the router reads (`parseRoute` in `app/src/route.ts`), as each opens. The type requires at least one page of every kind, so a kind the router gains fails the type check until a page of it is given here. */
export const ROUTE_PAGES = {
  gallery: [{ hash: "#/", heading: "Models", name: "gallery" }],
  model: [{ hash: "#/model/life", heading: "Game of Life", name: "model" }],
  run: [
    {
      hash: await codeLink("typescript"),
      heading: CODE_HEADINGS.typescript,
      name: "TypeScript code-only model",
    },
    {
      hash: await codeLink("python"),
      heading: CODE_HEADINGS.python,
      name: "Python code-only model",
    },
  ],
  "my-models": [{ hash: "#/mine", heading: "My models", name: "my models" }],
  // A saved model is kept in the browser that saved it, so a fresh one shows what the page says of an address it keeps nothing at; `e2e/my-models.e2e.spec.ts` opens saved ones.
  "my-model": [
    { hash: "#/mine/none", heading: "No such model in this browser", name: "missing saved model" },
  ],
  "new-model": [{ hash: "#/new", heading: "My model", name: "new block model" }],
  experiments: [{ hash: "#/experiments", heading: "Experiments", name: "experiments" }],
  experiment: [
    {
      hash: await experimentLink(LINKED_EXAMPLE),
      heading: LINKED_HEADING,
      name: "experiment link",
    },
  ],
  "new-experiment": [
    {
      hash: "#/experiments/model/life",
      heading: "Experiment: Game of Life",
      name: "new experiment",
    },
  ],
  "new-own-experiment": [
    {
      hash: await ownExperimentLink("typescript"),
      heading: "An experiment on a model written as code",
      name: "new experiment on code",
    },
  ],
  preset: [
    {
      hash: `#/experiments/example/${LINKED_EXAMPLE}`,
      heading: LINKED_HEADING,
      name: "worked example",
    },
  ],
  unknown: [{ hash: "#/nowhere", heading: "Page not found", name: "not-found" }],
} as const satisfies Record<Route["kind"], readonly [RoutePage, ...RoutePage[]]>;
