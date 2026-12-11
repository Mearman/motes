# Copyright 2026 Joseph Mearman
"""The example of the package README, run by test_api so it cannot rot."""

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
