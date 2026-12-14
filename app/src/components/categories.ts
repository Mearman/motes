import type { MantineColor } from "@mantine/core";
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

/** The colour of each category, as Scratch colours its block categories, so a family of models is recognisable at a glance. */
export const CATEGORY_COLOURS: Readonly<Record<ModelCategory, MantineColor>> = {
  collective: "grape",
  ecology: "lime",
  fluids: "cyan",
  lattice: "indigo",
  plants: "teal",
  showcase: "orange",
  social: "pink",
};
