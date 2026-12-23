/**
 * A program of four tiers in the block dialect, each with its own space, and a layer of each: a star system's bodies, the ring they are about, and two square lattices of different sizes. A walker of the smaller lattice draws as it goes.
 * Every patch holds its cell's number past a hundred times its layer's place among the layers, so a value says which tier it was read from.
 */
export const TIERED_SOURCE = `import { cellIndex, centreOf, f64, model, pick, spawn } from "@mearman/motes-wasm/model";

const m = model("four-tiers");
const sky = m.tier("sky");
const strand = m.tier("strand");
const wide = m.tier("wide");
const small = m.tier("small");
sky.ringSystem({ star: "Sun", bodies: [{ name: "Sun", kind: "star", au: 0, angle: 0, speed: 0 }], ring: strand, sectors: 2, spin: 0 });
strand.topopolis(3, 2, 4, 1);
wide.torus([6, 5], "moore");
small.torus([3, 2], "moore");
const body = sky.patches("body", { mark: f64(0) });
const segment = strand.patches("segment", { mark: f64(0) });
const field = wide.patches("field", { mark: f64(0) });
const plot = small.patches("plot", { mark: f64(0) });
const walker = small.agents("walker", { steps: f64(0) });
sky.setup(1, () => {
  for (const patch of body.all()) {
    patch.set(body.mark, 1);
  }
});
strand.setup(2, () => {
  for (const patch of segment.all()) {
    patch.set(segment.mark, 100 + cellIndex(patch));
  }
});
wide.setup(3, () => {
  for (const patch of field.all()) {
    patch.set(field.mark, 200 + cellIndex(patch));
  }
});
small.setup(4, () => {
  for (const patch of plot.all()) {
    patch.set(plot.mark, 300 + cellIndex(patch));
  }
  spawn(walker, {}, centreOf(0));
});
small.rule("walk", walker, "sequential", (me) => {
  me.penDown();
  let here = plot.at(cellIndex(me));
  me.moveTo(pick(here.neighbours()));
  me.set(walker.steps, me.steps + 1);
});
m.layer(body.mark, "Bodies", "sequential", [0, 400]);
m.layer(segment.mark, "Segments", "sequential", [0, 400]);
m.layer(field.mark, "Fields", "sequential", [0, 400]);
m.layer(plot.mark, "Plots", "sequential", [0, 400]);
m.agentLayer(walker, "Walkers", { class: 1 });

export const build = m.build;
`;

/** The layers of the program, in its order: each one's name, what the inspector says of its tier's space, and what the slice shows of it. */
export const TIERED_LAYERS = [
  { height: 1, label: "Bodies", space: "Orbital system", width: 12 },
  { height: 2, label: "Segments", space: "Topopolis", width: 4 },
  { height: 5, label: "Fields", space: "Lattice, 6 × 5", width: 6 },
  { height: 2, label: "Plots", space: "Lattice, 3 × 2", width: 3 },
] as const;
