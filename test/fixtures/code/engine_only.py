"""Conway's Game of Life built as a `World` with the engine alone, not the model API.

The app opens this code and runs it for its tick and digest, but cannot run it on the stage, which
needs a model's layers and metrics.
"""

import motes

SIZE = 48
BIRTH_COUNT = 3
SURVIVAL_COUNT = 2


def life(mote: motes.Mote, context: motes.Context) -> None:
    """Apply the birth and survival counts."""
    neighbours = sum(
        context.read("cell", cell, "alive") for cell in context.space.neighbours(mote.slot)
    )
    survives = mote.get("alive") == 1 and neighbours == SURVIVAL_COUNT
    mote.set("alive", 1 if neighbours == BIRTH_COUNT or survives else 0)


def build(seed: int) -> motes.World:
    """Build the world: a torus of dead cells but for a blinker."""
    space = motes.CubicLattice(
        [motes.Axis(SIZE, wrap=True), motes.Axis(SIZE, wrap=True)],
        "moore",
    )
    world = motes.World(
        motes.WorldSpec(
            space,
            seed,
            [motes.Kind("cell", anchored=True, fields={"alive": motes.Field("u8")})],
            [motes.System("life", "cell", "synchronous", life)],
        ),
    )
    for cell in range(BIRTH_COUNT):
        world.write("cell", cell, "alive", 1)
    return world
