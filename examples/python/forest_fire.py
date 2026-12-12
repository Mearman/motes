"""A forest fire on a torus.

Trees grow on empty ground, lightning ignites them at random and fire spreads to neighbouring trees,
leaving empty ground. The same seed gives the same world as the registered model and the
TypeScript source.
"""

import motes

SIZE_DEFAULT = 48
DENSITY_DEFAULT = 0.5
GROWTH_DEFAULT = 0.01
LIGHTNING_DEFAULT = 0.0001
INITIAL_STATE_SALT = 0x3F3F

EMPTY = 0
TREE = 1
BURNING = 2


def build(
    seed: int,
    size: int = SIZE_DEFAULT,
    density: float = DENSITY_DEFAULT,
    growth: float = GROWTH_DEFAULT,
    lightning: float = LIGHTNING_DEFAULT,
) -> motes.World:
    """Build the world: a torus of empty ground and trees, none of them burning."""
    space = motes.CubicLattice(
        [motes.Axis(size, wrap=True), motes.Axis(size, wrap=True)],
        "von-neumann",
    )

    def burn(mote: motes.Mote, context: motes.Context) -> None:
        state = mote.get("state")
        if state == BURNING:
            mote.set("state", EMPTY)
            return
        if state == EMPTY:
            if context.rng.next_float() < growth:
                mote.set("state", TREE)
            return
        ignited = any(
            context.read("cell", neighbour, "state") == BURNING
            for neighbour in context.space.neighbours(mote.slot)
        )
        if ignited or context.rng.next_float() < lightning:
            mote.set("state", BURNING)
            mote.set("burnt", mote.get("burnt") + 1)

    cell = motes.Kind(
        "cell",
        anchored=True,
        fields={"burnt": motes.Field("i32"), "state": motes.Field("u8", EMPTY)},
    )
    world = motes.World(
        motes.WorldSpec(space, seed, [cell], [motes.System("forest-fire", "cell", "synchronous", burn)])
    )
    scatter = motes.Rng(seed ^ INITIAL_STATE_SALT)
    for slot in range(space.cell_count):
        world.write("cell", slot, "state", TREE if scatter.next_float() < density else EMPTY)
    return world
