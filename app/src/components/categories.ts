import type { ModelCategory } from "@mearman/motes-wasm";

/** The heading of each category of model, in the gallery and the model explorer. */
export const CATEGORY_TITLES: Readonly<Record<ModelCategory, string>> = {
  collective: "Collective behaviour",
  ecology: "Ecology",
  fluids: "Fluids",
  lattice: "Lattices",
  plants: "Plants",
  showcase: "Showcase",
  social: "Social",
};
