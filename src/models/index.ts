/**
 * The scenario models the engine registers: described as plain data, built as worlds and evaluated by the WebAssembly engine (`@mearman/motes-wasm`), whose registry is the Rust library's.
 */
export { createModelWorld, evaluateModel, listModels } from "@mearman/motes-wasm";
export type {
  LayerData,
  LayerSpec,
  Metrics,
  ModelCategory,
  ModelDefinition,
  ModelWorld,
  PaletteName,
  SpaceDescription,
  Values,
} from "@mearman/motes-wasm";
export { modelById, models } from "./registry.ts";
