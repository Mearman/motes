"""Boids flocking on a torus.

Each boid steers away from close neighbours, toward their mean velocity and toward their centre,
then moves. Positions wrap with the same floating-point steps as the registered model and the
TypeScript source, so the same seed gives the same world.
"""

import math

import motes

SIZE_DEFAULT = 24
COUNT_DEFAULT = 60
VISION_DEFAULT = 3
SPEED_LIMIT_DEFAULT = 0.4
SEPARATION_DISTANCE_DEFAULT = 1.5
SEPARATION_DEFAULT = 0.4
ALIGNMENT_DEFAULT = 0.3
COHESION_DEFAULT = 0.1
INITIAL_STATE_SALT = 0xF10C


def wrap_coordinate(value: float, size: float) -> float:
    """Wrap a coordinate onto the torus, as TypeScript's `((value % size) + size) % size`."""
    return math.fmod(math.fmod(value, size) + size, size)


def wrap_delta(difference: float, size: float) -> float:
    """The shortest signed difference between two coordinates on the torus."""
    half = size / 2
    if difference > half:
        return difference - size
    if difference < -half:
        return difference + size
    return difference


def limited(vx: float, vy: float, limit: float) -> tuple[float, float]:
    """A velocity no faster than the limit, in the same direction."""
    speed = motes.hypot(vx, vy)
    if speed > limit:
        return vx / speed * limit, vy / speed * limit
    return vx, vy


def build(seed: int, size: int = SIZE_DEFAULT, count: int = COUNT_DEFAULT) -> motes.World:
    """Build the world: `count` boids at random places and headings."""
    vision = VISION_DEFAULT
    speed_limit = SPEED_LIMIT_DEFAULT
    reach = SEPARATION_DISTANCE_DEFAULT
    space = motes.CubicLattice([motes.Axis(size, wrap=True), motes.Axis(size, wrap=True)], "moore")

    def steer(mote: motes.Mote, context: motes.Context) -> None:
        cell = mote.cell
        if cell is None:
            raise ValueError("a boid has left the torus")
        x, y = mote.get("x"), mote.get("y")
        seen = 0
        velocity_x = velocity_y = offset_x = offset_y = push_x = push_y = 0.0
        for near in context.space.cells_within(cell, vision):
            for other in context.occupants("boid", near):
                if other == mote.slot:
                    continue
                dx = wrap_delta(context.read("boid", other, "x") - x, size)
                dy = wrap_delta(context.read("boid", other, "y") - y, size)
                distance = motes.hypot(dx, dy)
                seen += 1
                velocity_x += context.read("boid", other, "vx")
                velocity_y += context.read("boid", other, "vy")
                offset_x += dx
                offset_y += dy
                if 0 < distance < reach:
                    push = (reach - distance) / (reach * distance)
                    push_x -= dx * push
                    push_y -= dy * push
        vx, vy = mote.get("vx"), mote.get("vy")
        drive = SEPARATION_DEFAULT * speed_limit
        steer_x, steer_y = push_x * drive, push_y * drive
        if seen > 0:
            steer_x += ALIGNMENT_DEFAULT * (velocity_x / seen - vx)
            steer_y += ALIGNMENT_DEFAULT * (velocity_y / seen - vy)
            pull = COHESION_DEFAULT * speed_limit / (vision * seen)
            steer_x += offset_x * pull
            steer_y += offset_y * pull
        vx, vy = limited(vx + steer_x, vy + steer_y, speed_limit)
        next_x, next_y = wrap_coordinate(x + vx, size), wrap_coordinate(y + vy, size)
        for field, value in (("vx", vx), ("vy", vy), ("x", next_x), ("y", next_y)):
            mote.set(field, value)
        mote.move_to([next_x, next_y])

    boid = motes.Kind("boid", fields={name: motes.Field("f64") for name in ("vx", "vy", "x", "y")})
    world = motes.World(
        motes.WorldSpec(space, seed, [boid], [motes.System("steer", "boid", "synchronous", steer)])
    )
    scatter = motes.Rng(seed ^ INITIAL_STATE_SALT)
    for _ in range(count):
        x = scatter.next_float() * size
        y = scatter.next_float() * size
        vx, vy = limited(
            (scatter.next_float() * 2 - 1) * speed_limit,
            (scatter.next_float() * 2 - 1) * speed_limit,
            speed_limit,
        )
        world.spawn("boid", [x, y], {"vx": vx, "vy": vy, "x": x, "y": y})
    return world
