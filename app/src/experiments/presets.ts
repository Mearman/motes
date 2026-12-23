import type { Experiment } from "./experiment.ts";
import { parseExperiment } from "./codec.ts";
import stored from "./presets.json" with { type: "json" };

/** A worked example shipped with the app: a question, the experiment that answers it, and for some the answer the library's tests pin. */
export interface Preset {
  readonly id: string;
  readonly title: string;
  readonly question: string;
  /** The experiment, on a model the engine registers. */
  readonly experiment: Experiment & { readonly model: string };
  /** The best value of a parameter the experiment finds, checked by a Rust test reading this file. */
  readonly answer?: { readonly parameter: string; readonly value: number };
}

/** The worked examples, read from `presets.json` and checked with the experiment link's own reader, so a preset is exactly what a link can hold. */
export const PRESETS: readonly Preset[] = stored.map((preset) => ({
  ...preset,
  experiment: { ...parseExperiment(preset.experiment), model: preset.experiment.model },
}));

/**
 * A worked example by its id.
 * @param id - The preset's id.
 * @returns The preset, or `undefined` when there is none by that id.
 */
export function findPreset(id: string): Preset | undefined {
  return PRESETS.find((preset) => preset.id === id);
}
