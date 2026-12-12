"""Heat conducting between the cells of a torus, with the total exactly conserved.

Each cell gives a share of its excess heat to every cooler neighbour through the engine's conserved
transfers, so the total heat never changes by a single quantum.
"""

import motes

SIZE_DEFAULT = 32
CONDUCTIVITY_DEFAULT = 0.2
HEAT_DEFAULT = 1000.0
QUANTUM = motes.exact_power_of_two(-10)


def build(
    seed: int,
    size: int = SIZE_DEFAULT,
    conductivity: float = CONDUCTIVITY_DEFAULT,
    heat: float = HEAT_DEFAULT,
) -> motes.World:
    """Build the world: a cold torus with one hot cell in the middle."""
    space = motes.CubicLattice(
        [motes.Axis(size, wrap=True), motes.Axis(size, wrap=True)],
        "von-neumann",
    )

    def conduct(mote: motes.Mote, context: motes.Context) -> None:
        own = mote.get("temperature")
        for neighbour in context.space.neighbours(mote.slot):
            excess = own - context.read("cell", neighbour, "temperature")
            if excess > 0:
                context.transfer("temperature", mote.slot, neighbour, conductivity * excess)

    temperature = motes.Field("f64", quantum=QUANTUM)
    spec = motes.WorldSpec(
        space,
        seed,
        [motes.Kind("cell", anchored=True, fields={"temperature": temperature})],
        [motes.System("conduction", "cell", "synchronous", conduct)],
    )
    world = motes.World(spec)
    middle = size // 2
    world.write("cell", middle + middle * size, "temperature", heat)
    return world
