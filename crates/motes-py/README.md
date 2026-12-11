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

## Licence

MIT
