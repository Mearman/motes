import * as motes from "@mearman/motes-wasm";
import { goldenModels } from "./golden-models.ts";

/** The seeds of the committed baselines, which the test's bundler defines from the manifest so the page and the worker compute the same set. */
declare const BASELINE_SEEDS: readonly number[];

/** The browser bundle's only job: recompute the model baselines and search goldens with the browser build and publish them, on a page or in a worker, for the test to read. */
Object.defineProperty(globalThis, "motesGoldenModels", {
  value: goldenModels(motes, BASELINE_SEEDS),
});
