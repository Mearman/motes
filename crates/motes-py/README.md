# motes

The [motes](https://github.com/Mearman/motes) engine for Python: agent-based modelling with one primitive for agents and environment, in any number of dimensions, deterministic to the last bit on every platform. The engine is the Rust crate `motes`, compiled into native wheels for Linux, macOS and Windows (one `abi3` wheel per platform serves Python 3.10 and later); behaviours are Python callables it calls once per mote.

Install it in a virtual environment with `pip install motes`, or add it to a uv project (`uv init` makes one in an empty folder) with `uv add motes`.

Save this as `heat.py` and run `python heat.py` in the virtual environment, or `uv run python heat.py` in the uv project:

```python
import motes

SIDE = 16
QUANTUM = motes.exact_power_of_two(-10)
SHARE = 8
HEAT = 100.0
TICKS = 50

# Heat spreads between the cells of a torus; the total is conserved to the last bit.
space = motes.CubicLattice(
    [motes.Axis(SIDE, wrap=True), motes.Axis(SIDE, wrap=True)],
    "von-neumann",
)


def spread(mote: motes.Mote, context: motes.Context) -> None:
    """Give an eighth of the cell's heat to each neighbour."""
    share = mote.get("heat") / SHARE
    for neighbour in space.neighbours(mote.slot):
        context.transfer("heat", mote.slot, neighbour, share)


spec = motes.WorldSpec(
    space,
    1,
    [motes.Kind("cell", anchored=True, fields={"heat": motes.Field("f64", quantum=QUANTUM)})],
    [motes.System("spread", "cell", "synchronous", spread)],
)
world = motes.World(spec)
world.write("cell", 0, "heat", HEAT)
world.run(TICKS)
# A snapshot is bytes, and restores to a world that continues the identical run.
restored = motes.World.restore(spec, world.serialise())
restored.run(TICKS)
world.run(TICKS)

# The total is exactly the 100 put in.
total = world.total("cell", "heat")
# The restored world matches the original byte for byte.
identical = restored.serialise() == world.serialise()
print(total, identical)
```

It prints:

```text
100.0 True
```

A behaviour receives a `mote` and a `context`. One mote object is reused for every mote of a pass and is valid only during its call; the context reads and writes other motes, draws from the world's generator (`context.rng`, the only source of randomness a behaviour may use), transfers conserved quantities and spawns motes. Snapshots are `bytes`: `world.serialise()` and `World.restore(spec, snapshot)`.

Every mote holds a pen (`mote.pen`, a `motes.Pen`), up by default, in colour 0 and of width 1. `mote.pen_down()`, `mote.pen_up()`, `mote.set_pen_colour(colour)`, `mote.set_pen_width(width)` and `mote.clear_drawing()` change it from a behaviour, and `world.pen_down(kind, slot)` and the rest from outside a pass. A free mote that moves with its pen down adds a `motes.Stroke` to `world.strokes()`, crossing a wrapped axis the shorter way round and split at its seam; a synchronous pass draws as it ends, in order of mote id. The drawing is part of a snapshot.

`World.step` and `World.run` release the interpreter lock while the engine works and take it back for each behaviour call, so other threads progress. A world runs one call at a time: calling a method of a world while it is running (from one of its own behaviours, or from another thread) raises `RuntimeError` rather than waiting. Engine refusals raise subclasses of `motes.MotesError` (a `ValueError`): `InvalidArgumentError`, `InvalidSpecError`, `UnknownKindError`, `UnknownFieldError`, `OutOfRangeError`, `NotAllowedError` and `SnapshotError`; an exception a behaviour raises reaches the caller of `step` or `run` unchanged.

The package ships type stubs (`_motes.pyi`) and is checked with `mypy --strict`.

## Models, search and sensitivity

The engine's registered scenario models are `motes.models`, and parameter search and sensitivity analysis over them are `motes.search`. They are the Rust library's own, so a search here makes the same runs, with the same seeds, values and metrics to the bit, as the WebAssembly package `@mearman/motes-wasm` and the `motes` command line. Its records are shaped as the WebAssembly package's, not as the lines of the command line's log: `candidate` holds the `id` and the `values`, and there is no `index` or `link` (`motes.search.links` gives the links). Options and results are plain dicts and lists with the same keys as the WebAssembly package's (camelCase, such as `batchSize`), and every float keeps its bits, `-0.0` included. New models appear in `motes.models.list()` as soon as the engine registers them.

Save this as `search.py` and run `python search.py`:

```python
import motes

# Every registered model, with its parameters, defaults and layers, as plain data.
ids = [model["id"] for model in motes.models.list()]

# A model's world: step it, read its metrics and a layer to draw.
world = motes.models.create("life", seed=7, density=0.3, size=32)
world.run(20)
layer = world.layers[0]
cells = len(world.layer(layer["kind"], layer["field"])["values"])
density = world.metrics()["density"]

# A search over the model, with the same options the WebAssembly package takes.
options = {
    "model": "life",
    "values": {"size": 16},
    "ranges": {"density": {"min": 0.1, "max": 0.6}},
    "ticks": 10,
    "objectives": [{"name": "density", "direction": "maximise"}],
    "searcher": {"name": "genetic", "populationSize": 4},
    "budget": 16,
    "seed": 1,
}
log = motes.search.run(options)

# A step at a time, as a pool of worker processes would run it, records returning in any order.
search = motes.search.create(options)
while not search.done:
    runs = search.ask()
    search.tell([motes.search.evaluate_run(options, run) for run in reversed(runs)])
identical = search.outcome()["log"] == log

# Shards of the log, run apart and merged, give the log of the whole search.
shards = [motes.search.run({**options, "shard": {"index": i, "count": 2}}) for i in (1, 2)]
merged = motes.search.merge(shards) == log
print("life" in ids, cells, density, len(log), identical, merged)
```

It prints:

```text
True 1024 0.1787109375 16 True True
```

### Observing runs and judging replicates

`observe` samples a run from tick `from` and at every `every` ticks after it, and gives each metric statistics over the samples (`sheep.min`, `sheep.max`, `sheep.mean`, `sheep.sd`, `sheep.start`, `sheep.drift` and `sheep.crossings`), which an objective names like any other metric. `aggregate` says how the replicates of a candidate become one value: `"mean"`, or `"worst"` for the least favourable of them. Together they look for a behaviour that lasts under every seed, here sheep that never run low.

Save this as `lasting.py` and run `python lasting.py`:

```python
import motes

options = {
    "model": "predator-prey",
    "values": {"size": 16},
    "ranges": {"sheep_reproduction": {"min": 0.05, "max": 0.2}},
    "ticks": 60,
    "observe": {"from": 20, "every": 5},
    "objectives": [{"name": "sheep.min", "direction": "maximise"}],
    "searcher": {"name": "random"},
    "budget": 8,
    "replicates": 2,
    "aggregate": "worst",
    "seed": 1,
}
outcome = motes.search.outcome(options)

# The fewest sheep each candidate had in any sample, in each of its two runs.
for candidate in range(4):
    runs = [run for run in outcome["log"] if run["candidate"]["id"] == candidate]
    print(candidate, [run["metrics"]["sheep.min"] for run in runs])
```

It prints:

```text
0 [6.0, 0.0]
1 [4.0, 2.0]
2 [2.0, 1.0]
3 [0.0, 0.0]
```

### Analyses, models and options

A sensitivity analysis shards the same way as a search: `motes.search.analyse_shard({**analysis, "shard": {"index": i, "count": n}})` performs the runs of shard `i` of its design and returns their records, and `motes.search.merge_analysis(analysis, shards)` turns the records of all `n` shards into the indices that `motes.search.analyse(analysis)` gives.

`motes.models.list()` gives each model's `id`, `title`, `summary`, `category`, `parameters` (each with its `kind`, `min` and `max` or `choices`, `scale` and `unit`), `defaults`, `baselineTicks`, `layers` and `agentLayers` (the layers of free motes drawn over the cells, as in the WebAssembly package); `motes.models.get(id)` gives one. `motes.models.create(model_id, values=None, /, *, seed, **named)`, where a parameter is set in the `values` mapping or by name, returns a `ModelWorld` with `step(ticks=1)`, `run(ticks)`, `tick`, `metrics()`, `serialise()`, `restore(snapshot)`, `space()` (dimensions, cell count, every cell's centre and a lattice's axis sizes), `layer(kind, field)`, `agent_layers` and `agents(index)` (an agent layer's living motes as lists aligned by mote: `slots`, flattened `positions`, and the `colour`, `size` and flattened `heading` fields it draws); runs release the interpreter lock. `motes.models.evaluate(model_id, values=None, /, *, seed, ticks=None, **named)` runs a model and returns its metrics.

A search's options name a `model` with fixed `values`, narrower `ranges`, `ticks` and when to `observe` a run on its way (or a `space` whose runs `evaluate(values, seed)` performs), the `objectives`, the `searcher` by name with its settings (`grid`, `random`, `latin-hypercube`, `sobol`, `annealing`, `genetic`, `nsga2`, `cmaes`, `bayesian`), the `budget`, `replicates` and how they `aggregate`, `seed`, `batchSize` and a `shard` (`{"index": i, "count": n}`, numbered as the command line's `--shard i/n`). `motes.search.run(options, evaluate=None, *, on_batch=None)` returns the log, a list of dicts; `motes.search.outcome` also returns the evaluations. `motes.search.create(options)` drives a search a step at a time with `ask`, `tell` and `run_batch`, so runs can be spread over processes with `motes.search.evaluate_run(options, run)` and returned in any order, and the log is still the sequential one. `motes.search.merge(logs)` joins the logs of every shard. `motes.search.links(options, log, base_url=None)` gives the share link of every record, the `link` `motes search` writes in its row, and `motes.search.link(options, record)` that of one; `motes.models.link(model_id, values, seed=..., tick=0, base_url=None)` gives the link of any run of a model, the text `motes link` prints. `motes.search.analyse(options, evaluate=None)` computes Morris (`{"name": "morris", "levels": ..., "trajectories": ...}`) or Sobol (`{"name": "sobol", "samples": ..., "resamples": ...}`) indices of one `metric`. The shapes of all of these are TypedDicts in `motes.types`. Errors are `motes.MotesError` subclasses with the engine's message.

## Declaring a model

`motes.model` declares a model once, with parameters, a space, kinds, a setup, rules, metrics and layers, and builds worlds from it with the surface of a registered model's world. The WebAssembly package has the same members as `@mearman/motes-wasm/model`.

Save this as `life.py` and run `python life.py`:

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

`life.definition()` is the declaration as plain data, as `motes.models.get(id)` gives a registered model's. A world has `values`, `layers`, `agent_layers`, `tick`, `step`, `run`, `metrics`, `serialise`, `restore`, `space`, `cell_containing`, `layer`, `layer_bytes` and `agents`.

A division by zero raises in Python where TypeScript gives an infinity. The names that would shadow a builtin are `absolute`, `minimum`, `maximum`, `power` and `upto`. See [Declaring models](https://github.com/Mearman/motes/blob/main/docs/model-api.md) for every member.

## Licence

MIT
