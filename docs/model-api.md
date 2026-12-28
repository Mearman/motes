# Declaring models

> `@mearman/motes-wasm/model` and `motes.model` declare a model once, with its parameters, space, kinds, rules, metrics and layers, and build as many worlds from it as you like. The two languages have the same members.

A world made with `createWorld` or `motes.World` is only a state and some rules. A registered model is more: it has parameters with ranges and defaults, metrics, layers a renderer draws and agent layers for free motes. The model API gives a model written in your own code all of that, so anything that runs a registered model (the stage, the plots, the parameter panel, a search) can run yours through the same interface.

## An example

Conway's Game of Life on a torus, in TypeScript and in Python. Both build the same world, byte for byte, as the registered model of the same id, so both print the same metrics. The [WebAssembly package](../packages/motes-wasm/README.md) and the [Python package](../crates/motes-py/README.md) say how to install each.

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

In Python, save this as `life.py` and run `python life.py`:

```python
from motes.model import ModelMote, chance, count, model, total, u8

life = model("life", title="Game of Life", category="lattice")
density = life.real("density", initial=0.3, minimum=0, maximum=1)
size = life.integer("size", initial=48, minimum=8, maximum=256)
life.torus([size, size], "moore")
cell = life.patches("cell", alive=u8(0))


@life.setup(0x2A2A)
def setup() -> None:
    for each in cell.all():
        each.set(cell.alive, 1 if chance(density.value) else 0)


@life.rule("life", cell, "synchronous")
def life_rule(me: ModelMote) -> None:
    neighbours = me.neighbours().sum(cell.alive)
    survives = me.alive == 1 and neighbours == 2
    me.set(cell.alive, 1 if neighbours == 3 or survives else 0)


life.metric("alive", lambda: total(cell.alive))
life.metric("density", lambda: total(cell.alive) / count(cell))
life.layer(cell.alive, "Alive", "binary", (0, 1))

# What the app builds the model from when this is pasted into it.
build = life.build

world = build(seed=7, values={"size": 32})
world.run(20)
print(world.metrics())
```

It prints:

```text
{'alive': 183.0, 'density': 0.1787109375}
```

To run a model in [the app](app.md), paste its program into "My models". The app draws the worlds of what the program names `build`: an export in TypeScript, a name of the module in Python. Without one it says that the program has no build. `node` and `python` need no such name.

`build(seed, values)` returns a world at tick 0. Its `values` are the defaults with whatever you chose over them, each checked against the parameter's range.

An error a rule, the setup, a metric, a coupling or a generated field throws reaches the caller of `build`, `step`, `run` or `metrics` unchanged. In TypeScript `callbackOf(error)`, from `@mearman/motes-wasm`, says which of them threw it, by the name it was declared with and its tier. It also names a constant, a tier's space or a layer whose value a world cannot be built with.

A debugger that watches a callback run can ask two things of the values in it, from the same package: `moteIdentity(value)` gives the kind and slot of a mote and nothing for any other value, and `isShownAt(mote, shown)` says whether a mote is in a cell that one of the world's views shows.

## What a model declares

A model is declared with `model(id)`, then given its parts in any order:

- Parameters: `integer`, `real` and `choice`. Each returns a parameter whose `value` is the one chosen for the world whose callback is running.
- Constants: `constant(name, value)`, a number the model names once: a number, a parameter, another constant or a function of them (`m.constant("side", () => size.value + 2)` in TypeScript, `m.constant("side", lambda: size.value + 2)` in Python). Its name is letters, digits and underscores starting with a letter, so `SIDE` and `sideLength` are names too. It returns a constant whose `value` is that number in the world whose callback is running, and which a size or an end of a layer's range takes as it takes a parameter. It is no slider, so neither the definition nor a world's `values` lists it.
- The space: `torus` or `bounded`, a cubic lattice of any number of axes. A size is a number, a parameter, a constant or a function of the parameters (`() => size.value + 2` in TypeScript, `lambda: size.value + 2` in Python) that is called when a world is built and must give a whole number of at least 1, and the neighbourhood may be a parameter.
- The space with an edge a parameter chooses: `space(wrapped, sizes, neighbourhood)`, whose `wrapped` is a function of no arguments that gives true for a torus and false for open edges. It reads the parameters and is called once for each world that is built, so a choice parameter selects between them (`() => boundary.value === "periodic"` in TypeScript, `lambda: boundary.value == "periodic"` in Python).
- A small-world network as the space: `smallWorld(nodes, reach, rewiring, salt)`, a ring of nodes each linked to the `reach` nodes either side, with each link to a farther node rewired to a random node with probability `rewiring`. Each count is a number, a parameter or a function of the parameters, as an axis size is. The engine wires it from a stream seeded `seed ^ salt`, never the world's own, so the same seed and parameters give the same network in both languages and in the registered virus model.
- A continuous space: `continuous(dimensions, extent, bin)` (in Python `continuous(dimensions, extent, bin_size)`), with `dimensions` axes each `extent` long, cut into cubic bins of side `bin` that are its cells. Each is a number, a parameter or a function of the parameters: the dimensions a whole number of at least 1, the extent and bin finite and positive, so a parameter can choose the number of dimensions. Every axis wraps unless the fourth argument (`wrapped=` in Python) is false or a function of the parameters giving false. A position is any point with a coordinate per axis, held exactly: past an end of a wrapped axis it is folded back in, and off an open one it is refused. `space().axisSizes` is empty, and the engine exports the space itself as `createContinuousSpace` and `ContinuousSpace`.
- A geodesic sphere as the space: `sphere(frequency)`, whose cells are the vertices of an icosahedron with each edge divided into `frequency` segments and projected onto the unit sphere, so there are ten times the square of the frequency plus two of them. The frequency is a number, a parameter or a function of the parameters, a whole number of at least 1. A position there is a point of the unit sphere with three coordinates, `space().axisSizes` is empty, and the neighbours of a cell are those of the engine's `createGeodesicSphere` and `GeodesicSphere`.
- A hexagonal lattice as the space: `hex(columns, rows)`, pointy-top hexagons of circumradius 1 in axial coordinates, `columns` along q and `rows` along r, with cell `q + r * columns` centred at x = sqrt(3) (q + r / 2), y = 1.5 r. Each count is a number, a parameter or a function of the parameters, a whole number of at least 1. Both axes wrap, making the lattice a periodic parallelogram, unless the third argument (`wrapped=` in Python) is false or a function of the parameters giving false. A position is a point of that plane with two coordinates, a cell holds the points nearer its centre than any other's, `space().axisSizes` is empty, and the six neighbours of a cell are those of the engine's `createHexLattice` and `HexLattice`.
- A node of a network is a cell, and a position there is one coordinate, the node's index, so `space().axisSizes` is empty. The engine exports the network itself as `createSmallWorld` in TypeScript and `SmallWorld` in Python, which take the stream's seed rather than a salt.
- Kinds: `patches` for a kind with one mote per cell and `agents` for a kind of motes that move. A kind's fields are declared with `u8`, `i32`, `f64`, `conserved` or, for a patch kind, `generated`, and the kind has a reference to each field (`cell.alive`) that layers, sums and writes name.
- A setup: runs once when a world is built. Its random draws come from a stream seeded `seed ^ salt`, never the world's own, as the registered models do.
- Rules: each visits every mote of a kind each tick, in a mode and optionally with a period.
- Metrics: named numbers summarising the state, reported in declaration order. A metric is an expression or a function body that reads the world and returns a number.
- Layers: `layer` draws a field of a kind, over every patch of a patches kind and every living mote, in slot order, of a free kind. Its range ends are each a number, a parameter or a function of the parameters (`[0, maxSpeed]`, `[() => 0 - limit.value, limit]`), evaluated for each world built, so a world's `layers` hold the ends for its own values and `definition()` those of the defaults; a low end that is not below the high end is an error when the world is built. `agentLayer` draws the free motes of a kind with a colour, a size and a heading.

`definition()` gives the declaration as plain data, shaped like a registered model's entry in `listModels`.

## Rules, setups and metrics

A rule, the setup or a metric acts on the world whose callback is running, so it never names a world. The module's functions are the ones such a callback calls:

- Random draws: `random`, `chance`, `below` and `pick` take the engine's stream, the world's in a rule and the setup's in the setup. `pick` of a list is one draw of `below(length)` even for a list of one, and `pick` of an empty list is refused before it draws, as the engine refuses a bound of zero. A metric may not draw or write. In Python a metric with a body is a function under `@m.metric("name")`; in TypeScript it is an arrow function with a block.
- Reading the world: `tick`, `count` and `total` read the world and are available in the setup and in metrics, `tick` also in a rule and a coupling, and `total` also in a coupling.
- Creating and moving: `spawn` creates a free mote, `position` makes a point, and `transfer` moves a conserved field between two motes of the visited kind.
- Numbers: `floor`, `ceil`, `nearest`, `abs`, `min`, `max`, `divide`, `sqrt`, `fmod`, `hypot`, `sin`, `cos`, `exp`, `log` and `pow` take and give doubles, using the engine's own functions where a platform could differ. `exp(1)` is the engine's 2.7182818284590455, not the host's `Math.E`, and `log` gives minus infinity for zero and NaN for a negative number in both languages, never an exception. `INFINITY` is positive infinity, and its negation is negative infinity.
- Noise and the seed: `valueNoise(seed, point)` and `fractalNoise(seed, point, octaves)` are the engine's noise, which `seed()` feeds with the world's seed. The seed and the octaves are whole numbers, and the seed is converted to 32 bits as a world's is.
- Where a mote is: `coordinate(point, axis)` is one coordinate of a position (`me.position`), and `cellIndex(mote)` is the index of the mote's cell in the space of its own tier: a patch's slot, and for a free mote the cell holding its position. Several bodies of a star system can share a place, so each body keeps its own index and a free mote there is in the first of them.

In a rule, `me` is the visited mote. Its fields are properties to read, and `set` writes one: in a synchronous rule the write lands when the pass ends, and a write to another mote needs a sequential rule. A patch has `neighbours`, `within`, `occupants`, `count`, `first` and `firstOccupant`; a free mote has `cell`, `moveTo` and `die`. Any mote in a continuous space has `near(kind, radius)`, the living free motes of a kind within a radius of its position, boundary included and measured the shorter way round each wrapped axis, in slot order; `within` keeps its meaning of whole steps between patches. Any mote's `position` can be read, and in a synchronous rule another mote's is where it was when the pass began. `first` gives the first living free mote of a kind on a patch or `undefined` (`None`), and `firstOccupant` (`first_occupant`) gives the mote and refuses a patch with none, for a caller that has checked `count`, so its result needs no guard. Lists of motes have `sum`, `countWhere` and `best`, and iterate in the order the engine gives. A kind's `all` lists its motes in slot order and its `byCell` lists them by the cell they stand in and then by slot, the order a metric folds a free kind in when it must match a model that visits cell by cell.

Every mote holds a pen, up by default, in colour 0 and of width 1. `penDown`, `penUp`, `setPenColour(colour)`, `setPenWidth(width)` and `clearDrawing` (`pen_down`, `pen_up`, `set_pen_colour`, `set_pen_width` and `clear_drawing` in Python) change it: in a rule only the visited mote's, in the setup any mote's, and never in a metric. A free mote that moves with its pen down draws a stroke from where it was to where it went, between cell centres on a lattice and between the points themselves in a continuous space, the shorter way round a wrapped axis and split at its seam. A synchronous rule draws each mote's last move as the pass ends, in order of mote id, and a clear in it removes the strokes drawn before the pass. The colour is a class of the renderer's palette counted from 0, a whole number below 2^32, so the renderer keeps it legible on its own background, and the width is finite and positive in the units of the space. A world's `strokes()` is its drawing, that of the tier its `space` describes in a model of tiers, and a snapshot holds it. On the command line `motes run --drawing` prints the drawing as the final line's `strokes`, and `motes digest` covers it because it hashes the snapshot.

Lists of numbers are plain arrays in TypeScript and lists of floats in Python, treated as values: no function changes the list it is given, and `withAppended` and `withItemAt` return a new one. They are read and made through functions so that the two languages agree: `lengthOf`, `itemAt`, `withAppended`, `withItemAt`, `ascending`, `takeFirst`, `includesValue` and `without`. An index is a whole number from 0 below the length and never counts from the end, `ascending` is a total order (minus zero before plus zero, NaN last, ties in their original order) on a copy. `includesValue` and `without` compare by IEEE equality, so NaN is never found and minus zero equals plus zero.

`attempts(limit, until)` gives the passes of a loop that repeats until a condition holds (`for (const pass of attempts(100, () => placed >= 5))`, `for pass in attempts(100, lambda: placed >= 5)`). The condition is tested before each pass, so a draw in it happens once per test and the loop leaves as soon as it is true. At most `limit` passes run, and a condition still false after them is an error in both languages, never a silent exit. Because the loop is the language's own, `break` and `continue` in its body keep their meaning.

`TICK_WORK_BUDGET` is the most steps of work a tick may do, the same number in TypeScript, Python and the engine. The loop helpers (`attempts`, `range`/`upto`), the list helpers and the lists of motes a kind or a mote makes spend steps as the document guide lists (`docs/document.md`), the engine spends one for each mote a rule visits, and a tick that passes the budget fails with `a tick ran past its work budget of 16777216 steps` (`RangeError` in TypeScript, `ValueError` in Python). The setup, each tick and each reading of the metrics have a budget of their own, and a helper called outside them spends nothing. The table's `work` rows give what each helper spends, and the tests run a tick that ends exactly on the budget and one that passes it by a step.

A mote's type carries the fields of its own kind: `Mote<F>` has `neighbours` and `within` giving `MoteList<F>`, so a list of patches made with `emptyMotes(patches)` and one the engine gave are the same type, and the functions that take a mote of any kind (`cellIndex`, `spawn`, `transfer`, `moveTo`) take a `MoteReference`, which every mote is. `cell` has the fields of no kind in particular; `PatchKind.at(cellIndex(mote))` is the patch under a mote with its kind's fields. A local that starts as an empty list of numbers needs its type written (`let seen: number[] = []`), since TypeScript cannot read one from no elements.

A model builds a list of motes with `emptyMotes(kind)` and `withAppended`, which gives a list of the engine's own type, so `sum`, `countWhere`, `best` and iteration work on it as on a list the engine gave. `itemAt`, `withItemAt`, `takeFirst`, `includesValue` and `without` take lists of motes as well as lists of numbers: `itemAt` never counts from the end (a list's own `at` does), `includesValue` finds a mote by identity, the same kind and slot, and `without` leaves out the motes of the second list by it, keeping the first list's order.

## How a ring is drawn

A model of tiers with a topopolis says how it is drawn with `projection`: the `ring`, the `window` that simulates some of its segments in detail and the `segment` of the ring each of them is, the `focus` parameter, the fields of each body's `temperature`, `alert` and `population`, the `day`, `climate` and `template` of any segment, and what the window's fields are `elsewhere`. Each member but the ring is optional, and what is left out is not shown.

Save this as `ring.ts` and run `node ring.ts`:

```ts
import { f64, model, sin } from "@mearman/motes-wasm/model";

const SEGMENTS = 12;
const m = model("ring-view");
const sky = m.tier("sky");
const ring = m.tier("ring");
const window = m.tier("window");

// A star, a ring of twelve segments around it, and a window that simulates three of them in cells of their own.
sky.ringSystem({
  bodies: [{ angle: 0, au: 0, kind: "star", name: "Sun", speed: 0 }],
  ring,
  sectors: 4,
  spin: 0.01,
  star: "Sun",
});
ring.topopolis(SEGMENTS, 1, 1, 1);
window.topopolis(3, 4, 1, 1);
const body = sky.patches("body", { heat: f64(1) });
ring.patches("segment", { heat: f64(1) });
const patch = window.patches("patch", { water: f64(1) });
const chosen = m.integer("chosen", { initial: 5, min: 0, max: SEGMENTS - 1 });
m.layer(patch.water, "Water", "water");

m.projection({
  ring,
  window,
  segment: (local) => (chosen.value + local - 1 + SEGMENTS) % SEGMENTS,
  focus: chosen,
  temperature: body.heat,
  day: (segment) => (sin(segment / 2) + 1) / 2,
  elsewhere: [[patch.water, (segment, axial) => segment + axial / 4]],
});

export const build = m.build;

const world = build(7);
// The window simulates segment 5, so its own water is drawn there; segment 9 is outside it, so `elsewhere` gives the water.
console.log(world.segmentFrame(5, "water")?.values);
console.log(world.segmentFrame(9, "water")?.values);
```

It prints:

```text
[ 1, 1, 1, 1 ]
[ 9, 9.25, 9.5, 9.75 ]
```

Its functions may read the world as a metric does, change nothing, and run only when a frame or an inspected cell is asked for. A ring no `projection` names, in a model that declares none or beside the one it does, is drawn from its own cells in every segment. The star system drawn around a ring is the one whose `ring` it is.

## Generated fields

`generated(chunkSize, fn)` declares a field of a patch kind whose value in a cell is `fn(me)`, computed from the cell when something first looks at its chunk of `chunkSize` consecutive cells, and never stored. `fn` is a pure function of the cell's position, the parameters and the seed: it may read `me.position`, `seed()`, parameters and the noise functions, and it refuses to read a field, draw, read the tick or write. Because chunks are realised lazily and in any order, a generator that was not pure would give a different world depending on who looked first.

A rule or the setup may still write a generated field. A write is kept as an edit that replaces the generated value in that cell, in snapshots as well, so an agent that digs a generated terrain changes only the cells it dug and a restored world reads the same heights. The engine's own generated models (the terrain family, sugarscape) are built the same way.

## The world a build returns

A built world has the surface of a registered model's world, so a renderer treats them alike: `values`, `layers`, `agentLayers`, `tick`, `step`, `run`, `metrics`, `serialise`, `restore`, `space`, `cellContaining`, `centreOf`, `tierView`, the layer readout, the agent readout and, for a model with a topopolis, `orbitalFrame`, `segmentFrame`, `segmentStrokes` and `inspectSegmentCell`. `space` describes the ring its `projection` declares, or else the tier of its first layer, or the first tier of a model without layers (a star system standing for its ring), and leaves out the centres of a space of more than 65,536 cells, whose cells `centreOf` places one at a time. `tierView(kind)` gives the same `space`, `cellContaining`, `centreOf`, `strokes` and `layers`, and the ring's members, for the tier that kind is drawn on, which is how a renderer draws a layer on its own space, with the tier's `name`; `tierViews` gives every tier that holds a kind, the primary one first and a window standing as its ring, which is how a renderer finds the tiers no layer draws; the members of the world itself are those of its primary tier, the one `space` describes. `segmentFrame` given `undefined` (in Python nothing) for the layer gives the segment's shape and motes with NaN for the value of every cell, so a ring without a layer is drawn too. The frame's `agents` are the motes of each agent layer in the segment, those of the window and those of the ring itself, and an `orbitalFrame` has the star system's in the same form at positions in astronomical units. `segmentStrokes` gives the drawings a segment shows, that of the window that simulates it and that of the ring, each with every stroke its tier holds and the shape of the tier's segments, since the two may be in cells of different sizes. `agentLayers` lists the layers declared, then one for each free kind no layer draws, named for the kind and in the first class no other agent layer has. A cell layer of a free kind shows, in a segment as on any other space, the mean over the motes in each cell. A world holds no engine memory beyond what the garbage collector frees, and it refuses further use once disposed.

## Differences between the languages

The members are the same; only spelling differs. Python writes camel case as snake case, a name that would shadow a builtin is spelt another way, and a list's length is the call `len()`. These are the names that differ, and every other member has one name in both languages:

| TypeScript             | Python                   |
| ---------------------- | ------------------------ |
| `abs`                  | `absolute`               |
| `agentData`            | `agents`                 |
| `agentLayer`           | `agent_layer`            |
| `agentLayers`          | `agent_layers`           |
| `byCell`               | `by_cell`                |
| `cellContaining`       | `cell_containing`        |
| `cellIndex`            | `cell_index`             |
| `cellOf`               | `cell_of`                |
| `cellsWithin`          | `cells_within`           |
| `centreOf`             | `centre_of`              |
| `clearDrawing`         | `clear_drawing`          |
| `countWhere`           | `count_where`            |
| `dispose`              | `close`                  |
| `emptyMotes`           | `empty_motes`            |
| `firstOccupant`        | `first_occupant`         |
| `fractalNoise`         | `fractal_noise`          |
| `groupSizes`           | `group_sizes`            |
| `includesValue`        | `includes_value`         |
| `inspectSegmentCell`   | `inspect_segment_cell`   |
| `itemAt`               | `item_at`                |
| `layerBytes`           | `layer_bytes`            |
| `layerData`            | `layer`                  |
| `length`               | `len()`                  |
| `lengthOf`             | `length_of`              |
| `lightDelay`           | `light_delay`            |
| `linkDelays`           | `link_delays`            |
| `linkTargets`          | `link_targets`           |
| `max`                  | `maximum`                |
| `meanNearestNeighbour` | `mean_nearest_neighbour` |
| `min`                  | `minimum`                |
| `moveTo`               | `move_to`                |
| `neighboursOf`         | `neighbours_of`          |
| `occupantsAt`          | `occupants_at`           |
| `orbitalFrame`         | `orbital_frame`          |
| `orbitPosition`        | `orbit_position`         |
| `penDown`              | `pen_down`               |
| `penUp`                | `pen_up`                 |
| `pow`                  | `power`                  |
| `range`                | `upto`                   |
| `ringSystem`           | `ring_system`            |
| `segmentFrame`         | `segment_frame`          |
| `segmentStrokes`       | `segment_strokes`        |
| `setPenColour`         | `set_pen_colour`         |
| `setPenWidth`          | `set_pen_width`          |
| `smallWorld`           | `small_world`            |
| `takeFirst`            | `take_first`             |
| `tierCount`            | `tier_count`             |
| `tierSpace`            | `tier_space`             |
| `tierView`             | `tier_view`              |
| `tierViews`            | `tier_views`             |
| `valueNoise`           | `value_noise`            |
| `withAppended`         | `with_appended`          |
| `withItemAt`           | `with_item_at`           |

Declarations take an options object in TypeScript and keywords in Python, with `min` and `max` spelt `minimum` and `maximum`. A rule is a call in TypeScript and a decorator in Python, and Python also lets you assign a field (`me.alive = 1`) as well as call `set`.

Every number is a double in both languages: Python's `tick`, `count`, `below`, `upto` and a list's `count_where` give floats, and the members that take a count (`below`, `upto`, `within`) accept a whole float, so no arithmetic in Python is integer arithmetic. A division by zero is IEEE in both: `divide` gives an infinity or NaN in Python as `/` does in TypeScript, where it is the plain operator. A Python operation whose builtin differs from IEEE or from the engine is never relied on; the model API has a function for it (`divide`, `fmod`, `sqrt`, `nearest`, `minimum`, `maximum`, `power`, `floor` and `ceil`), and a function added later (`exp`, `log`) takes the engine's own implementation.

## How it is tested

One table of members, in `test/fixtures/model-api-members.json`, lists every member under its TypeScript and Python names. Each language's tests check that its API has exactly the listed members and that every member has a case, so a member added to one language without the other fails. Life and forest fire are written against the API in both languages and must have the registered model's definition, metrics, layers and snapshot digest.
