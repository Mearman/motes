import { describe, expect, it } from "vitest";
import * as api from "@mearman/motes-wasm/model";
import type { ModelWorld } from "@mearman/motes-wasm";
import { DECLARED } from "../packages/motes-wasm/test/support/space-kind-models.ts";
import type { Declared } from "../packages/motes-wasm/test/support/space-kind-models.ts";
import {
  agentGlobeProjection,
  agentProjection,
  agentVolumeProjection,
  projectAgents,
} from "../src/web/agents.ts";
import type { AgentProjection } from "../src/web/agents.ts";
import { sliceLayout } from "../src/web/slice.ts";
import type { SliceLayout } from "../src/web/slice.ts";
import { projectStrokes } from "../src/web/strokes.ts";
import { cellOrderLayout, spaceShape, viewModes, volumeLayout } from "../src/web/volume.ts";
import type { ViewMode } from "../src/web/volume.ts";

const SEED = 7;
/** The ticks the walker walks: enough for walks over the small spaces' seams. */
const TICKS = 12;
const VOLUME_AXES = [0, 1, 2] as const;

/**
 * The world of a model listed under a kind with a walker added that draws as it steps to a neighbouring cell's centre each tick, after some ticks; for a model of tiers, its world as declared.
 * @param declared - The model listed under the kind.
 * @returns The world and the tier whose space is of the kind.
 */
function walkedWorld(declared: () => Declared): { world: ModelWorld; tier: number } {
  const { m, tier } = declared();
  if (m.definition().multiTier !== true) {
    const walker = m.agents("walker", { steps: api.f64(0) });
    m.setup(1, () => {
      api.spawn(walker, {}, api.centreOf(0));
    });
    m.rule("step", walker, "sequential", (me) => {
      me.penDown();
      me.moveTo(api.centreOf(api.pick(api.neighboursOf(api.cellIndex(me)))));
    });
    m.agentLayer(walker, "Walkers", { class: 1 });
  }
  const world = m.build(SEED);
  world.step(TICKS);

  return { tier, world };
}

/**
 * The layout and projection of a mode the viewer offers, by the layouts the worker uses for it; `undefined` for the orbital and topopolis views, which draw a world's own frames rather than a projection of its motes.
 * @param world - The world.
 * @param mode - The mode.
 * @param axisCount - The lattice's axes, which a slice and a box fix a coordinate of each.
 * @returns The layout and the frame.
 */
function framed(
  world: ModelWorld,
  mode: ViewMode,
  axisCount: number,
): { layout: SliceLayout; frame: AgentProjection } | undefined {
  const fixed = Array.from({ length: axisCount }, () => 0);
  if (mode === "slice") {
    const choice = { axes: [0, 1] as const, fixed };
    const layout = sliceLayout(world, choice);

    return { frame: agentProjection(world, layout, choice), layout };
  }
  if (mode === "globe") {
    const layout = cellOrderLayout(world.space().cellCount);

    return { frame: agentGlobeProjection(world, layout), layout };
  }
  if (mode === "volume3d" || mode === "volume4d") {
    const layout = volumeLayout(world, VOLUME_AXES, fixed);

    return { frame: agentVolumeProjection(world, layout, VOLUME_AXES), layout };
  }

  return undefined;
}

describe("the viewer on every kind of space the engine defines", () => {
  for (const [kind, declared] of Object.entries(DECLARED)) {
    it(`lays out, places the motes of and draws the strokes of a world on a ${kind} space in every view it offers`, () => {
      const { tier, world } = walkedWorld(declared);
      using built = world;
      expect(built.tierSpace(tier).spaceKind.kind).toBe(kind);
      const shape = spaceShape(built);
      for (const mode of viewModes(shape)) {
        const drawn = framed(built, mode, shape.axisSizes.length);
        if (drawn === undefined) {
          continue;
        }
        const { frame, layout } = drawn;
        expect(layout.cells).toHaveLength(layout.width * layout.height);
        const strokes = built.strokes();
        const lines = projectStrokes(strokes, frame);
        expect(lines.total).toBe(strokes.length);
        for (let line = 0; line < lines.x0.length; line++) {
          const across = (lines.x1[line] ?? 0) - (lines.x0[line] ?? 0);
          const down = (lines.y1[line] ?? 0) - (lines.y0[line] ?? 0);
          const deep = (lines.z1[line] ?? 0) - (lines.z0[line] ?? 0);
          // Every piece of a stroke has a length on the picture: a walker steps to another cell each tick.
          expect(Math.hypot(across, down, deep), `${mode} line ${String(line)}`).toBeGreaterThan(0);
        }
        built.agentLayers.forEach((spec, index) => {
          const marks = projectAgents(built.agentData(index), spec, frame);
          for (const value of [...marks.x, ...marks.y]) {
            expect(Number.isFinite(value)).toBe(true);
          }
        });
      }
    });
  }
});
