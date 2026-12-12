"""Conway's Game of Life on a torus.

A dead cell with exactly three living neighbours is born, a living cell with two or three survives,
and every other cell is dead next tick. Every cell reads the state from the start of the tick, so
the rule is applied synchronously. The same seed gives the same world as the registered model
and the TypeScript source.
"""

import motes

SIZE_DEFAULT = 48
DENSITY_DEFAULT = 0.3
BIRTH_COUNT = 3
SURVIVAL_COUNT = 2
# Separates the stream that scatters the initial cells from the world's own stream.
INITIAL_STATE_SALT = 0x2A2A


def build(seed: int, size: int = SIZE_DEFAULT, density: float = DENSITY_DEFAULT) -> motes.World:
    """Build the world: a torus of cells, each alive with probability `density`."""
    space = motes.CubicLattice([motes.Axis(size, wrap=True), motes.Axis(size, wrap=True)], "moore")

    def life(mote: motes.Mote, context: motes.Context) -> None:
        neighbours = 0.0
        for cell in context.space.neighbours(mote.slot):
            neighbours += context.read("cell", cell, "alive")
        alive = mote.get("alive") == 1
        born = neighbours == BIRTH_COUNT or (alive and neighbours == SURVIVAL_COUNT)
        mote.set("alive", 1 if born else 0)

    spec = motes.WorldSpec(
        space,
        seed,
        [motes.Kind("cell", anchored=True, fields={"alive": motes.Field("u8")})],
        [motes.System("life", "cell", "synchronous", life)],
    )
    world = motes.World(spec)
    scatter = motes.Rng(seed ^ INITIAL_STATE_SALT)
    for cell in range(space.cell_count):
        world.write("cell", cell, "alive", 1 if scatter.next_float() < density else 0)
    return world
