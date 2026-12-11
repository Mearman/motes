# Copyright 2026 Joseph Mearman
"""The model scripts/consumer-smoke.sh runs from a clean environment, as in the other languages."""

import struct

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
MODEL_SIZE = 16
MODEL_SEED = 1
MODEL_TICKS = 10


def smoke_digest() -> str:
    """Run heat on a torus with walkers, and the Game of Life; return both runs' digests."""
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
    metrics = motes.models.evaluate("life", seed=MODEL_SEED, ticks=MODEL_TICKS, size=MODEL_SIZE)
    bits = b"".join(struct.pack("<d", metrics[name]) for name in sorted(metrics))
    return f"{fnv1a(world.serialise())} {fnv1a(bits)}"


def fnv1a(data: bytes) -> str:
    """Hash some bytes with 64-bit FNV-1a, as 16 hex digits."""
    digest = FNV_OFFSET
    for byte in data:
        digest = ((digest ^ byte) * FNV_PRIME) & SIXTY_FOUR_BITS
    return f"{digest:016x}"
