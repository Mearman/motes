"""Conway's Game of Life on a torus, declared with the model API.

A dead cell with exactly three living neighbours is born, a living cell with two or three survives,
and every other cell is dead next tick.

Every cell reads the state from the start of the tick, so the rule is synchronous.

The same seed gives the same world as the engine's registered model.
"""

from motes.model import ModelMote, chance, count, model, total, u8

SIZE_DEFAULT = 48
SIZE_MIN = 8
SIZE_MAX = 256
DENSITY_DEFAULT = 0.3
BIRTH_COUNT = 3
SURVIVAL_COUNT = 2
BASELINE_TICKS = 60
# Separates the stream that scatters the initial cells from the world's own stream.
INITIAL_STATE_SALT = 0x2A2A

life = model(
    "life",
    baseline_ticks=BASELINE_TICKS,
    category="lattice",
    summary=(
        "Conway's Game of Life on a torus: births, survival and death"
        " from the count of living neighbours."
    ),
    title="Game of Life",
)
density = life.real("density", initial=DENSITY_DEFAULT, minimum=0, maximum=1)
size = life.integer("size", initial=SIZE_DEFAULT, minimum=SIZE_MIN, maximum=SIZE_MAX)
life.torus([size, size], "moore")
cell = life.patches("cell", alive=u8(0))


@life.setup(INITIAL_STATE_SALT)
def setup() -> None:
    """Scatter the living cells."""
    for each in cell.all():
        each.set(cell.alive, 1 if chance(density.value) else 0)


@life.rule("life", cell, "synchronous")
def life_rule(me: ModelMote) -> None:
    """Apply the birth and survival counts."""
    neighbours = me.neighbours().sum(cell.alive)
    survives = me.alive == 1 and neighbours == SURVIVAL_COUNT
    me.set(cell.alive, 1 if neighbours == BIRTH_COUNT or survives else 0)


life.metric("alive", lambda: total(cell.alive))
life.metric("density", lambda: total(cell.alive) / count(cell))
life.layer(cell.alive, "Alive", "binary", (0, 1))

definition = life.definition
build = life.build
