# Copyright 2026 Joseph Mearman
"""The model scripts/consumer-smoke.sh runs from a clean environment, as in the other languages."""

import motes

SIDE = 8
SEED = 42
QUANTUM = 0.0625
SHARE = 8
HEAT = 100.0
WALKERS = 4
STEP_CHOICES = 3
TICKS = 20
FNV_OFFSET = 0xCBF29CE484222325
FNV_PRIME = 0x100000001B3
SIXTY_FOUR_BITS = 0xFFFFFFFFFFFFFFFF


def smoke_digest() -> str:
    """Run heat spreading on a torus with random walkers; return the snapshot's FNV-1a digest."""
    space = motes.CubicLattice([motes.Axis(SIDE, wrap=True), motes.Axis(SIDE, wrap=True)], "moore")

    def spread(mote: motes.Mote, context: motes.Context) -> None:
        share = mote.get("heat") / SHARE
        for neighbour in space.neighbours(mote.slot):
            context.transfer("heat", mote.slot, neighbour, share)

    def walk(mote: motes.Mote, context: motes.Context) -> None:
        x, y = mote.position
        step_x = context.rng.next_int(STEP_CHOICES)
        step_y = context.rng.next_int(STEP_CHOICES)
        mote.move_to([x + step_x - 1, y + step_y - 1])
        mote.set("steps", mote.get("steps") + 1)

    cell = motes.Kind("cell", anchored=True, fields={"heat": motes.Field("f64", quantum=QUANTUM)})
    walker = motes.Kind("walker", fields={"steps": motes.Field("i32")})
    systems = [
        motes.System("spread", "cell", "synchronous", spread),
        motes.System("walk", "walker", "sequential", walk),
    ]
    world = motes.World(motes.WorldSpec(space, SEED, [cell, walker], systems))
    world.write("cell", 0, "heat", HEAT)
    for index in range(WALKERS):
        world.spawn("walker", [float(index), float(index + index)])
    world.run(TICKS)
    digest = FNV_OFFSET
    for byte in world.serialise():
        digest = ((digest ^ byte) * FNV_PRIME) & SIXTY_FOUR_BITS
    return f"{digest:016x}"
