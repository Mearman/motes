import { OUTPUTS_TYPE } from "./plan.ts";

/** The space around and between the hats when the view lays them out, in workspace units. */
export const LAYOUT_GAP = 32;

/** The types of the hats in the order the view lays them out in, one column, those of a row in the document's order: the scripts (the setups, the rules and the routines) first, where the workspace opens, then the model's declarations, its tiers with what couples and projects them, and its outputs. One column keeps the first screen to the scripts' width, which the framing fits. */
export const HAT_ORDER: readonly (readonly string[])[] = [
  ["motes_setup"],
  ["motes_rule"],
  ["motes_routine_reporter", "motes_routine_procedure"],
  ["motes_model"],
  ["motes_tier"],
  ["motes_coupling"],
  ["motes_projection"],
  [OUTPUTS_TYPE],
];
