"""Heaven's River: a three-tier coupled atlas in Eta Leporis.

Tier 0 is the star system (the star, six planets, 360 sectors of the topopolis and nine docks) with Boojum patrol craft and a conserved heat ledger. Tier 1 is the 1,800,000-segment topopolis, a sparse kind whose untouched segments are generated on demand and whose active segments follow the focus and the docks. Tier 2 is a three-segment interior cylinder with four counter-flowing rivers, storms, erosion and the Quinlan, wildlife, monorail and Crew motes. Signals travel at light speed between docks and between segments, and each coupling passes alerts down and results up.

The model API (`motes.model`) declares single-tier models, so this model is written with the engine's own world and atlas API, and its blocks view stays code-only. The same seed and values give the same atlas as the engine's registered model and the TypeScript source, bit for bit.
"""

import math
from typing import Callable, Mapping, Optional, Sequence

import motes

# The parameters in declaration order: (default, minimum, maximum). `segments` and `focusSegment` are whole numbers.
SEGMENTS_MAX = 1_800_000
SEGMENTS_MIN = 360
PARAMETERS = {
    "focusSegment": (900_000, 0, SEGMENTS_MAX - 1),
    "riverFlow": (1.0, 0.1, 2.0),
    "segments": (SEGMENTS_MAX, SEGMENTS_MIN, SEGMENTS_MAX),
    "stormIntensity": (0.7, 0.0, 2.0),
    "surveillance": (0.65, 0.0, 1.0),
    "techDrift": (0.35, 0.0, 1.0),
}
WHOLE_PARAMETERS = ("focusSegment", "segments")

# The kinds and fields.
BODY = "body"
BOOJUM = "boojum"
SEGMENT = "segment"
PATCH = "patch"
QUINLAN = "quinlan"
WILDLIFE = "wildlife"
MONORAIL = "monorail"
CREW = "crew"
ORBITAL_TIER = 0
MACRO_TIER = 1
INTERIOR_TIER = 2

HEAT = "heat"
WATER = "water"
ELEVATION = "elevation"
BAFFLE_LIGHT = "baffle_light"
WIND = "wind"
SURVEILLANCE = "surveillance"
TECH = "tech"
DIAPHRAGM = "diaphragm"
EROSION = "erosion"
ALERT = "alert"
RESISTANCE = "resistance"
POPULATION = "population"
TEMPLATE_ID = "template_id"
CLIMATE_ZONE = "climate_zone"
IR_SIGNATURE = "ir_signature"
STATION_KEEPING = "station_keeping"
VX = "vx"
VY = "vy"
VZ = "vz"
ROLE = "role"
STATE = "state"
SCALE = "scale"

# The power-of-two quantum of the conserved heat and water.
QUANTUM = 0.0625
# Ticks in each alternating day or night of the baffles.
DAY_HALF_PERIOD = 12
SECTORS = 360
# The first cell of the sectors in tier 0: the star, six planets, then the sectors, then the docks.
SECTOR_START = 7
DOCK_START = SECTOR_START + SECTORS
STAR_CELL = 0
QUIN_CELL = 2
SPARSE_CHUNK = 64
GENERATOR_CHUNK = 64
# Separates the stream that places the Boojums and interior motes from the world's own stream.
INITIAL_SALT = 0x48520001
SEGMENT_SALT = 0x1010
INTERIOR_SEGMENTS = 3
AXIAL_CELLS = 8
CIRC_CELLS = 16
RADIAL_SHELLS = 3
FOCUS_RADIUS = 4
MASK_32 = 0xFFFFFFFF
# How fast the ring of sectors precesses, in radians a tick.
RING_OMEGA = 0.0005
STAR_HEAT = 16_384.0
BODY_HEAT = 64.0
# How much of a dock's alert its relay carries.
DOCK_ALERT_GAIN = 1.0
# The heat the star sends out each tick.
RADIATION = 0.25

Values = Mapping[str, float]
Point3 = Sequence[float]


def js_round(value: float) -> float:
    """Round as JavaScript's `Math.round`: halves go up, and a small negative gives -0."""
    if not math.isfinite(value) or value == 0.0:
        return value
    if -0.5 <= value < 0.0:
        return -0.0
    floor = math.floor(value)
    return float(floor + 1) if value - floor >= 0.5 else float(floor)


def js_max(first: float, second: float) -> float:
    """The larger of two numbers as `Math.max`: NaN when either is NaN, and +0 above -0."""
    if math.isnan(first) or math.isnan(second):
        return math.nan
    if first > second:
        return first
    if first < second:
        return second
    return first if math.copysign(1.0, first) > 0 else second


def js_min(first: float, second: float) -> float:
    """The smaller of two numbers as `Math.min`: NaN when either is NaN, and -0 below +0."""
    if math.isnan(first) or math.isnan(second):
        return math.nan
    if first < second:
        return first
    if first > second:
        return second
    return first if math.copysign(1.0, first) < 0 else second


def clamp(value: float) -> float:
    """Keep a value within 0 to 1."""
    return js_min(1.0, js_max(0.0, value))


class Parameters:
    """The parameters of a world, each checked against its range."""

    def __init__(self, values: Values) -> None:
        for name in values:
            if name not in PARAMETERS:
                message = f"heavens-river has no parameter {name}"
                raise ValueError(message)
        chosen = {name: self._chosen(name, values) for name in PARAMETERS}
        self.segments = int(chosen["segments"])
        # `focusSegment` folded onto the ring of `segments`.
        self.focus = int(chosen["focusSegment"]) % self.segments
        self.river_flow = chosen["riverFlow"]
        self.storm_intensity = chosen["stormIntensity"]
        self.surveillance = chosen["surveillance"]
        self.tech_drift = chosen["techDrift"]

    @staticmethod
    def _chosen(name: str, values: Values) -> float:
        initial, minimum, maximum = PARAMETERS[name]
        value = values.get(name, initial)
        if not minimum <= value <= maximum:
            message = f"{name} is {value}, outside {minimum} to {maximum}"
            raise ValueError(message)
        if name in WHOLE_PARAMETERS and value != int(value):
            message = f"{name} is {value}, not a whole number"
            raise ValueError(message)
        return value


def day_phase(segment: int, tick: int) -> float:
    """Whether a segment is in its day phase: 1 by day and 0 by night, opposite in neighbours."""
    return 1.0 if (segment + tick // DAY_HALF_PERIOD) % 2 == 0 else 0.0


def sector_of(segment: int, segments: int) -> int:
    """The sector of the star system a segment belongs to, from 0 to 359."""
    return min((segment * SECTORS) // segments, SECTORS - 1)


def global_segment(focus: int, segments: int, local: int) -> int:
    """The segment of the global ring that 0, 1 or 2 of the interior window is."""
    if local == 0:
        return segments - 1 if focus == 0 else focus - 1
    return focus if local == 1 else (focus + 1) % segments


def baseline_segment_field(cell: int, segments: int, field: str, surveillance: float) -> float:
    """The value a field of a segment has before anything has changed it."""
    template = float(cell % 12)
    strand_span = max(segments // 3, 1)
    climate = float(((cell % strand_span) * 6) // strand_span)
    if field == TEMPLATE_ID:
        return template
    if field == CLIMATE_ZONE:
        return climate
    if field == HEAT:
        return js_round((288.0 + (climate * 2.0 + template * 0.25)) / QUANTUM) * QUANTUM
    if field == WATER:
        return js_round((4.0 + ((12.0 - template) * 0.125 + climate * 0.0625)) / QUANTUM) * QUANTUM
    if field == POPULATION:
        return 1.0 + template * 0.125
    if field == TECH:
        return 0.15 + (template / 11.0) * 0.2
    if field == ALERT:
        return surveillance * (0.1 + (template / 11.0) * 0.15)
    if field == RESISTANCE:
        return 0.08 + ((11.0 - template) / 11.0) * 0.12
    if field == EROSION:
        return 0.05 + climate * 0.02
    if field == DIAPHRAGM:
        return 1.0
    return 0.0


def baseline_elevation(axial: int, circ: int, shell: int) -> float:
    """The elevation of a cell of the interior before erosion: walls, river trenches and stays."""
    mountain = axial in (0, AXIAL_CELLS - 1)
    quadrant = circ % 4
    if mountain and quadrant == 1:
        return 1.5
    if mountain:
        return 8.5 if shell == 1 else 10.5
    if shell == 2:
        return 0.5
    if quadrant == 0:
        return 6.0
    return 2.0 if quadrant in (1, 2) else 4.5


def baseline_water(axial: int, circ: int, shell: int) -> float:
    """The water of a cell of the interior before the rivers move it."""
    if shell != 0:
        return 0.0
    quadrant = circ % 4
    if axial in (0, AXIAL_CELLS - 1) and quadrant != 1:
        return 0.5
    return 8.0 if quadrant in (1, 2) else 1.5


def baseline_heat(shell: int, segment: int, tick: int) -> float:
    """The heat of a cell of the interior at a tick."""
    day = day_phase(segment, tick)
    if shell == 0:
        return 288.0 + day * 8.0
    return 284.0 if shell == 1 else 296.0 - (1.0 - day) * 12.0


def real(initial: float) -> motes.Field:
    """A float field."""
    return motes.Field("f64", initial)


def byte(initial: float) -> motes.Field:
    """An unsigned byte field."""
    return motes.Field("u8", initial)


def conserved(initial: float) -> motes.Field:
    """A conserved float field, which only transfers change."""
    return motes.Field("f64", initial, quantum=QUANTUM)


def generated(
    field_type: str,
    initial: float,
    seed: int,
    generate: Callable[[int, object, int], float],
    quantum: Optional[float] = None,
) -> motes.Field:
    """A field computed from the cell when something first looks at its chunk."""
    return motes.Field(
        field_type, initial, quantum=quantum, generator=motes.Generator(seed, GENERATOR_CHUNK, generate)
    )


def free_kind(name: str, scale: float) -> motes.Kind:
    """The free kind of an interior mote: a role, a state, a glyph scale and a heading."""
    return motes.Kind(
        name,
        anchored=False,
        fields={
            ROLE: byte(0.0),
            STATE: byte(0.0),
            SCALE: real(scale),
            VX: real(0.0),
            VY: real(0.0),
            VZ: real(0.0),
        },
    )


def move_with_heading(mote: motes.Mote, to: Point3, heading: Point3) -> None:
    """Move a free mote and record a step as its heading."""
    mote.move_to(list(to))
    mote.set(VX, heading[0])
    mote.set(VY, heading[1])
    mote.set(VZ, heading[2])


def point3(values: Sequence[float]) -> Sequence[float]:
    """A point of the star system or the interior, which are three-dimensional."""
    if len(values) != 3:
        message = "a point of Heaven's River has three coordinates"
        raise ValueError(message)
    return values


def step_toward(start: Point3, end: Point3, fraction: float) -> Sequence[float]:
    """The point a fraction of the way from one point to another."""
    return [start[axis] + (end[axis] - start[axis]) * fraction for axis in range(3)]


def difference(end: Point3, start: Point3) -> Sequence[float]:
    """The step from `start` to `end`."""
    return [end[axis] - start[axis] for axis in range(3)]


# Tier 1: the topopolis, one cell per segment.


def macro_space(segments: int) -> motes.TopopolisSpace:
    """The topopolis the macro tier lives in."""
    return motes.TopopolisSpace(
        motes.TopopolisSpec(
            strands=3,
            twists=2,
            segments=segments,
            segment_length_miles=560.0,
            tube_radius_miles=56.0,
            orbit_radius_au=1.0,
            braid_radius_au=0.08,
            axial_cells=1,
            circumferential_cells=1,
            radial_shells=1,
        )
    )


def segment_system(space: motes.TopopolisSpace, parameters: Parameters) -> motes.System:
    """The rule of a segment.

    River and heat flow to its neighbours, technology, alert and resistance drift, the iris closes under alert, and alerts and monorail loads travel as signals. It visits only the segments near the focus and the docks.
    """
    river_flow = parameters.river_flow
    segments = parameters.segments
    surveillance = parameters.surveillance
    tech_drift = parameters.tech_drift

    def run(mote: motes.Mote, context: motes.Context) -> None:
        slot = mote.slot
        tick = context.tick
        phase = day_phase(slot, tick)
        diaphragm = mote.get(DIAPHRAGM)
        comms = 0.0
        transit = 0.0
        for signal in context.signals_here():
            value = signal.payload[0]
            if signal.channel == motes.CH_COMMS:
                comms += value
            else:
                transit += value
        following = (slot + 1) % segments
        previous = segments - 1 if slot == 0 else slot - 1
        flux = js_round((0.125 * river_flow * diaphragm) / QUANTUM) * QUANTUM
        if flux > 0.0:
            context.transfer(WATER, slot, following, flux)
            context.transfer(HEAT, slot, previous, QUANTUM)
        tech = mote.get(TECH)
        alert = mote.get(ALERT)
        resistance = mote.get(RESISTANCE)
        erosion = mote.get(EROSION)
        population = mote.get(POPULATION)

        drift = tech_drift * 0.02 * (0.5 + 0.5 * resistance)
        crackdown = surveillance * 0.015 * alert
        next_tech = clamp(tech + drift - crackdown + transit * 0.05)
        mote.set(TECH, next_tech)

        maintenance = 0.012 * (1.0 - alert * 0.25)
        rain = 0.01 * river_flow * (1.0 + 0.2 * phase)
        next_erosion = clamp(erosion + rain - maintenance)
        mote.set(EROSION, next_erosion)

        excess_tech = js_max(0.0, next_tech - 0.5)
        next_alert = clamp(alert * 0.96 + surveillance * 0.04 * excess_tech + comms * 0.1)
        mote.set(ALERT, next_alert)
        mote.set(RESISTANCE, clamp(resistance + 0.008 * excess_tech - crackdown * 0.5))
        mote.set(DIAPHRAGM, 0.25 if next_alert > 0.72 else 1.0)
        mote.set(POPULATION, js_max(0.25, population + 0.005 * phase - next_erosion * 0.004))

        if tick % 10 == 0 and next_alert > 0.2:
            comm_links = context.links(motes.CH_COMMS)
            if comm_links and comm_links[0].target != slot:
                link = comm_links[0]
                delay = space.light_delay_ticks(slot, link.target)
                context.emit(
                    motes.Signal(
                        tick + max(delay, 1),
                        slot,
                        link.target,
                        motes.CH_COMMS,
                        1,
                        [next_alert * 0.5, 0.0, 0.0, 0.0],
                    )
                )
        if tick % 12 == 0:
            rail_links = context.links(motes.CH_MONORAIL)
            if rail_links and rail_links[0].target != slot:
                link = rail_links[0]
                context.emit(
                    motes.Signal(
                        tick + max(link.delay, 1),
                        slot,
                        link.target,
                        motes.CH_MONORAIL,
                        2,
                        [next_tech * 0.25, 0.0, 0.0, 0.0],
                    )
                )

    return motes.System.active("segment_dynamics", SEGMENT, "synchronous", 1, run)


def macro_tier(space: motes.TopopolisSpace, parameters: Parameters, seed: int) -> motes.WorldSpec:
    """The macro tier: the sparse segments of the ring with the focus and the docks awake."""
    segments = parameters.segments
    surveillance = parameters.surveillance
    generator_seed = (seed + SEGMENT_SALT) & MASK_32

    def field(
        name: str, initial: float, field_type: str = "f64", quantum: Optional[float] = None
    ) -> motes.Field:
        def generate(cell: int, _space: object, _seed: int) -> float:
            return baseline_segment_field(cell, segments, name, surveillance)

        return generated(field_type, initial, generator_seed, generate, quantum)

    segment = motes.Kind(
        SEGMENT,
        anchored=True,
        chunk_size=SPARSE_CHUNK,
        fields={
            TEMPLATE_ID: field(TEMPLATE_ID, 0.0, "u8"),
            CLIMATE_ZONE: field(CLIMATE_ZONE, 0.0, "u8"),
            HEAT: field(HEAT, 288.0, quantum=QUANTUM),
            WATER: field(WATER, 4.0, quantum=QUANTUM),
            POPULATION: field(POPULATION, 1.0),
            TECH: field(TECH, 0.2),
            ALERT: field(ALERT, 0.1),
            RESISTANCE: field(RESISTANCE, 0.1),
            EROSION: field(EROSION, 0.05),
            DIAPHRAGM: field(DIAPHRAGM, 1.0),
        },
    )
    return motes.WorldSpec(space, seed, [segment], [segment_system(space, parameters)])


# Tier 0: the star system.

# The first seven bodies: the star, a scorched planet, Quin, the mined gap and three gas giants, as
# (name, kind, semi-major axis in au, initial angle, angular velocity in radians a tick).
PLANETS = (
    ("Eta Leporis", motes.OrbitalBodyKind.Star, 0.0, 0.0, 0.0),
    ("Scorched Inner", motes.OrbitalBodyKind.Rocky, 0.42, 0.35, 0.021),
    ("Quin", motes.OrbitalBodyKind.RockyDead, 0.74, 1.45, 0.0095),
    ("Mined Gap", motes.OrbitalBodyKind.RockyMined, 1.28, 3.1, 0.0042),
    ("Outer Giant I", motes.OrbitalBodyKind.GasGiant, 3.1, 0.85, 0.0018),
    ("Outer Giant II", motes.OrbitalBodyKind.GasGiant, 5.8, 2.6, 0.0009),
    ("Outer Giant III", motes.OrbitalBodyKind.GasGiant, 9.4, 4.9, 0.0004),
)


def orbital_bodies(macro: motes.TopopolisSpace) -> Sequence[motes.OrbitalBodySpec]:
    """Every body of the star system: the planets, a sector for each 1/360 of the topopolis and a dock for each of the nine docks."""
    bodies = [
        motes.OrbitalBodySpec(name, kind, axis, angle, omega, 0.0)
        for name, kind, axis, angle, omega in PLANETS
    ]
    total = macro.spec.segments

    def place(name: str, kind: motes.OrbitalBodyKind, position: float) -> None:
        x, y, z = macro.centerline_au(position)
        bodies.append(
            motes.OrbitalBodySpec(name, kind, motes.hypot(x, y), motes.atan2(y, x), RING_OMEGA, z)
        )

    for sector in range(SECTORS):
        place(f"Sector {sector}", motes.OrbitalBodyKind.TopopolisSector, ((sector + 0.5) * total) / SECTORS)
    for dock in range(motes.DOCK_COUNT):
        place(f"Space Dock {dock + 1}", motes.OrbitalBodyKind.SpaceDock, macro.dock_segment(dock) + 0.5)
    return bodies


def thermal_system(space: motes.OrbitalSystemSpace) -> motes.System:
    """The rule of a body.

    The star radiates heat to the sectors and Quin, a body hotter than it began returns heat, alerts
    arrive as signals and decay, and each dock relays an alert to the next dock across the light delay.
    """

    def run(mote: motes.Mote, context: motes.Context) -> None:
        slot = mote.slot
        if slot == STAR_CELL:
            context.transfer(HEAT, STAR_CELL, SECTOR_START + (context.tick % SECTORS), RADIATION)
            context.transfer(HEAT, STAR_CELL, QUIN_CELL, RADIATION)
            return
        heat = mote.get(HEAT)
        if heat > BODY_HEAT:
            context.transfer(HEAT, slot, STAR_CELL, RADIATION)
        received = 0.0
        for signal in context.signals_here():
            received += signal.payload[0]
        alert = clamp(mote.get(ALERT) * 0.95 + received * 0.15)
        mote.set(ALERT, alert)
        mote.set(IR_SIGNATURE, js_min(1.0, 0.1 + abs(heat - BODY_HEAT) * 0.05 + alert * 0.2))
        mote.set(STATION_KEEPING, js_max(0.5, 1.0 - alert * 0.125))
        if slot >= DOCK_START and context.tick % 12 == 0:
            relay = DOCK_START + ((slot - DOCK_START + 1) % motes.DOCK_COUNT)
            context.emit(
                motes.Signal(
                    context.tick + space.light_delay_ticks(slot, relay, context.tick),
                    slot,
                    relay,
                    motes.CH_COMMS,
                    1,
                    [alert * DOCK_ALERT_GAIN, 0.0, 0.0, 0.0],
                )
            )

    return motes.System("orbital_thermal", BODY, "synchronous", run)


def patrol_system(space: motes.OrbitalSystemSpace) -> motes.System:
    """The rule of a Boojum: it flies toward a dock, weaving a little, and reports an alert to Quin across the light delay."""

    def run(mote: motes.Mote, context: motes.Context) -> None:
        tick = context.tick
        dock = DOCK_START + ((mote.slot + tick) % motes.DOCK_COUNT)
        target = space.position_at_tick(dock, tick)
        px, py, pz = point3(mote.position)
        theta = (tick % 60) * 0.1
        x = px + (target[0] - px) * 0.0625 + motes.cos(theta) * 0.015
        y = py + (target[1] - py) * 0.0625 + motes.sin(theta) * 0.015
        z = pz + (target[2] - pz) * 0.0625
        move_with_heading(mote, [x, y, z], difference([x, y, z], [px, py, pz]))
        alert = context.read(BODY, dock, ALERT)
        mote.set(STATE, 1.0 if alert > 0.45 else 0.0)
        if alert > 0.5 and tick % 8 == 0:
            context.emit(
                motes.Signal(
                    tick + space.light_delay_ticks(QUIN_CELL, dock, tick),
                    QUIN_CELL,
                    dock,
                    motes.CH_COMMS,
                    2,
                    [alert, 0.0, 0.0, 0.0],
                )
            )

    return motes.System("boojum_patrol", BOOJUM, "sequential", run)


def orbital_tier(space: motes.OrbitalSystemSpace, seed: int, surveillance: float) -> motes.WorldSpec:
    """The orbital tier's specification."""
    body = motes.Kind(
        BODY,
        anchored=True,
        fields={
            HEAT: conserved(BODY_HEAT),
            IR_SIGNATURE: real(0.125),
            STATION_KEEPING: real(1.0),
            ALERT: real(surveillance * 0.25),
            POPULATION: real(0.0),
            RESISTANCE: real(0.05),
        },
    )
    boojum = motes.Kind(
        BOOJUM,
        anchored=False,
        fields={STATE: byte(0.0), SCALE: real(1.0), VX: real(0.0), VY: real(0.0), VZ: real(0.0)},
    )
    return motes.WorldSpec(
        space, seed, [body, boojum], [thermal_system(space), patrol_system(space)]
    )


# Tier 2: the interior.


def interior_space() -> motes.TopopolisSpace:
    """The interior's topopolis: three segments of an 8 by 16 by 3 grid."""
    return motes.TopopolisSpace(
        motes.TopopolisSpec(
            strands=3,
            twists=2,
            segments=INTERIOR_SEGMENTS,
            segment_length_miles=560.0,
            tube_radius_miles=56.0,
            orbit_radius_au=1.0,
            braid_radius_au=0.08,
            axial_cells=AXIAL_CELLS,
            circumferential_cells=CIRC_CELLS,
            radial_shells=RADIAL_SHELLS,
        )
    )


def cell_of(
    space: motes.TopopolisSpace, segment: int, axial: int, circ: int, shell: int
) -> int:
    """The cell at a coordinate of the interior."""
    return space.cell_id(motes.TopopolisCoord(segment, axial, circ, shell))


def flow_water(
    context: motes.Context,
    space: motes.TopopolisSpace,
    slot: int,
    river_flow: float,
    diaphragm: float,
    water: float,
) -> None:
    """Move river water along the axis, through the iris at a strait, and spread some sideways mid-segment."""
    coord = space.decode(slot)
    axial, circ, segment = coord.axial, coord.circ, coord.segment
    if coord.shell != 0 or water < QUANTUM:
        return
    downstream = space.river_direction(space.river_quadrant(circ)) > 0
    if downstream:
        next_axial = (axial + 1) % AXIAL_CELLS
    else:
        next_axial = AXIAL_CELLS - 1 if axial == 0 else axial - 1
    next_segment = segment
    if downstream and axial + 1 == AXIAL_CELLS:
        next_segment = (segment + 1) % INTERIOR_SEGMENTS
    elif not downstream and axial == 0:
        next_segment = INTERIOR_SEGMENTS - 1 if segment == 0 else segment - 1
    strait = axial in (0, AXIAL_CELLS - 1)
    advected = js_min(
        js_round((0.5 * river_flow * (diaphragm if strait else 1.0)) / QUANTUM) * QUANTUM,
        water - QUANTUM,
    )
    if advected >= QUANTUM:
        context.transfer(WATER, slot, cell_of(space, next_segment, next_axial, circ, 0), advected)
    if axial in (3, 4) and water >= QUANTUM * 2.0:
        context.transfer(
            WATER, slot, cell_of(space, segment, axial, (circ + 4) % CIRC_CELLS, 0), QUANTUM
        )


def step_cell(
    mote: motes.Mote,
    context: motes.Context,
    space: motes.TopopolisSpace,
    phase: float,
    parameters: Parameters,
) -> None:
    """Move heat outward through the shells, raise the wind, erode and re-sculpt the terrain, and drift technology and surveillance."""
    slot = mote.slot
    coord = space.decode(slot)
    axial, circ, segment, shell = coord.axial, coord.circ, coord.segment, coord.shell
    heat = mote.get(HEAT)
    next_shell = 2
    if shell == 0:
        next_shell = 1
    elif shell == 2 and phase > 0.5:
        next_shell = 0
    if heat > 64.0 and next_shell != shell:
        context.transfer(HEAT, slot, cell_of(space, segment, axial, circ, next_shell), QUANTUM * 4.0)
    neighbour = cell_of(space, (segment + 1) % INTERIOR_SEGMENTS, axial, circ, shell)
    gradient = mote.get(HEAT) - context.read(PATCH, neighbour, HEAT)
    direction = 1.0 if phase > 0.5 else -1.0
    mote.set(WIND, direction * parameters.storm_intensity * (0.5 + abs(gradient) * 0.125))

    erosion = clamp(
        mote.get(EROSION)
        + parameters.river_flow * 0.005
        - 0.004 * (1.0 - parameters.surveillance * 0.2)
    )
    mote.set(EROSION, erosion)
    elevation = mote.get(ELEVATION)
    mote.set(
        ELEVATION,
        js_max(
            0.25,
            elevation + (baseline_elevation(axial, circ, shell) - elevation) * 0.125 - erosion * 0.01,
        ),
    )

    tech = mote.get(TECH)
    surveillance = mote.get(SURVEILLANCE)
    delta = parameters.tech_drift * 0.015 - surveillance * parameters.surveillance * 0.012
    mote.set(TECH, clamp(tech + delta))
    mote.set(
        SURVEILLANCE, clamp(surveillance * 0.94 + parameters.surveillance * 0.06 + tech * 0.03)
    )


def cell_system(space: motes.TopopolisSpace, parameters: Parameters) -> motes.System:
    """The rule of an interior cell: the day phase of its baffle, then water, heat, wind, erosion, technology and surveillance."""

    def run(mote: motes.Mote, context: motes.Context) -> None:
        phase = day_phase(
            global_segment(parameters.focus, parameters.segments, space.decode(mote.slot).segment),
            context.tick,
        )
        mote.set(BAFFLE_LIGHT, phase)
        flow_water(
            context, space, mote.slot, parameters.river_flow, mote.get(DIAPHRAGM), mote.get(WATER)
        )
        step_cell(mote, context, space, phase, parameters)

    return motes.System("interior_physics", PATCH, "synchronous", run)


def drift_system(
    kind: str, space: motes.TopopolisSpace, river_flow: float, quinlan: bool
) -> motes.System:
    """The rule of a river mote or an animal.

    It drifts one step downstream and sideways at random, a fraction of the way to the next cell; a
    Quinlan reads the cell's technology and surveillance.
    """

    def run(mote: motes.Mote, context: motes.Context) -> None:
        cell = mote.cell
        if cell is None:
            return
        coord = space.decode(cell)
        downstream = space.river_direction(space.river_quadrant(coord.circ)) >= 0
        if downstream:
            next_axial = (coord.axial + 1) % AXIAL_CELLS
        else:
            next_axial = AXIAL_CELLS - 1 if coord.axial == 0 else coord.axial - 1
        left = context.rng.next_float()
        right = context.rng.next_float()
        next_circ = coord.circ
        if left < 0.25:
            next_circ = (coord.circ + 1) % CIRC_CELLS
        elif right < 0.25:
            next_circ = CIRC_CELLS - 1 if coord.circ == 0 else coord.circ - 1
        start = point3(mote.position)
        reached = step_toward(
            start,
            point3(space.centre_of(cell_of(space, coord.segment, next_axial, next_circ, 0))),
            0.25 * js_min(river_flow, 1.5),
        )
        move_with_heading(mote, reached, difference(reached, start))
        if quinlan:
            tech = context.read(PATCH, cell, TECH)
            surveillance = context.read(PATCH, cell, SURVEILLANCE)
            mote.set(STATE, 1.0 if tech > 0.45 and surveillance < 0.7 else 0.0)

    return motes.System(f"{kind}_move", kind, "sequential", run)


def monorail_system(space: motes.TopopolisSpace) -> motes.System:
    """The rule of a monorail pod: it jumps to the next segment, two cells along, in the vacuum shell."""

    def run(mote: motes.Mote, _context: motes.Context) -> None:
        cell = mote.cell
        if cell is None:
            return
        coord = space.decode(cell)
        start = point3(mote.position)
        end = point3(
            space.centre_of(
                cell_of(
                    space,
                    (coord.segment + 1) % INTERIOR_SEGMENTS,
                    (coord.axial + 2) % AXIAL_CELLS,
                    (coord.circ // 4) * 4,
                    1,
                )
            )
        )
        move_with_heading(mote, end, difference(end, start))
        mote.set(STATE, 1.0)

    return motes.System("monorail_transit", MONORAIL, "sequential", run)


def crew_system(space: motes.TopopolisSpace, surveillance: float) -> motes.System:
    """The rule of a Crew drone: it sweeps the cylinder, faster the higher the surveillance, and is alerted where technology is high."""

    def run(mote: motes.Mote, context: motes.Context) -> None:
        cell = mote.cell
        if cell is None:
            return
        coord = space.decode(cell)
        theta = (2.0 * math.pi * (context.tick + mote.slot)) / CIRC_CELLS
        step_circ = 1 if abs(motes.cos(theta)) >= 0.5 else 0
        target = cell_of(
            space,
            coord.segment,
            (coord.axial + 1) % AXIAL_CELLS,
            (coord.circ + step_circ) % CIRC_CELLS,
            0,
        )
        start = point3(mote.position)
        reached = step_toward(start, point3(space.centre_of(target)), 0.35 + surveillance * 0.25)
        drift = motes.sin(theta) * 0.01
        move_with_heading(
            mote,
            [reached[0] + drift, reached[1] - drift, reached[2]],
            difference(reached, start),
        )
        mote.set(STATE, 1.0 if context.read(PATCH, target, TECH) > 0.4 else 0.0)

    return motes.System("crew_patrol", CREW, "sequential", run)


def interior_tier(space: motes.TopopolisSpace, parameters: Parameters, seed: int) -> motes.WorldSpec:
    """The interior tier's specification."""
    focus = parameters.focus
    segments = parameters.segments

    def water(cell: int, _space: object, _seed: int) -> float:
        coord = space.decode(cell)
        return baseline_water(coord.axial, coord.circ, coord.shell)

    def heat(cell: int, _space: object, _seed: int) -> float:
        coord = space.decode(cell)
        return baseline_heat(coord.shell, global_segment(focus, segments, coord.segment), 0)

    def elevation(cell: int, _space: object, _seed: int) -> float:
        coord = space.decode(cell)
        return baseline_elevation(coord.axial, coord.circ, coord.shell)

    patch = motes.Kind(
        PATCH,
        anchored=True,
        fields={
            WATER: generated("f64", 0.0, (seed ^ 0x5741) & MASK_32, water, QUANTUM),
            HEAT: generated("f64", 288.0, (seed ^ 0x4845) & MASK_32, heat, QUANTUM),
            ELEVATION: generated("f64", 3.0, (seed ^ 0x454C) & MASK_32, elevation),
            BAFFLE_LIGHT: byte(0.0),
            WIND: real(0.0),
            SURVEILLANCE: real(parameters.surveillance * 0.5),
            TECH: real(parameters.tech_drift * 0.5),
            DIAPHRAGM: real(1.0),
            EROSION: real(0.05),
        },
    )
    return motes.WorldSpec(
        space,
        seed,
        [
            patch,
            free_kind(QUINLAN, 1.0),
            free_kind(WILDLIFE, 0.8),
            free_kind(MONORAIL, 1.3),
            free_kind(CREW, 1.1),
        ],
        [
            cell_system(space, parameters),
            drift_system(QUINLAN, space, parameters.river_flow, True),
            drift_system(WILDLIFE, space, parameters.river_flow, False),
            monorail_system(space),
            crew_system(space, parameters.surveillance),
        ],
    )


# The couplings.


def blend(
    tiers: Sequence[motes.CouplingTier],
    tier: int,
    kind: str,
    slot: int,
    field: str,
    keep: float,
    incoming: float,
) -> None:
    """Mix a value into a field: the share `keep` of the old value and the new part, within 0 to 1."""
    current = tiers[tier].read(kind, slot, field) * keep
    tiers[tier].write(kind, slot, field, clamp(current + incoming))


def couplings(
    macro: motes.TopopolisSpace, interior: motes.TopopolisSpace, parameters: Parameters
) -> Sequence[motes.TierCoupling]:
    """The couplings from the star system to the topopolis and from the topopolis to the interior."""
    focus = parameters.focus
    segments = parameters.segments
    focus_sector = SECTOR_START + sector_of(focus, segments)
    neighbours = [segments - 1 if focus == 0 else focus - 1, focus, (focus + 1) % segments]
    docks = [macro.dock_segment(dock) for dock in range(motes.DOCK_COUNT)]
    cells_per_segment = float(AXIAL_CELLS) * float(CIRC_CELLS)

    def orbital_down(
        tiers: Sequence[motes.CouplingTier], watermarks: motes.CouplingWatermarks, tick: int
    ) -> None:
        orbital_alert = tiers[ORBITAL_TIER].read(BODY, focus_sector, ALERT)
        for segment in neighbours:
            blend(tiers, MACRO_TIER, SEGMENT, segment, ALERT, 0.75, orbital_alert * 0.25)
            watermarks[(MACRO_TIER, segment)] = tick
        for segment in docks:
            sector = SECTOR_START + sector_of(segment, segments)
            body_part = tiers[ORBITAL_TIER].read(BODY, sector, ALERT) * 0.2
            blend(tiers, MACRO_TIER, SEGMENT, segment, ALERT, 0.8, body_part)
            watermarks[(MACRO_TIER, segment)] = tick

    def orbital_up(
        tiers: Sequence[motes.CouplingTier], watermarks: motes.CouplingWatermarks, tick: int
    ) -> None:
        population = tiers[MACRO_TIER].read(SEGMENT, focus, POPULATION)
        resistance = tiers[MACRO_TIER].read(SEGMENT, focus, RESISTANCE)
        alert = tiers[MACRO_TIER].read(SEGMENT, focus, ALERT) * 0.4
        tiers[ORBITAL_TIER].write(BODY, focus_sector, POPULATION, population)
        tiers[ORBITAL_TIER].write(BODY, focus_sector, RESISTANCE, resistance)
        blend(tiers, ORBITAL_TIER, BODY, focus_sector, ALERT, 0.6, alert)
        watermarks[(MACRO_TIER, focus)] = tick + 1
        for segment in docks:
            sector = SECTOR_START + sector_of(segment, segments)
            tiers[ORBITAL_TIER].write(
                BODY, sector, RESISTANCE, tiers[MACRO_TIER].read(SEGMENT, segment, RESISTANCE)
            )
            watermarks[(MACRO_TIER, segment)] = tick + 1

    def interior_down(
        tiers: Sequence[motes.CouplingTier], watermarks: motes.CouplingWatermarks, tick: int
    ) -> None:
        for local in range(INTERIOR_SEGMENTS):
            segment = global_segment(focus, segments, local)
            diaphragm = tiers[MACRO_TIER].read(SEGMENT, segment, DIAPHRAGM)
            alert = tiers[MACRO_TIER].read(SEGMENT, segment, ALERT) * 0.3
            for circ in range(CIRC_CELLS):
                for axial in (0, AXIAL_CELLS - 1):
                    slot = cell_of(interior, local, axial, circ, 0)
                    tiers[INTERIOR_TIER].write(PATCH, slot, DIAPHRAGM, diaphragm)
                    blend(tiers, INTERIOR_TIER, PATCH, slot, SURVEILLANCE, 0.7, alert)
            watermarks[(INTERIOR_TIER, local)] = tick

    def interior_up(
        tiers: Sequence[motes.CouplingTier], watermarks: motes.CouplingWatermarks, tick: int
    ) -> None:
        for local in range(INTERIOR_SEGMENTS):
            segment = global_segment(focus, segments, local)
            tech = 0.0
            surveillance = 0.0
            erosion = 0.0
            for axial in range(AXIAL_CELLS):
                for circ in range(CIRC_CELLS):
                    slot = cell_of(interior, local, axial, circ, 0)
                    tech += tiers[INTERIOR_TIER].read(PATCH, slot, TECH)
                    surveillance += tiers[INTERIOR_TIER].read(PATCH, slot, SURVEILLANCE)
                    erosion += tiers[INTERIOR_TIER].read(PATCH, slot, EROSION)
            tiers[MACRO_TIER].write(SEGMENT, segment, TECH, tech / cells_per_segment)
            tiers[MACRO_TIER].write(SEGMENT, segment, ALERT, surveillance / cells_per_segment)
            tiers[MACRO_TIER].write(SEGMENT, segment, EROSION, erosion / cells_per_segment)
            watermarks[(INTERIOR_TIER, local)] = tick + 1

    return [
        motes.TierCoupling(
            "orbital_macro",
            ORBITAL_TIER,
            MACRO_TIER,
            1,
            [motes.LedgerBinding(BODY, HEAT, SEGMENT, HEAT, QUANTUM)],
            orbital_down,
            orbital_up,
        ),
        motes.TierCoupling(
            "macro_interior",
            MACRO_TIER,
            INTERIOR_TIER,
            1,
            [
                motes.LedgerBinding(SEGMENT, WATER, PATCH, WATER, QUANTUM),
                motes.LedgerBinding(SEGMENT, HEAT, PATCH, HEAT, QUANTUM),
            ],
            interior_down,
            interior_up,
        ),
    ]


# The world's opening state.


def open_orbital(atlas: motes.Atlas, space: motes.OrbitalSystemSpace, seed: int) -> None:
    """Set the opening state of the star system: the star's heat, every sector and dock populated, and a Boojum at each dock."""
    tier = atlas.tier(ORBITAL_TIER)
    tier.write(BODY, STAR_CELL, HEAT, STAR_HEAT)
    for cell in range(1, space.cell_count):
        tier.write(BODY, cell, POPULATION, 1.0 if cell >= SECTOR_START else 0.0)
    scatter = motes.Rng((seed ^ INITIAL_SALT) & MASK_32)
    for dock in range(motes.DOCK_COUNT):
        x, y, z = space.position_at_tick(DOCK_START + dock, 0)
        jitter = (scatter.next_float() - 0.5) * 0.02
        tier.spawn(BOOJUM, [x + jitter, y - jitter, z], {SCALE: 1.0})


# How many motes of each interior kind begin, and the shell each begins in.
INTERIOR_MOTES = ((QUINLAN, 24, 0), (WILDLIFE, 16, 0), (MONORAIL, 8, 1), (CREW, 8, 0))


def open_interior(atlas: motes.Atlas, space: motes.TopopolisSpace, seed: int) -> None:
    """Scatter the interior's motes over the cylinder."""
    tier = atlas.tier(INTERIOR_TIER)
    scatter = motes.Rng((seed ^ INITIAL_SALT ^ 0x5151) & MASK_32)
    for kind, count, shell in INTERIOR_MOTES:
        for index in range(count):
            axial = scatter.next_int(AXIAL_CELLS)
            circ = scatter.next_int(CIRC_CELLS)
            cell = cell_of(space, index % INTERIOR_SEGMENTS, axial, circ, shell)
            tier.spawn(kind, space.centre_of(cell), {ROLE: float(index % 3)})


def build(seed: int, values: Optional[Values] = None) -> motes.Atlas:
    """Build the atlas at tick 0: the star system, the topopolis and the interior as its tiers."""
    parameters = Parameters(values or {})
    macro = macro_space(parameters.segments)
    orbital = motes.OrbitalSystemSpace("Eta Leporis", orbital_bodies(macro))
    interior = interior_space()
    atlas = motes.Atlas(
        motes.AtlasSpec(
            [
                orbital_tier(orbital, seed, parameters.surveillance),
                macro_tier(macro, parameters, seed),
                interior_tier(interior, parameters, seed),
            ],
            couplings(macro, interior, parameters),
        )
    )
    open_orbital(atlas, orbital, seed)
    atlas.tier(MACRO_TIER).add_focus(0, parameters.focus, FOCUS_RADIUS)
    for dock in range(motes.DOCK_COUNT):
        atlas.tier(MACRO_TIER).add_focus(dock + 1, macro.dock_segment(dock), 0)
    open_interior(atlas, interior, seed)
    return atlas


def metrics(atlas: motes.Atlas, values: Optional[Values] = None) -> Mapping[str, float]:
    """Summarise an atlas as named numbers.

    These are the active segments, the craft and motes counted, the focus segment's alert,
    resistance and technology, the interior's means, and the heat and water ledgers.
    """
    focus = Parameters(values or {}).focus
    orbital = atlas.tier(ORBITAL_TIER)
    macro = atlas.tier(MACRO_TIER)
    interior = atlas.tier(INTERIOR_TIER)
    woken = len(macro.woken_cells())
    patches = interior.count(PATCH)
    mean_tech = interior.total(PATCH, TECH) / patches if patches > 0 else 0.0
    mean_surveillance = interior.total(PATCH, SURVEILLANCE) / patches if patches > 0 else 0.0
    mean_wind = interior.total(PATCH, WIND) / patches if patches > 0 else 0.0
    return {
        "active_segments": float(woken),
        "boojums": float(orbital.count(BOOJUM)),
        "crew": float(interior.count(CREW)),
        "focus_alert": macro.read(SEGMENT, focus, ALERT),
        "focus_resistance": macro.read(SEGMENT, focus, RESISTANCE),
        "focus_tech": macro.read(SEGMENT, focus, TECH),
        "interior_mean_surv": mean_surveillance,
        "interior_mean_tech": mean_tech,
        "interior_mean_wind": mean_wind,
        "monorail_pods": float(interior.count(MONORAIL)),
        "orbital_heat": orbital.total(BODY, HEAT),
        "patch_heat": interior.total(PATCH, HEAT),
        "patch_water": interior.total(PATCH, WATER),
        "quin_ir": orbital.read(BODY, QUIN_CELL, IR_SIGNATURE),
        "quinlans": float(interior.count(QUINLAN)),
        "wildlife": float(interior.count(WILDLIFE)),
    }
