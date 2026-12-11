import { createModelWorld, evaluateModel, listModels } from "@mearman/motes-wasm";

const VALUES = { density: 0.3, size: 32 };
const SEED = 7;
const TICKS = 20;

// Every registered model, with its parameters, defaults and layers, as plain data.
export const ids = listModels().map((model) => model.id);

// A model's world: step it, read its metrics and draw a layer from typed arrays.
using world = createModelWorld("life", VALUES, SEED);
world.run(TICKS);
const [layer] = world.layers;
export const cells =
  layer === undefined ? 0 : world.layerData(layer.kind, layer.field).values.length;
export const { density } = world.metrics();

// The same run in one call, as a search evaluates it.
export const same = evaluateModel("life", VALUES, SEED, TICKS).density === density;
