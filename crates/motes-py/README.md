# motes

The [motes](https://github.com/Mearman/motes) engine for Python: agent-based modelling with one primitive for agents and environment, in any number of dimensions, deterministic to the last bit on every platform. The engine is the Rust crate `motes`, compiled into native wheels for Linux, macOS and Windows (one `abi3` wheel per platform serves Python 3.9 and later); behaviours are Python callables it calls once per mote.

```sh
uv add motes
```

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
```

A behaviour receives a `mote` and a `context`. One mote object is reused for every mote of a pass and is valid only during its call; the context reads and writes other motes, draws from the world's generator (`context.rng`, the only source of randomness a behaviour may use), transfers conserved quantities and spawns motes. Snapshots are `bytes`: `world.serialise()` and `World.restore(spec, snapshot)`.

`World.step` and `World.run` release the interpreter lock while the engine works and take it back for each behaviour call, so other threads progress. A world runs one call at a time: calling a method of a world while it is running (from one of its own behaviours, or from another thread) raises `RuntimeError` rather than waiting. Engine refusals raise subclasses of `motes.MotesError` (a `ValueError`): `InvalidArgumentError`, `InvalidSpecError`, `UnknownKindError`, `UnknownFieldError`, `OutOfRangeError`, `NotAllowedError` and `SnapshotError`; an exception a behaviour raises reaches the caller of `step` or `run` unchanged.

The package ships type stubs (`motes.pyi`) and is checked with `mypy --strict`.

## Models, search and sensitivity

The engine's registered scenario models are `motes.models`, and parameter search and sensitivity analysis over them are `motes.search`. They are the Rust library's own, so a search here writes the same log, byte for byte, as the WebAssembly package `@mearman/motes-wasm` and the `motes` command line. Options and results are plain dicts and lists with the same keys as the WebAssembly package's (camelCase, such as `batchSize`), and every float keeps its bits, `-0.0` included. New models appear in `motes.models.list()` as soon as the engine registers them.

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
```

`motes.models.list()` gives each model's `id`, `title`, `summary`, `category`, `parameters` (each with its `kind`, `min` and `max` or `choices`, `scale` and `unit`), `defaults`, `baselineTicks`, `layers` and `agentLayers` (the layers of free motes drawn over the cells, as in the WebAssembly package); `motes.models.get(id)` gives one. `motes.models.create(id, values, *, seed, **values)` returns a `ModelWorld` with `step(ticks=1)`, `run(ticks)`, `tick`, `metrics()`, `serialise()`, `restore(snapshot)`, `space()` (dimensions, cell count, every cell's centre and a lattice's axis sizes), `layer(kind, field)`, `agent_layers` and `agents(index)` (an agent layer's living motes as lists aligned by mote: `slots`, flattened `positions`, and the `colour`, `size` and flattened `heading` fields it draws); runs release the interpreter lock. `motes.models.evaluate(id, *, seed, ticks=None, **values)` runs a model and returns its metrics.

A search's options name a `model` with fixed `values`, narrower `ranges` and `ticks` (or a `space` whose runs `evaluate(values, seed)` performs), the `objectives`, the `searcher` by name with its settings (`grid`, `random`, `latin-hypercube`, `sobol`, `annealing`, `genetic`, `nsga2`, `cmaes`, `bayesian`), the `budget`, `replicates`, `seed`, `batchSize` and a `shard` (`{"index": i, "count": n}`, numbered as the command line's `--shard i/n`). `motes.search.run(options, evaluate=None, *, on_batch=None)` returns the log, a list of dicts; `motes.search.outcome` also returns the evaluations. `motes.search.create(options)` drives a search a step at a time with `ask`, `tell` and `run_batch`, so runs can be spread over processes with `motes.search.evaluate_run(options, run)` and returned in any order, and the log is still the sequential one. `motes.search.merge(logs)` joins the logs of every shard. `motes.search.analyse(options, evaluate=None)` computes Morris (`{"name": "morris", "levels": ..., "trajectories": ...}`) or Sobol (`{"name": "sobol", "samples": ..., "resamples": ...}`) indices of one `metric`. The shapes of all of these are TypedDicts in `motes.types`. Errors are `motes.MotesError` subclasses with the engine's message.

## Licence

MIT
