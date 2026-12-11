# Copyright 2026 Joseph Mearman
"""The models and search example of the package README, run by test_scenarios so it cannot rot."""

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
