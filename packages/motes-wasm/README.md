# @mearman/motes-wasm

The [motes](https://github.com/Mearman/motes) engine compiled to WebAssembly: agent-based modelling with one primitive for agents and environment, deterministic to the last bit in Node and in every browser. The engine is the Rust crate `motes`; behaviours are TypeScript functions it calls once per mote, and the API builds and runs worlds through `createCubicLattice`, `createWorld`, `restoreWorld`, `world.step`, `run`, `spawn`, `read`, `write` and `serialise`. The TypeScript package [`@mearman/motes`](https://www.npmjs.com/package/@mearman/motes) re-exports this surface beside the renderers and the block editor's model.

In an empty folder, with Node 24 or later:

```sh
npm init -y
npm pkg set type=module
npm install @mearman/motes-wasm
```

Save this as `heat.ts` and run `node heat.ts`:

```ts
import {
  createCubicLattice,
  createWorld,
  exactPowerOfTwo,
  restoreWorld,
} from "@mearman/motes-wasm";
import type { WorldSpec } from "@mearman/motes-wasm";

const SIDE = 16;
const QUANTUM_EXPONENT = -10;
const SHARE = 8;
const HEAT = 100;
const TICKS = 50;

// Heat spreads between the cells of a torus; the total is conserved to the last bit.
const space = createCubicLattice(
  [
    { size: SIDE, wrap: true },
    { size: SIDE, wrap: true },
  ],
  "von-neumann",
);
const spec: WorldSpec = {
  kinds: [
    {
      anchored: true,
      fields: { heat: { initial: 0, quantum: exactPowerOfTwo(QUANTUM_EXPONENT), type: "f64" } },
      name: "cell",
    },
  ],
  seed: 1,
  space,
  systems: [
    {
      kind: "cell",
      mode: "synchronous",
      name: "spread",
      run: (mote, context): void => {
        const share = mote.get("heat") / SHARE;
        for (const neighbour of space.neighbours(mote.slot)) {
          context.transfer("heat", mote.slot, neighbour, share);
        }
      },
    },
  ],
};
const world = createWorld(spec);
world.write("cell", 0, "heat", HEAT);
world.run(TICKS);
// A snapshot restores to a world that continues the identical run.
const restored = restoreWorld(spec, world.serialise());
restored.run(TICKS);
world.run(TICKS);

// The total is exactly the 100 put in.
const total = world.total("cell", "heat");
// The restored world matches the original byte for byte.
const identical = restored.serialise().join() === world.serialise().join();
console.log({ total, identical });
```

It prints:

```text
{ total: 100, identical: true }
```

The same import works in Node 24 and later (the module is read from disk synchronously), in Vite and other bundlers, and in a Web Worker (the module is fetched from beside the entry with top-level `await`). In the Vite development server, list the package in `optimizeDeps.exclude` so the WebAssembly file is served from the package rather than the dependency cache.

A behaviour receives a `mote` and a `context`. The mote object is reused for every mote of a pass and is valid only during its call; the context reads and writes other motes, draws from the world's generator, transfers conserved quantities and spawns motes. Kinds and fields are named as strings but crossed into the engine as indices, so a call costs one boundary crossing per operation. Errors the engine refuses are `RangeError`s with the engine's message; an exception a behaviour throws reaches the caller of `step` or `run` unchanged.

Spaces must come from the package's own constructors (`createCubicLattice`, `createHexLattice`, `createGeodesicSphere`, `createSmallWorld`, `createContinuousSpace` and the rest), because the engine itself answers every spatial query.

A continuous space from `createContinuousSpace({ axes, bin })` holds each free mote at the exact point it was put, folded back into range along a wrapped axis and refused outside a bounded one. `world.withinRadius(kind, centre, radius)` and `context.withinRadius` list the free motes of a kind within a radius of a point, boundary included, measured the shorter way round each wrapped axis; `context.positionOf(kind, slot)` reads where any mote is, and in a synchronous pass both read positions as they were when the pass began.

Every mote holds a pen, up by default, in colour 0 and of width 1. A behaviour lowers and raises its own with `mote.penDown()` and `mote.penUp()`, sets it with `mote.setPenColour(colour)` and `mote.setPenWidth(width)`, reads it as `mote.pen` and removes what it drew with `mote.clearDrawing()`; `world.penDown(kind, slot)` and the rest do the same from outside a pass. A free mote that moves with its pen down adds a stroke to `world.strokes()`: from cell centre to cell centre on a lattice, from point to point in a continuous space, crossing a wrapped axis the shorter way round and split where it meets the seam. A synchronous pass draws each mote's last move as it ends, in order of mote id, so the drawing never depends on the order motes are visited. The colour is a class of the renderer's palette rather than a colour, so a renderer keeps it legible on its own background. The drawing is part of a snapshot and holds at most 2^20 strokes: a move that would pass that throws rather than drop a stroke.

## Scenario models, search and sensitivity

The models the engine registers (`motes::model`) and its search and sensitivity analysis (`motes::search`) are the Rust library's own, so a search here gives the same records as the Rust crate and the Python package, and makes the same runs, to the bit, as the `motes` command line, whose log adds each run's `index` and `link` and names its `values` `parameters`. Every result is plain, structured-cloneable data, ready to post between a page and its workers; numbers keep their bits across the boundary, `-0` included. New models appear in `listModels()` as soon as the engine registers them.

Save this as `models.ts` and run `node models.ts`:

```ts
import { createModelWorld, evaluateModel, listModels } from "@mearman/motes-wasm";

const VALUES = { density: 0.3, size: 32 };
const SEED = 7;
const TICKS = 20;

// Every registered model, with its parameters, defaults and layers, as plain data.
const ids = listModels().map((model) => model.id);

// A model's world: step it, read its metrics and draw a layer from typed arrays.
using world = createModelWorld("life", VALUES, SEED);
world.run(TICKS);
const [layer] = world.layers;
const cells = layer === undefined ? 0 : world.layerData(layer.kind, layer.field).values.length;
const { density } = world.metrics();

// The same run in one call, as a search evaluates it.
const same = evaluateModel("life", VALUES, SEED, TICKS).density === density;
console.log({ registered: ids.includes("life"), cells, density, same });
```

It prints:

```text
{ registered: true, cells: 1024, density: 0.1787109375, same: true }
```

`listModels()` gives each model's `id`, `title`, `summary`, `category`, `parameters` (each with its `kind`, `min` and `max` or `choices`, `scale` and `unit`), `defaults`, `baselineTicks`, `layers` (the cell layers a renderer offers) and `agentLayers` (the layers of free motes drawn over the cells: each names a `kind`, a `label`, its `colour`, either `{ by: "field", field, palette, range }` or one categorical `{ by: "class", class }`, and optionally a `size` field over a range and the `heading` fields, one per coordinate). `createModelWorld(id, values, seed)` returns a world with `step(n)`, `run(n)`, `tick`, `metrics()`, `serialise()`, `restore(bytes)`, `space()` (dimensions, cell count, every cell's centre as a `Float64Array` and a lattice's axis sizes), `cellContaining(point)` (the cell a point falls in: the nearest on a sphere, the cell at integer coordinates on a lattice), `layerData(kind, field)` (slots as a `Uint32Array`, values and free motes' positions as `Float64Array`s), `layerBytes(kind, field)`, `agentLayers` and `agentData(index)` (an agent layer's living motes as typed arrays aligned by mote: `slots`, `positions` in the space's embedding, and the `colour`, `size` and `heading` fields the layer draws, each empty when it draws none). Dispose of it (`using`, or `world[Symbol.dispose]()`) to free its memory at once.

Save this as `search.ts` and run `node search.ts`:

```ts
import { createSearch, evaluateRun, mergeLogs, runSearch } from "@mearman/motes-wasm";
import type { SearchOptions } from "@mearman/motes-wasm";

const BUDGET = 16;
const POPULATION = 4;
const SHARDS = 2;
const RANGE = { max: 0.6, min: 0.1 };
const SIZE = 16;
const TICKS = 10;

const options: SearchOptions = {
  budget: BUDGET,
  model: "life",
  objectives: [{ direction: "maximise", name: "density" }],
  ranges: { density: RANGE },
  searcher: { name: "genetic", populationSize: POPULATION },
  seed: 1,
  ticks: TICKS,
  values: { size: SIZE },
};

// In one call, in this thread.
const sequential = runSearch(options);

// A step at a time, as a pool of Web Workers runs it: each worker calls evaluateRun on the plain options and run it is sent, and the records may come back in any order.
using search = createSearch(options);
while (!search.done) {
  const runs = [...search.ask()].reverse();
  search.tell(runs.map((run) => evaluateRun(options, run)));
}
const identical = JSON.stringify(search.outcome()) === JSON.stringify(sequential);

// Shards of the log, run apart and merged, give the log of the whole search.
const shards = Array.from(
  { length: SHARDS },
  (_, index) => runSearch({ ...options, shard: { count: SHARDS, index: index + 1 } }).log,
);
const shardsMerge = JSON.stringify(mergeLogs(shards)) === JSON.stringify(sequential.log);
console.log({ runs: sequential.log.length, identical, shardsMerge });
```

It prints:

```text
{ runs: 16, identical: true, shardsMerge: true }
```

### Observing runs and judging replicates

`observe` samples a run from tick `from` and at every `every` ticks after it, and gives each metric statistics over the samples (`sheep.min`, `sheep.mean`, `sheep.max` and the rest that `observedNames(["sheep"])` lists), which an objective names like any other metric. `aggregate` says how the replicates of a candidate become one value: `"mean"`, or `"worst"` for the least favourable of them. Together they look for a behaviour that lasts under every seed, here sheep that never run low.

Save this as `lasting.ts` and run `node lasting.ts`:

```ts
import { runSearch } from "@mearman/motes-wasm";

const { log } = runSearch({
  model: "predator-prey",
  values: { size: 16 },
  ranges: { sheep_reproduction: { min: 0.05, max: 0.2 } },
  ticks: 60,
  observe: { from: 20, every: 5 },
  objectives: [{ name: "sheep.min", direction: "maximise" }],
  searcher: { name: "random" },
  budget: 8,
  replicates: 2,
  aggregate: "worst",
  seed: 1,
});

// The fewest sheep each candidate had in any sample, in each of its two runs.
for (const { candidate, metrics, replicate } of log) {
  console.log(`candidate ${candidate.id}, run ${replicate}: ${metrics["sheep.min"]}`);
}
```

It prints:

```text
candidate 0, run 0: 6
candidate 0, run 1: 0
candidate 1, run 0: 4
candidate 1, run 1: 2
candidate 2, run 0: 2
candidate 2, run 1: 1
candidate 3, run 0: 0
candidate 3, run 1: 0
```

### Options and analyses

`SearchOptions` is the Rust `SearchOptions` as data: a `model` with fixed `values`, narrower `ranges`, `ticks` and when to `observe` a run on its way (or a `space` whose runs the caller evaluates), the `objectives`, the `searcher` by name with its settings (`grid`, `random`, `latin-hypercube`, `sobol`, `annealing`, `genetic`, `nsga2`, `cmaes`, `bayesian`), the `budget`, `replicates` and how they `aggregate`, `seed`, `batchSize` and a `shard` (`{ index, count }`, counted from one, numbered as the command line's `--shard i/n`). `runSearch(options, { evaluate, onBatch })` runs it in this thread, with `evaluate(values, seed)` performing each run when the search is over a space, and `onBatch` receiving the records as they are told.

WebAssembly in a browser runs on one thread, so a search can also be driven a step at a time: `createSearch(options)` hands out runs with `ask(count)`, takes their records back in any order with `tell(records)`, and offers `runBatch()` to perform a batch in place. Each worker of a pool loads the package and performs the runs it is sent with `evaluateRun(options, run)`. The log is the sequential one whatever order the records arrive in, because the engine replays its own search driver over the records it has and hands out the runs of the first batch it cannot complete; each completed batch replays the searcher (not the model) once. `mergeLogs(logs)` joins the logs of every shard into the whole log. `recordLinks(options, log, baseUrl?)` gives the share link of every record, the `link` `motes search` writes in its row, and `recordLink(options, record, baseUrl?)` that of one; `shareLink({ model, values, seed, tick }, baseUrl?)` gives the link of any run of a model, the text `motes link` prints. `summariseLog(options, records)` gives the statistics of the candidates whose replicates are all known, from a finished log or one still growing: each candidate's averaged metrics, the objectives the searcher is told (oriented and penalised for a broken bound), whether it is feasible, its non-dominated front (rank 0 is the Pareto front) and each metric's replicate mean, spread and 95% confidence interval.

`analyseShard({ ...options, shard: { count, index } }, evaluate?)` performs only the runs of one shard of an analysis's design and returns their records, and `mergeAnalysisLogs(options, logs)` turns the records of every shard into the indices `analyseSensitivity(options)` gives, refusing a gap or a duplicate.

`analyseSensitivity(options, evaluate?)` computes Morris (`{ name: "morris", levels, trajectories }`) or Sobol (`{ name: "sobol", samples, resamples }`) indices of one `metric`, and `createAnalysis(options)` gives the design's `runs` and a `finish(records)` step for a pool. Errors are `RangeError`s with the engine's message.

## Declaring a model

`@mearman/motes-wasm/model` declares a model once, with parameters, a space, kinds, a setup, rules, metrics and layers, and builds worlds from it with the surface of a registered model's world. The Python package has the same members as `motes.model`.

Save this as `life.ts` and run `node life.ts`:

```ts
import { chance, count, model, total, u8 } from "@mearman/motes-wasm/model";

const life = model("life", { title: "Game of Life", category: "lattice" });
const density = life.real("density", { initial: 0.3, min: 0, max: 1 });
const size = life.integer("size", { initial: 48, min: 8, max: 256 });
life.torus([size, size], "moore");
const cell = life.patches("cell", { alive: u8(0) });

life.setup(0x2a2a, () => {
  for (const each of cell.all()) {
    each.set(cell.alive, chance(density.value) ? 1 : 0);
  }
});

life.rule("life", cell, "synchronous", (me) => {
  const neighbours = me.neighbours().sum(cell.alive);
  const survives = me.alive === 1 && neighbours === 2;
  me.set(cell.alive, neighbours === 3 || survives ? 1 : 0);
});

life.metric("alive", () => total(cell.alive));
life.metric("density", () => total(cell.alive) / count(cell));
life.layer(cell.alive, "Alive", "binary", [0, 1]);

// What the app builds the model from when this is pasted into it.
export const build = life.build;

const world = build(7, { size: 32 });
world.run(20);
console.log(world.metrics());
```

It prints:

```text
{ alive: 183, density: 0.1787109375 }
```

`life.definition()` is the declaration as plain data, as an entry of `listModels()` is for a registered model. A world has `values`, `layers`, `agentLayers`, `tick`, `step`, `run`, `metrics`, `serialise`, `restore`, `space`, `cellContaining`, `layerData`, `layerBytes` and `agentData`. See [Declaring models](https://github.com/Mearman/motes/blob/main/docs/model-api.md) for every member.

## Licence

MIT
