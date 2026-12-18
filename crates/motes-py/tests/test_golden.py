# Copyright 2026 Joseph Mearman
"""The wheel reproduces every section of crates/motes/tests/golden/v3_manifest.json bit-for-bit."""

from __future__ import annotations

import math
from typing import TYPE_CHECKING, Any

import motes

from . import expect
from ._manifest import (
    MANIFEST_FORMAT_VERSION,
    MANIFEST_SCHEMA_DESCRIPTOR,
    bits,
    fnv1a64,
    load_manifest,
    unbits,
)
from .worlds import golden_worlds

if TYPE_CHECKING:
    from collections.abc import Callable

GRID_COUNT = 401
HYPOT_Y = 3.5
REV_SCALE = 0.75
REV_OFFSET = 1.0
POW_SCALE = 7.0
POW_DIV = 40.0
POW_SHIFT = 2.0
CUBE_EXP = 3.0
MIN_POW2 = -1080
MAX_POW2 = 1030
SPECIALS_TUPLE_LEN = 3

NOISE_SEEDS = (0, 1, 99, 0xFFFF_FFFF)
NOISE_COORDS: tuple[list[int], ...] = (
    [],
    [0],
    [1, 2],
    [0xFFFF_FFFF, 0x8000_0000, 7],
    [3, 1, 4, 1, 5],
)
VALUE_NOISE_DIMS = (1, 2, 3, 4)
NOISE_POINTS = 64
NOISE_AXIS_BIAS = 3
NOISE_STEP = 0.173
NOISE_OFFSET = -4.9
VALUE_NOISE_SEED = 5
FRACTAL_X = 0.37
FRACTAL_Y = 0.41
FRACTAL_MOD = 9
FRACTAL_OCTAVES = 5
FRACTAL_LAC_MOD = 3
FRACTAL_LAC_STEP = 0.25
FRACTAL_LAC_BASE = 2.0
FRACTAL_GAIN = 0.5

RNG_SEEDS = (0, 1, 7, 42, 12_345, 0x8000_0000, 0xFFFF_FFFF)
RNG_DRAWS = 64
RNG_BOUNDED_DRAWS = 16
RNG_BOUNDS = (1, 2, 3, 10, 1000, 0xFFFF_FFF0)
RNG_KEY_DIGITS = 10

CUBIC_DIMS = (1, 2, 3, 4)
CUBIC_MAX_DIM = 4
CUBIC_SIZES = (1, 2, 3)
CUBIC_4D_LIMIT = 2
CUBIC_PARITY_MOD = 2
HEX_SHAPES = ((1, 1), (2, 3), (3, 3), (5, 4))
GEODESIC_FREQS = (1, 2, 3)
CONTINUOUS_EXTENTS = (3.0, 2.5, 1.75, 2.0)
CONTINUOUS_BINS = (1.0, 0.75)
SMALL_WORLD_NODES = 16
SMALL_WORLD_REACH = 2
SMALL_WORLD_REWIRING = 0.25
SMALL_WORLD_SEED = 77
SAMPLE_STRANDS = 3
SAMPLE_TWISTS = 2
SAMPLE_SEGMENTS = 12
SAMPLE_SEG_MILES = 560.0
SAMPLE_TUBE_MILES = 56.0
SAMPLE_ORBIT_AU = 1.9
SAMPLE_BRAID_AU = 0.04
SAMPLE_CIRC_CELLS = 4
QUIN_AU = 1.4
QUIN_ANGLE = 0.25
QUIN_OMEGA = 0.005
SECTOR_OMEGA = 0.002
SECTOR0_Z = 0.02
SECTOR1_ANGLE = 2.0
SECTOR1_Z = -0.02
DOCK0_ANGLE = 1.0
MATERIALIZE_LIMIT = 4096
POINT_LOOKUPS = 64
LOOKUP_MOD = 113
LOOKUP_STEP = 0.087
LOOKUP_OFFSET = -1.3
LOOKUP_AXIS_BIAS = 7
LOOKUP_AXIS_SCALE = 2
BFS_RINGS = 2


def _call_fallible(fn: Callable[[float], float], value: float) -> str:
    try:
        return bits(fn(value))
    except motes.InvalidArgumentError:
        return "error"


def _f64_floor(value: float) -> float:
    return value if not math.isfinite(value) else float(math.floor(value))


def _sample_orbital_space() -> motes.OrbitalSystemSpace:
    return motes.OrbitalSystemSpace(
        "Eta Leporis",
        [
            motes.OrbitalBodySpec("Eta Leporis", motes.OrbitalBodyKind.Star, 0.0, 0.0, 0.0, 0.0),
            motes.OrbitalBodySpec(
                "Quin",
                motes.OrbitalBodyKind.RockyDead,
                QUIN_AU,
                QUIN_ANGLE,
                QUIN_OMEGA,
                0.0,
            ),
            motes.OrbitalBodySpec(
                "Sector 0",
                motes.OrbitalBodyKind.TopopolisSector,
                SAMPLE_ORBIT_AU,
                0.0,
                SECTOR_OMEGA,
                SECTOR0_Z,
            ),
            motes.OrbitalBodySpec(
                "Sector 1",
                motes.OrbitalBodyKind.TopopolisSector,
                SAMPLE_ORBIT_AU,
                SECTOR1_ANGLE,
                SECTOR_OMEGA,
                SECTOR1_Z,
            ),
            motes.OrbitalBodySpec(
                "Dock 0",
                motes.OrbitalBodyKind.SpaceDock,
                SAMPLE_ORBIT_AU,
                DOCK0_ANGLE,
                SECTOR_OMEGA,
                0.0,
            ),
        ],
        motes.DEFAULT_SECONDS_PER_TICK,
    )


def _continuous_wrap_patterns(dimensions: int) -> list[tuple[str, list[bool]]]:
    patterns = [("wrapped", [True] * dimensions), ("bounded", [False] * dimensions)]
    if dimensions > 1:
        patterns.append(("mixed", [axis % 2 == 0 for axis in range(dimensions)]))
    return patterns


def _continuous_spaces() -> dict[str, motes.ContinuousSpace]:
    spaces: dict[str, motes.ContinuousSpace] = {}
    for dimensions in range(1, len(CONTINUOUS_EXTENTS) + 1):
        for label, wraps in _continuous_wrap_patterns(dimensions):
            for bin_size in CONTINUOUS_BINS:
                if dimensions == len(CONTINUOUS_EXTENTS) and bin_size < 1.0:
                    continue
                axes = [
                    motes.ContinuousAxis(CONTINUOUS_EXTENTS[axis], wrap=wrap)
                    for axis, wrap in enumerate(wraps)
                ]
                key = f"continuous {dimensions}d {label} bin {bin_size:g}"
                spaces[key] = motes.ContinuousSpace(axes, bin_size)
    return spaces


def _golden_spaces() -> dict[str, Any]:
    spaces: dict[str, Any] = {}
    for dims in CUBIC_DIMS:
        for wrap in (False, True):
            for nb_arg, nb_name in (("moore", "Moore"), ("von-neumann", "VonNeumann")):
                for size in CUBIC_SIZES:
                    if dims == CUBIC_MAX_DIM and size > CUBIC_4D_LIMIT:
                        continue
                    axes = [
                        motes.Axis(size + (1 if axis % CUBIC_PARITY_MOD else 0), wrap=wrap)
                        for axis in range(dims)
                    ]
                    wrap_label = "wrapped" if wrap else "bounded"
                    key = f"cubic {dims}d size {size} {wrap_label} {nb_name}"
                    spaces[key] = motes.CubicLattice(axes, nb_arg)
    for columns, rows in HEX_SHAPES:
        for wrap_q in (False, True):
            for wrap_r in (False, True):
                q_str = str(wrap_q).lower()
                r_str = str(wrap_r).lower()
                key = f"hex {columns}x{rows} wrap q {q_str} r {r_str}"
                spaces[key] = motes.HexLattice(columns, rows, wrap_q=wrap_q, wrap_r=wrap_r)
    for frequency in GEODESIC_FREQS:
        spaces[f"geodesic {frequency}"] = motes.GeodesicSphere(frequency)
    spaces["network small world 16"] = motes.NetworkSpace.small_world(
        SMALL_WORLD_NODES,
        SMALL_WORLD_REACH,
        SMALL_WORLD_REWIRING,
        motes.Rng(SMALL_WORLD_SEED),
    )
    spaces["topopolis sample"] = motes.TopopolisSpace(
        motes.TopopolisSpec(
            strands=SAMPLE_STRANDS,
            twists=SAMPLE_TWISTS,
            segments=SAMPLE_SEGMENTS,
            segment_length_miles=SAMPLE_SEG_MILES,
            tube_radius_miles=SAMPLE_TUBE_MILES,
            orbit_radius_au=SAMPLE_ORBIT_AU,
            braid_radius_au=SAMPLE_BRAID_AU,
            axial_cells=1,
            circumferential_cells=SAMPLE_CIRC_CELLS,
            radial_shells=1,
        ),
    )
    spaces["orbital sample"] = _sample_orbital_space()
    spaces.update(_continuous_spaces())
    return spaces


def test_manifest_schema_locked() -> None:
    """v3_manifest.json carries formatVersion == 3 and the expected schemaHash."""
    manifest = load_manifest()
    expect.equal(manifest["formatVersion"], MANIFEST_FORMAT_VERSION)
    expect.equal(manifest["schemaHash"], fnv1a64(MANIFEST_SCHEMA_DESCRIPTOR.encode("utf-8")))


def test_every_golden_world_is_reproduced() -> None:
    """Snapshot bytes and per-tick reads equal the committed v3_manifest worlds section."""
    golden = load_manifest()["worlds"]
    computed = golden_worlds()
    expect.equal(sorted(computed), sorted(golden))
    for name, entry in computed.items():
        expect.equal(entry, golden[name])


def test_golden_maths() -> None:
    """Every bound math function matches v3_manifest maths outputs bit-for-bit."""
    section = load_manifest()["maths"]
    inputs = section["inputs"]
    outputs = section["outputs"]
    angles = [unbits(encoded) for encoded in inputs["angles"]]
    exponents = [unbits(encoded) for encoded in inputs["exponents"]]
    positives = [unbits(encoded) for encoded in inputs["positives"]]
    unit = [unbits(encoded) for encoded in inputs["unit"]]
    wide = [unbits(encoded) for encoded in inputs["wide"]]

    fallible_checks = (
        ("sin(angles)", motes.sin, angles),
        ("cos(angles)", motes.cos, angles),
        ("tan(angles)", motes.tan, angles),
        ("sin(wide)", motes.sin, wide),
    )
    for key, fn, values in fallible_checks:
        expect.equal([_call_fallible(fn, value) for value in values], outputs[key])

    exact_checks = (
        ("atan(wide)", motes.atan, wide),
        ("asin(unit)", motes.asin, unit),
        ("acos(unit)", motes.acos, unit),
        ("exp(exponents)", motes.exp, exponents),
        ("log(positives)", motes.log, positives),
        ("log(exponents)", motes.log, exponents),
        ("cbrt(exponents)", motes.cbrt, exponents),
    )
    for key, fn, values in exact_checks:
        expect.equal([bits(fn(value)) for value in values], outputs[key])

    expect.equal([bits(motes.hypot(x, HYPOT_Y)) for x in angles], outputs["hypot(angles, 3.5)"])
    expect.equal(
        [bits(motes.atan2(y, (-y * REV_SCALE) + REV_OFFSET)) for y in angles],
        outputs["atan2(angles, reversed angles)"],
    )
    expect.equal(
        [bits(motes.power(x, _f64_floor(x * POW_SCALE) / POW_DIV - POW_SHIFT)) for x in positives],
        outputs["pow(positives, angles / 40)"],
    )
    expect.equal([bits(motes.power(x, CUBE_EXP)) for x in angles], outputs["pow(angles, 3)"])
    expect.equal(
        [bits(motes.exact_power_of_two(exp)) for exp in range(MIN_POW2, MAX_POW2 + 1)],
        outputs["exact_power_of_two(-1080..=1030)"],
    )

    specials = angles[GRID_COUNT:]
    special_pairs = [
        [bits(motes.atan2(y, x)), bits(motes.power(y, x)), bits(motes.hypot(y, x))]
        for y in specials
        for x in specials
    ]
    special_rows = outputs["atan2, pow, hypot, max, min (specials x specials)"]
    expected_specials = [row[:SPECIALS_TUPLE_LEN] for row in special_rows]
    expect.equal(special_pairs, expected_specials)


def test_golden_noise() -> None:
    """hash_to_unit, value_noise, and fractal_noise match v3_manifest noise outputs bit-for-bit."""
    section = load_manifest()["noise"]
    hashes = [
        bits(motes.hash_to_unit(seed, point)) for seed in NOISE_SEEDS for point in NOISE_COORDS
    ]
    expect.equal(hashes, section["hashToUnit"])

    for dims in VALUE_NOISE_DIMS:
        computed = []
        for idx in range(NOISE_POINTS):
            point = [
                ((idx * (axis + NOISE_AXIS_BIAS)) * NOISE_STEP) + NOISE_OFFSET
                for axis in range(dims)
            ]
            computed.append(bits(motes.value_noise(VALUE_NOISE_SEED, point)))
        expect.equal(computed, section["valueNoise"][f"{dims}d"])

    fractal = []
    for idx in range(NOISE_POINTS):
        point = [idx * FRACTAL_X, (idx % FRACTAL_MOD) * FRACTAL_Y]
        octaves = 1 + (idx % FRACTAL_OCTAVES)
        lacunarity = ((idx % FRACTAL_LAC_MOD) * FRACTAL_LAC_STEP) + FRACTAL_LAC_BASE
        fractal.append(
            bits(
                motes.fractal_noise(
                    idx,
                    point,
                    octaves,
                    lacunarity=lacunarity,
                    gain=FRACTAL_GAIN,
                ),
            ),
        )
    expect.equal(fractal, section["fractalNoise"])


def test_golden_rng() -> None:
    """seed_state and Rng streams match v3_manifest rng outputs identically."""
    section = load_manifest()["rng"]
    for seed in RNG_SEEDS:
        entry = section[str(seed).zfill(RNG_KEY_DIGITS)]
        expect.equal(motes.seed_state(seed), entry["seedState"])
        generator = motes.Rng(seed)
        expect.equal(generator.state(), entry["seedState"])
        expect.equal([generator.next_u32() for _ in range(RNG_DRAWS)], entry["stream"])
        expect.equal(
            [bits(generator.next_float()) for _ in range(RNG_BOUNDED_DRAWS)],
            entry["floats"],
        )
        for bound in RNG_BOUNDS:
            draws = [generator.next_int(bound) for _ in range(RNG_BOUNDED_DRAWS)]
            expect.equal(draws, entry["nextInt"][str(bound)])
        expect.equal(generator.state(), entry["stateAfter"])


def test_golden_transfers() -> None:
    """Dense and sparse transfer settlement match v3_manifest transfers bit-for-bit."""
    cases = load_manifest()["transfers"]
    for case in cases:
        quantum = unbits(case["quantum"])
        balances = [unbits(encoded) for encoded in case["balances"]]
        requests = [(src, dst, unbits(amount)) for src, dst, amount in case["requests"]]

        dense = motes.settle_transfers(balances, requests, quantum)
        expect.equal([bits(value) for value in dense], case["change"])

        sparse = motes.settle_transfers_sparse(dict(enumerate(balances)), requests, quantum)
        for cell, expected_hex in enumerate(case["change"]):
            if unbits(expected_hex) != 0.0 or cell in sparse:
                expect.equal(bits(sparse[cell]), expected_hex)


def test_golden_spaces() -> None:
    """Every golden space matches the v3_manifest topologies, centres, lookups, and descriptors."""
    expected = load_manifest()["spaces"]
    built = _golden_spaces()
    expect.equal(sorted(built), sorted(expected))

    for name, space in built.items():
        entry = expected[name]
        topo = motes.Topology.materialize(space, MATERIALIZE_LIMIT)
        expect.equal(space.axis_sizes, entry["axisSizes"])
        expect.equal(space.cell_count, entry["cellCount"])
        expect.equal(space.kind.to_dict(), entry["kind"])
        expect.equal(topo.row_start, entry["rowStart"])
        expect.equal(topo.targets, entry["targets"])
        expect.equal(topo.sources, entry["sources"])
        expect.equal(topo.reverse_edge, entry["reverseEdge"])

        centres = [
            [bits(coord) for coord in space.centre_of(cell)] for cell in range(space.cell_count)
        ]
        expect.equal(centres, entry["centres"])

        dims = space.dimensions
        lookups = []
        for idx in range(POINT_LOOKUPS):
            point = [
                (((idx * (LOOKUP_AXIS_SCALE * axis + LOOKUP_AXIS_BIAS)) % LOOKUP_MOD) * LOOKUP_STEP)
                + LOOKUP_OFFSET
                for axis in range(dims)
            ]
            lookups.append(space.cell_containing(point))
        expect.equal(lookups, entry["cellContaining"])
        expect.equal(space.cells_within(0, BFS_RINGS), entry["cellsWithin(0, 2)"])
