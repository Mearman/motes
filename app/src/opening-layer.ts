import { defaultSlice, sliceModel } from "@mearman/motes/web";
import type { LayerSpec, ModelWorld } from "@mearman/motes-wasm";
import { layerPixels } from "./model/layer-pixels.ts";
import { groundOf } from "./pictures.ts";

/**
 * How many cells of each colour a layer's picture has, drawn as the stage draws it.
 * @param world - The world.
 * @param layer - The layer.
 * @returns The counts, one a colour.
 */
function colourCounts(world: ModelWorld, layer: LayerSpec): readonly number[] {
  const valuesOf = (of: LayerSpec): ArrayLike<number> =>
    sliceModel(world, of, defaultSlice(world.tierView(of.kind))).values;
  const ground = groundOf(world, layer);
  const pixels = layerPixels({
    ground: ground === undefined ? undefined : valuesOf(ground),
    layer: { ground, palette: layer.palette, range: layer.range },
    values: valuesOf(layer),
  });
  const counts = new Map<number, number>();
  for (const colour of new Uint32Array(pixels.buffer)) {
    counts.set(colour, (counts.get(colour) ?? 0) + 1);
  }

  return [...counts.values()];
}

/**
 * Whether a picture is one flat field, or one but for a single cell, as the cell a model of rain keeps its water in is.
 * @param counts - The cells of each colour.
 * @returns Whether it shows nothing of the world.
 */
function isFlat(counts: readonly number[]): boolean {
  const cells = counts.reduce((sum, count) => sum + count, 0);

  return cells - Math.max(...counts) <= 1;
}

/**
 * The layer a model opens on: its first, unless that is one flat field in the world as built and no agents stand on it, as basins no water has marked out yet are. It is then the one drawn in the most colours, and of equals the last, since a layer drawn over another comes to show more than the one beneath.
 * @param world - The world as built.
 * @returns The layer's index.
 */
export function openingLayer(world: ModelWorld): number {
  const { agentLayers, layers } = world;
  const [first, ...rest] = layers;
  if (first === undefined || rest.length === 0 || agentLayers.length > 0) {
    return 0;
  }
  const opening = colourCounts(world, first);
  if (!isFlat(opening)) {
    return 0;
  }

  return rest.reduce(
    (best, layer, index) => {
      const colours = colourCounts(world, layer).length;

      return colours >= best.colours ? { colours, index: index + 1 } : best;
    },
    { colours: opening.length, index: 0 },
  ).index;
}
