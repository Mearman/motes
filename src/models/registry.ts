import type { ModelDefinition } from "./define.ts";
import { antForaging } from "./ant-foraging.ts";
import { flocking } from "./flocking.ts";
import { forestFire } from "./forest-fire.ts";
import { heatDiffusion } from "./heat-diffusion.ts";
import { heatSeekers } from "./heat-seekers.ts";
import { life } from "./life.ts";
import { percolation } from "./percolation.ts";
import { reactionDiffusion } from "./reaction-diffusion.ts";
import { sandpile } from "./sandpile.ts";
import { slimeMould } from "./slime-mould.ts";
import { termites } from "./termites.ts";
import { traffic } from "./traffic.ts";

/**
 * Every model of the library, in the order the gallery lists them.
 */
export const models: readonly ModelDefinition[] = [
  antForaging,
  flocking,
  forestFire,
  heatDiffusion,
  heatSeekers,
  life,
  percolation,
  reactionDiffusion,
  sandpile,
  slimeMould,
  termites,
  traffic,
];

/**
 * Finds a model by identifier.
 * @param id - A model's `id`.
 * @returns The model.
 * @throws RangeError when no model has the identifier.
 */
export function modelById(id: string): ModelDefinition {
  const found = models.find((model) => model.id === id);
  if (found === undefined) {
    throw new RangeError(`no model has the id ${id}`);
  }

  return found;
}
