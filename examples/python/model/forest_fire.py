"""Trees grow on empty ground, lightning ignites them and fire spreads, declared with the model API.

The same seed gives the same world as the engine's registered model.
"""

from motes.model import ModelMote, chance, count, i32, model, total, u8

SIZE_DEFAULT = 48
SIZE_MIN = 8
SIZE_MAX = 256
DENSITY_DEFAULT = 0.5
GROWTH_DEFAULT = 0.01
GROWTH_MAX = 0.2
LIGHTNING_DEFAULT = 0.0001
LIGHTNING_MAX = 0.01
BASELINE_TICKS = 200
# Separates the stream that scatters the initial trees from the world's own stream.
INITIAL_STATE_SALT = 0x3F3F

EMPTY = 0
TREE = 1
BURNING = 2

forest = model(
    "forest-fire",
    baseline_ticks=BASELINE_TICKS,
    category="lattice",
    summary=(
        "A forest on a torus where trees grow, lightning ignites them at random and fire spreads"
        " to neighbouring trees, leaving empty ground."
    ),
    title="Forest fire",
)
density = forest.real("density", initial=DENSITY_DEFAULT, minimum=0, maximum=1)
growth = forest.real("growth", initial=GROWTH_DEFAULT, minimum=0, maximum=GROWTH_MAX)
lightning = forest.real("lightning", initial=LIGHTNING_DEFAULT, minimum=0, maximum=LIGHTNING_MAX)
neighbourhood = forest.choice(
    "neighbourhood", initial="von-neumann", choices=["von-neumann", "moore"]
)
size = forest.integer("size", initial=SIZE_DEFAULT, minimum=SIZE_MIN, maximum=SIZE_MAX)
forest.torus([size, size], neighbourhood)
cell = forest.patches("cell", burnt=i32(0), state=u8(EMPTY))


@forest.setup(INITIAL_STATE_SALT)
def setup() -> None:
    """Scatter the trees."""
    for each in cell.all():
        each.set(cell.state, TREE if chance(density.value) else EMPTY)


@forest.rule("forest-fire", cell, "synchronous")
def burn(me: ModelMote) -> None:
    """Burn out, grow, or catch fire from a neighbour or lightning."""
    if me.state == BURNING:
        me.set(cell.state, EMPTY)
        return
    if me.state == EMPTY:
        if chance(growth.value):
            me.set(cell.state, TREE)
        return
    ignited = me.neighbours().count_where(cell.state, BURNING) > 0
    if ignited or chance(lightning.value):
        me.set(cell.state, BURNING)
        me.set(cell.burnt, me.burnt + 1)


forest.metric("burning", lambda: cell.all().count_where(cell.state, BURNING))
forest.metric("burnt", lambda: total(cell.burnt))
forest.metric("treeFraction", lambda: cell.all().count_where(cell.state, TREE) / count(cell))
forest.layer(cell.state, "Forest", "categorical", (EMPTY, BURNING))

definition = forest.definition
build = forest.build
