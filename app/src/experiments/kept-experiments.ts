import type { AnalysisView, SearchView } from "./use-experiment-run.ts";

/** What an experiment page holds of its runs: the search and the sensitivity analysis, each as far as it got. */
export interface KeptExperiment {
  readonly search: SearchView;
  readonly analysis: AnalysisView;
}

/** How many experiments' runs the app keeps: enough to go back through several experiments and the runs opened from each, few enough that a long session's searches do not pile up in memory. */
export const KEPT_EXPERIMENTS = 8;

/** The runs of the experiments opened in this page, by the address that holds each experiment, least recently used first. */
const kept = new Map<string, KeptExperiment>();

/**
 * Keeps an experiment's runs under the address that holds the experiment, so going back to that address shows them again. The address is the share link, which holds the experiment but never its results: a search is deterministic, so a link opened elsewhere reruns it to the same results, and these are kept only to spare this page that rerun.
 * @param address - The text of the experiment's address after `#/experiment/`.
 * @param runs - Its runs now.
 * @param replaced - The address the page held before, which the history no longer holds since the page replaced it, or `undefined`.
 */
export function keepExperiment(
  address: string,
  runs: KeptExperiment,
  replaced: string | undefined,
): void {
  if (replaced !== undefined) {
    kept.delete(replaced);
  }
  kept.delete(address);
  kept.set(address, runs);
  for (const oldest of kept.keys()) {
    if (kept.size <= KEPT_EXPERIMENTS) {
      break;
    }
    kept.delete(oldest);
  }
}

/**
 * The runs kept for an experiment's address.
 * @param address - The text of the experiment's address after `#/experiment/`.
 * @returns The runs, or `undefined` when none are kept for it.
 */
export function keptExperiment(address: string): KeptExperiment | undefined {
  return kept.get(address);
}
