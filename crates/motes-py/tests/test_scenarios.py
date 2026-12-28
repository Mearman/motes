# Copyright 2026 Joseph Mearman
"""The registered models, search and analysis reproduce the committed baselines and goldens.

Every search runs through the step API, each batch's runs performed in a shuffled order.
Records are told back in small groups, as a pool of workers completes them.
"""

from __future__ import annotations

import importlib
import json
import math
import struct
from pathlib import Path
from typing import TYPE_CHECKING

import motes
import pytest

from . import expect
from ._manifest import bits, fnv1a64, load_baselines, load_manifest

if TYPE_CHECKING:
    from collections.abc import Callable, Mapping

    from motes.types import (
        AnalysisOutcome,
        Estimate,
        EvaluationRecord,
        Metrics,
        MorrisOutcome,
        RunRequest,
        SearchOutcome,
        SobolIndices,
        SobolOutcome,
        Values,
    )

NUMERIC_KEYS = ("bayesian", "cmaes", "morris", "sobol")
SHUFFLE_SEED = 99
TELL_GROUP = 3
BIAS_MODULUS = 1000
FAR_POINT = 2.0
SEARCH = {"batchSize": 5, "budget": 120, "replicates": 2, "seed": 20260}
SIZE = 8
SEED = 3
TICKS = 4
SHARDS = 3
README_CELLS = 32 * 32
REGISTERED_MODEL_COUNT = 36
HEAVENS_RIVER_SEED = 7
HEAVENS_RIVER_STEPS = 5
HEAVENS_RIVER_TIERS = 3
HEAVENS_RIVER_SEGMENTS = 1_800_000
ORBITAL_CELLS = 376
INTERIOR_CELLS = 3 * 8 * 16 * 3
PROBE_SEGMENT = 1_234_567
MAGIC_BYTES = 4
MOTA_MAGIC = (0x4D4F_5441).to_bytes(MAGIC_BYTES, "little")


def digest_doubles(values: list[float]) -> str:
    """Hash the little-endian bytes of some doubles."""
    return fnv1a64(b"".join(struct.pack("<d", value) for value in values))


def number(value: object) -> float:
    """Read a parameter value as a float."""
    if not isinstance(value, (int, float)):
        message = "the golden searches have only numeric parameters"
        raise TypeError(message)
    return float(value)


def drive(
    options: Mapping[str, object],
    evaluate: Callable[[Values, int], Metrics],
    rng: motes.Rng,
) -> tuple[SearchOutcome, str]:
    """Drives a search through the step API, completing each batch's runs in a shuffled order."""
    search = motes.search.create(options)
    while not search.done:
        runs: list[RunRequest] = search.ask()
        for index in range(len(runs) - 1, 0, -1):
            other = rng.next_int(index + 1)
            runs[index], runs[other] = runs[other], runs[index]
        for start in range(0, len(runs), TELL_GROUP):
            group: list[EvaluationRecord] = [
                {
                    "candidate": run["candidate"],
                    "replicate": run["replicate"],
                    "seed": run["seed"],
                    "metrics": evaluate(run["candidate"]["values"], run["seed"]),
                }
                for run in runs[start : start + TELL_GROUP]
            ]
            search.tell(group)
    return search.outcome(), search.log_json()


def near_far(values: Values, seed: int) -> Metrics:
    """Measure the golden searches' model: near the origin and far from (2, 2, 2)."""
    near = (seed % BIAS_MODULUS) / BIAS_MODULUS
    far = 0.0
    for value in values.values():
        x = number(value)
        near += x * x
        far += (x - FAR_POINT) * (x - FAR_POINT)
    return {"near": near, "far": far}


def box(dimensions: int, bound: float) -> dict[str, object]:
    """Parameters x0, x1, ... on [-bound, bound]."""
    return {
        f"x{index}": {"kind": "real", "min": -bound, "max": bound} for index in range(dimensions)
    }


def best(outcome: SearchOutcome) -> float:
    """Return the smallest first objective of a search's evaluations."""
    return min(
        (evaluation["objectives"][0] for evaluation in outcome.get("evaluations", [])),
        default=math.inf,
    )


def test_every_registered_model_reproduces_its_baseline_at_every_baseline_seed() -> None:
    """Each registered model reproduces its v3_manifest baseline at every seed, to the bit."""
    stored = load_baselines()
    listed = [model["id"] for model in motes.models.list()]
    expect.equal(len(listed), REGISTERED_MODEL_COUNT)
    expect.true("heavens-river" in listed, "heavens-river to be registered")
    expect.equal(listed, list(stored))
    for model_id, by_seed in stored.items():
        for seed, entry in by_seed.items():
            metrics = motes.models.evaluate(model_id, seed=seed, ticks=entry["ticks"])
            expect.equal(
                {(model_id, seed): {name: bits(value) for name, value in metrics.items()}},
                {(model_id, seed): {n: metric["bits"] for n, metric in entry["metrics"].items()}},
            )
            expect.equal(
                {(model_id, seed): readouts_and_digest(model_id, seed, entry["ticks"])},
                {(model_id, seed): (entry["agents"], entry["digest"])},
            )


def readouts_and_digest(
    model_id: str,
    seed: int,
    ticks: int,
) -> tuple[list[dict[str, object]], str]:
    """Read out every agent layer of a model after some ticks, and its snapshot's digest.

    The metrics are read before the snapshot, as the baseline takes it.

    Reading a generated field realises its chunks, which the snapshot records.
    """
    world = motes.models.create(model_id, seed=seed)
    world.run(ticks)
    world.metrics()
    readouts: list[dict[str, object]] = []
    for index, layer in enumerate(world.agent_layers):
        data = world.agents(index)
        readouts.append(
            {
                "colour": digest_doubles(data["colour"]),
                "count": len(data["slots"]),
                "heading": digest_doubles(data["heading"]),
                "kind": layer["kind"],
                "positions": digest_doubles(data["positions"]),
                "size": digest_doubles(data["size"]),
                "slots": digest_doubles([float(slot) for slot in data["slots"]]),
            },
        )
    return readouts, fnv1a64(world.serialise())


SEARCHERS: list[tuple[str, dict[str, object], int]] = [
    ("grid", {"name": "grid", "levels": 4}, 1),
    ("random", {"name": "random"}, 1),
    ("latin-hypercube", {"name": "latin-hypercube", "samples": 40}, 1),
    ("sobol", {"name": "sobol"}, 1),
    (
        "annealing",
        {
            "name": "annealing",
            "initialTemperature": 5,
            "finalTemperature": 0.05,
            "coolingMoves": 60,
            "stepSize": 0.15,
        },
        1,
    ),
    ("genetic", {"name": "genetic", "populationSize": 8}, 1),
    ("nsga2 one objective", {"name": "nsga2", "populationSize": 8}, 1),
    ("nsga2 two objectives", {"name": "nsga2", "populationSize": 8}, 2),
]


def test_every_golden_search_is_reproduced_through_the_step_api() -> None:
    """Each searcher configuration of v3_manifest gives its log digest, metrics and best."""
    golden = load_manifest()["search"]
    rng = motes.Rng(SHUFFLE_SEED)
    computed: dict[str, object] = {}
    for name, searcher, objective_count in SEARCHERS:
        objectives = [{"name": "near", "direction": "minimise"}]
        if objective_count > 1:
            objectives.append({"name": "far", "direction": "minimise"})
        options = {"space": box(3, 3.0), "objectives": objectives, "searcher": searcher, **SEARCH}
        outcome, text = drive(options, near_far, rng)
        expect.equal(json.loads(text), outcome["log"])
        computed[name] = {
            "runs": len(outcome["log"]),
            "candidates": len(outcome.get("evaluations", [])),
            "logDigest": fnv1a64(text.encode()),
            "metricsDigest": digest_doubles(
                [value for record in outcome["log"] for value in record["metrics"].values()],
            ),
            "best": bits(best(outcome)),
        }
    expect.equal(computed, golden)


def log_entry(outcome: SearchOutcome) -> dict[str, object]:
    """Summarise a numerical searcher's log as searchNumeric holds it."""
    evaluations = outcome.get("evaluations", [])
    return {
        "evaluations": len(evaluations),
        "objectives": [bits(evaluation["objectives"][0]) for evaluation in evaluations],
        "valuesDigest": digest_doubles(
            [
                number(value)
                for record in outcome["log"]
                for value in record["candidate"]["values"].values()
            ],
        ),
    }


def rosenbrock(values: Values, _seed: int) -> Metrics:
    """Evaluate the two-dimensional Rosenbrock function."""
    a, b = number(values["x0"]), number(values["x1"])
    valley = (b - a * a) * (b - a * a)
    return {"value": 100.0 * valley + (1.0 - a) * (1.0 - a)}


def multimodal(values: Values, _seed: int) -> Metrics:
    """Evaluate the one-dimensional multimodal benchmark."""
    x = number(values["x"])
    return {"value": -((1.4 - 3.0 * x) * motes.sin(18.0 * x))}


def morris_function(values: Values, _seed: int) -> Metrics:
    """Evaluate the screened function of the Morris golden."""
    a, b, c = (number(values[name]) for name in "abc")
    return {"value": a + b * b + motes.sin(3.0 * c)}


def ishigami(values: Values, _seed: int) -> Metrics:
    """Evaluate the Ishigami function over the unit cube."""
    x0, x1, x2 = (-math.pi + 2.0 * math.pi * number(values[name]) for name in "abc")
    first = motes.sin(x0)
    second = motes.sin(x1)
    return {"value": first + 7.0 * (second * second) + 0.1 * motes.pow_int(x2, 4) * first}


def as_morris(outcome: AnalysisOutcome) -> MorrisOutcome:
    """Narrow an outcome to a Morris analysis's."""
    if outcome["method"] != "morris":
        message = "expected Morris indices"
        raise TypeError(message)
    return outcome


def as_sobol(outcome: AnalysisOutcome) -> SobolOutcome:
    """Narrow an outcome to a Sobol analysis's."""
    if outcome["method"] != "sobol":
        message = "expected Sobol indices"
        raise TypeError(message)
    return outcome


def test_the_numerical_searches_and_sensitivity_indices_are_reproduced() -> None:
    """CMA-ES, Bayesian optimisation, Morris and Sobol match v3_manifest searchNumeric."""
    golden = load_manifest()["searchNumeric"]
    rng = motes.Rng(SHUFFLE_SEED)
    single = [{"name": "value", "direction": "minimise"}]
    cmaes, _ = drive(
        {
            "space": box(2, 2.048),
            "objectives": single,
            "searcher": {"name": "cmaes"},
            "budget": 160,
            "seed": 3,
            "batchSize": 8,
        },
        rosenbrock,
        rng,
    )
    bayesian, _ = drive(
        {
            "space": {"x": {"kind": "real", "min": 0, "max": 1.2}},
            "objectives": single,
            "searcher": {"name": "bayesian"},
            "budget": 12,
            "seed": 2,
            "batchSize": 1,
        },
        multimodal,
        rng,
    )
    unit = {"kind": "real", "min": 0, "max": 1}
    space = {"a": unit, "b": unit, "c": unit}
    morris = motes.search.analyse(
        {
            "space": space,
            "metric": "value",
            "seed": 1,
            "method": {"name": "morris", "levels": 4, "trajectories": 8},
        },
        morris_function,
    )
    sobol = motes.search.analyse(
        {
            "space": space,
            "metric": "value",
            "seed": 1,
            "method": {"name": "sobol", "samples": 256, "resamples": 20},
        },
        ishigami,
    )

    sobol_indices = as_sobol(sobol)

    def estimates(pick: Callable[[SobolIndices], Estimate]) -> list[dict[str, object]]:
        return [
            {
                "value": bits(pick(own)["value"]),
                "interval": [bits(end) for end in pick(own)["interval"]],
            }
            for own in sobol_indices["parameters"].values()
        ]

    computed = {
        "cmaes": log_entry(cmaes),
        "bayesian": log_entry(bayesian),
        "morris": [
            {
                "mu": bits(own["mu"]),
                "muStar": bits(own["muStar"]),
                "sigma": bits(own["sigma"]),
                "effects": [bits(effect) for effect in own["effects"]],
            }
            for own in as_morris(morris)["parameters"].values()
        ],
        "sobol": {
            "firstOrder": estimates(lambda own: own["firstOrder"]),
            "total": estimates(lambda own: own["total"]),
            "variance": bits(sobol_indices["variance"]),
        },
    }
    expect.equal(computed, {key: golden[key] for key in NUMERIC_KEYS})


def model_search(**changes: object) -> dict[str, object]:
    """Configure a small search over the Game of Life's density."""
    return {
        "model": "life",
        "values": {"size": SIZE},
        "ranges": {"density": {"min": 0.1, "max": 0.6}},
        "ticks": TICKS,
        "objectives": [{"name": "density", "direction": "maximise"}],
        "searcher": {"name": "genetic", "populationSize": 4},
        "budget": 24,
        "replicates": 2,
        "seed": SEED,
        "batchSize": 4,
        **changes,
    }


def test_a_pool_completing_runs_out_of_order_reproduces_the_sequential_log() -> None:
    """Runs handed to workers and returned newest first give the in-process search."""
    options = model_search()
    sequential = motes.search.outcome(options)
    search = motes.search.create(options)
    pending: list[RunRequest] = []
    while not search.done:
        pending.extend(search.ask(3 - len(pending)))
        if pending:
            search.tell([motes.search.evaluate_run(options, pending.pop())])
    expect.equal(search.outcome(), sequential)
    expect.equal(motes.search.run(options), sequential["log"])


@pytest.mark.parametrize("searcher", [{"name": "random"}, {"name": "genetic", "populationSize": 4}])
def test_shards_merge_into_the_unsharded_log(searcher: dict[str, object]) -> None:
    """Every shard's log, merged, is the log of the whole search."""
    whole = motes.search.run(model_search(searcher=searcher))
    shards = [
        motes.search.outcome(
            model_search(searcher=searcher, shard={"index": index, "count": SHARDS}),
        )
        for index in range(1, SHARDS + 1)
    ]
    expect.true(
        all("evaluations" not in shard for shard in shards),
        "shards to have no evaluations",
    )
    expect.equal(motes.search.merge([shard["log"] for shard in shards]), whole)
    with pytest.raises(motes.MotesError):
        motes.search.merge([shards[0]["log"]])


def test_a_logs_summary_gives_the_objectives_the_search_told() -> None:
    """A finished log's summary has the evaluations; a partial one drops incomplete candidates."""
    options = model_search()
    outcome = motes.search.outcome(options)
    summary = motes.search.summarise(options, outcome["log"])
    expect.equal(summary["pending"], 0)
    expect.equal(
        [
            {"candidate": c["candidate"], "objectives": c["objectives"]}
            for c in summary["candidates"]
        ],
        outcome["evaluations"],
    )
    partial = motes.search.summarise(options, outcome["log"][:3])
    expect.equal((len(partial["candidates"]), partial["pending"]), (1, 1))


def test_an_observed_runs_statistics_are_those_of_the_samples_a_caller_read() -> None:
    """The engine's observed runs and `observed` over a caller's samples give the same metrics."""
    options = {
        "model": "life",
        "values": {"size": 8},
        "ranges": {"density": {"min": 0, "max": 1}},
        "ticks": 4,
        "observe": {"from": 0, "every": 2},
        "aggregate": "worst",
        "objectives": [{"name": "alive.min", "direction": "max"}],
        "searcher": {"name": "random"},
        "budget": 2,
        "replicates": 2,
        "seed": 3,
    }
    outcome = motes.search.outcome(options)
    least = []
    for record in outcome["log"]:
        world = motes.models.create(
            "life",
            {"size": 8, **record["candidate"]["values"]},
            seed=record["seed"],
        )
        samples = [world.metrics()]
        for _ in range(2):
            world.run(2)
            samples.append(world.metrics())
        observed = motes.search.observed(samples, world.metrics())
        expect.equal(record["metrics"], observed)
        least.append(observed["alive.min"])
    expect.equal(outcome["evaluations"][0]["objectives"], [-min(least)])
    with pytest.raises(motes.MotesError, match="aggregate worst needs replicates of at least 2"):
        motes.search.outcome({**options, "replicates": 1})
    with pytest.raises(motes.MotesError):
        motes.search.observed([], {"alive": 1.0})


def test_records_keep_every_bit_and_batches_are_reported() -> None:
    """A metric of -0.0 crosses both ways, and on_batch sees every record once."""
    seen: list[EvaluationRecord] = []
    options = {
        "space": box(2, 1.0),
        "objectives": [{"name": "near", "direction": "minimise"}],
        "searcher": {"name": "random"},
        "budget": 6,
        "seed": 1,
    }
    log = motes.search.run(options, lambda _values, _seed: {"near": -0.0}, on_batch=seen.extend)
    expect.equal(seen, log)
    expect.true(
        all(math.copysign(1.0, record["metrics"]["near"]) < 0 for record in log),
        "-0.0 to survive",
    )


def test_evaluate_receives_each_runs_values_and_seed() -> None:
    """A caller's evaluate is given the run's own values and seed, for searches and analyses."""
    options = {
        "space": box(2, 1.0),
        "objectives": [{"name": "near", "direction": "minimise"}],
        "searcher": {"name": "random"},
        "budget": 6,
        "replicates": 2,
        "seed": 1,
    }
    log = motes.search.run(options, lambda values, seed: {"near": seed + number(values["x0"])})
    expect.true(
        all(
            record["metrics"]["near"]
            == record["seed"] + number(record["candidate"]["values"]["x0"])
            for record in log
        ),
        "each record's metric to come from its own seed and values",
    )


def test_refused_requests_raise_the_engines_errors() -> None:
    """Invalid options, records and values raise MotesError subclasses with the engine's message."""
    with pytest.raises(motes.MotesError, match="no model has the id"):
        motes.models.create("no-such-model", seed=1)
    with pytest.raises(motes.MotesError, match="no parameter nothing"):
        motes.models.create("life", seed=1, nothing=1)
    with pytest.raises(motes.MotesError):
        motes.search.create(model_search(budget=0))
    search = motes.search.create(model_search())
    run = search.ask(1)[0]
    record: EvaluationRecord = {**run, "metrics": {"density": 0.5}, "seed": run["seed"] + 1}
    with pytest.raises(motes.MotesError):
        search.tell([record])
    with pytest.raises(motes.MotesError):
        search.outcome()
    with pytest.raises(motes.MotesError, match="no model has the id"):
        motes.models.get("no-such-model")
    listed = {model["id"]: model for model in motes.models.list()}
    expect.equal(motes.models.get("life"), listed["life"])


def test_a_model_world_steps_saves_restores_and_reads_out_layers() -> None:
    """The world handle runs, measures, snapshots and reads its space and layers."""
    world = motes.models.create("life", {"size": SIZE}, seed=SEED)
    expect.equal(world.values["size"], SIZE)
    world.step()
    world.step()
    saved = world.serialise()
    world.run(2)
    later = world.metrics()
    world.restore(saved)
    expect.equal(world.tick, 2)
    world.run(2)
    expect.equal(world.metrics(), later)
    expect.equal(later, motes.models.evaluate("life", seed=SEED, ticks=TICKS, size=SIZE))
    space = world.space()
    expect.equal(space["cellCount"], SIZE * SIZE)
    expect.equal(space["axisSizes"], [SIZE, SIZE])
    expect.equal(
        space["spaceKind"],
        {"kind": "cubic", "axes": [{"size": SIZE, "wrap": True}, {"size": SIZE, "wrap": True}]},
    )
    expect.equal(len(space["centres"]), space["cellCount"] * space["dimensions"])
    expect.equal(world.cell_containing([2, 3]), 3 * SIZE + 2)
    expect.equal(world.cell_containing([SIZE, 0]), 0)
    layer = world.layers[0]
    data = world.layer(layer["kind"], layer["field"])
    expect.true(data["anchored"], "life's cells to be anchored")
    expect.equal(data["slots"], list(range(SIZE * SIZE)))
    expect.equal(data["positions"], [])


def test_heavens_river_multiscale_inspection_and_observation_invariance() -> None:
    """1.8M heavens-river ModelWorld exposes 3 tiers and pure views without state mutation."""
    world = motes.models.create("heavens-river", seed=HEAVENS_RIVER_SEED)
    expect.equal(world.tier_count, HEAVENS_RIVER_TIERS)
    macro_space = world.space()
    expect.equal(macro_space["cellCount"], HEAVENS_RIVER_SEGMENTS)
    expect.equal(macro_space["centres"], [])
    expect.equal(macro_space["spaceKind"]["kind"], "topopolis")
    expect.equal(world.tier_space(0)["cellCount"], ORBITAL_CELLS)
    expect.equal(world.tier_space(0)["spaceKind"]["kind"], "orbitalSystem")
    expect.equal(world.tier_space(2)["cellCount"], INTERIOR_CELLS)
    expect.equal(world.tier_space(2)["spaceKind"]["kind"], "topopolis")
    with pytest.raises(motes.OutOfRangeError):
        world.tier_space(HEAVENS_RIVER_TIERS)
    with pytest.raises(motes.NotAllowedError):
        world.layer("segment", "water")

    world.run(HEAVENS_RIVER_STEPS)
    before = world.serialise()
    expect.equal(before[:MAGIC_BYTES], MOTA_MAGIC)
    orbital = world.orbital_frame()
    expect.true(orbital is not None, "heavens-river to expose orbital_frame")
    if orbital is not None:
        expect.equal(orbital["tick"], HEAVENS_RIVER_STEPS)
        expect.true(len(orbital["bodies"]) > 0, "orbital_frame to list bodies")
        expect.true(len(orbital["knotCenterline"]) > 0, "orbital_frame to include centerline")
    segment = world.segment_frame(PROBE_SEGMENT, "water")
    expect.true(segment is not None, "heavens-river to expose segment_frame")
    if segment is not None:
        expect.equal(segment["segment"], PROBE_SEGMENT)
        expect.true(len(segment["values"]) > 0, "segment_frame to hold grid values")
    cell_value = world.inspect_segment_cell(PROBE_SEGMENT, "water", 0)
    expect.true(math.isfinite(cell_value), "inspect_segment_cell to return a finite readout")
    expect.equal(world.serialise(), before)

    restored = motes.models.create("heavens-river", seed=HEAVENS_RIVER_SEED)
    restored.restore(before)
    world.run(2)
    restored.run(2)
    expect.equal(restored.serialise(), world.serialise())


def test_a_model_world_reads_out_its_agents_as_aligned_lists() -> None:
    """Flocking's boids come out with a position and a heading per coordinate."""
    world = motes.models.create("flocking", seed=SEED)
    layers = world.agent_layers
    expect.equal([layer["kind"] for layer in layers], ["boid"])
    expect.equal(layers[0]["heading"], ["vx", "vy"])
    data = world.agents(0)
    count = len(data["slots"])
    expect.true(count > 0, "flocking to start with boids")
    expect.equal(len(data["positions"]), 2 * count)
    expect.equal(len(data["heading"]), 2 * count)
    expect.equal(data["colour"], [])
    expect.equal(motes.models.create("life", seed=SEED).agent_layers, [])
    with pytest.raises(motes.OutOfRangeError):
        world.agents(1)


def test_a_model_analysis_equals_the_one_performed_by_the_caller() -> None:
    """The engine's analysis of a model equals its runs performed one by one and told in reverse."""
    options = {
        "model": "life",
        "values": {"size": SIZE},
        "ranges": {"density": {"min": 0.1, "max": 0.6}},
        "ticks": TICKS,
        "metric": "density",
        "seed": SEED,
        "method": {"name": "morris", "levels": 4, "trajectories": 3},
    }
    runner = model_search(budget=1)
    records = [
        motes.search.evaluate_run(runner, run) for run in motes.search.analysis_runs(options)
    ]
    expect.equal(
        motes.search.analysis_finish(options, records[::-1]),
        motes.search.analyse(options),
    )


@pytest.mark.parametrize(
    "method",
    [
        {"name": "morris", "levels": 4, "trajectories": 3},
        {"name": "sobol", "samples": 8, "resamples": 20},
    ],
    ids=["morris", "sobol"],
)
@pytest.mark.parametrize("count", [2, SHARDS, 7])
def test_analysis_shards_merge_into_the_unsharded_analysis(
    method: dict[str, object],
    count: int,
) -> None:
    """Every shard's records, merged, give the indices of the whole analysis, bit for bit."""
    options = {
        "model": "life",
        "values": {"size": SIZE},
        "ranges": {"density": {"min": 0.1, "max": 0.6}},
        "ticks": TICKS,
        "metric": "density",
        "replicates": 2,
        "seed": SEED,
        "method": method,
    }
    whole = motes.search.analyse(options)
    shards = [
        motes.search.analyse_shard({**options, "shard": {"index": index, "count": count}})
        for index in range(1, count + 1)
    ]
    expect.true(all(shards), "every shard to hold runs")
    expect.equal(motes.search.merge_analysis(options, shards[::-1]), whole)
    expect.equal(
        sum(len(shard) for shard in shards),
        len(motes.search.analysis_runs(options)),
    )
    with pytest.raises(motes.MotesError):
        motes.search.merge_analysis(options, shards[1:])
    with pytest.raises(motes.MotesError):
        motes.search.merge_analysis(options, [*shards, shards[0]])
    with pytest.raises(motes.MotesError):
        motes.search.analyse({**options, "shard": {"index": 1, "count": count}})


def test_a_sharded_analysis_over_a_space_is_performed_by_the_caller() -> None:
    """The runs of a shard of an analysis over a space are the caller's, as for a whole one."""
    options = {
        "space": {
            "a": {"kind": "real", "min": 0, "max": 1},
            "b": {"kind": "real", "min": 0, "max": 1},
        },
        "metric": "value",
        "seed": 1,
        "method": {"name": "sobol", "samples": 8},
    }

    def value(values: Values, _seed: int) -> Metrics:
        return {"value": number(values["a"]) + 2 * number(values["b"])}

    shards = [
        motes.search.analyse_shard({**options, "shard": {"index": index, "count": 2}}, value)
        for index in (1, 2)
    ]
    expect.equal(motes.search.merge_analysis(options, shards), motes.search.analyse(options, value))


def test_the_readme_models_example_runs_as_it_says() -> None:
    """The README holds readme_models_example.py verbatim, and its results are as it says."""
    example = Path(__file__).with_name("readme_models_example.py").read_text(encoding="utf-8")
    readme = (Path(__file__).resolve().parents[1] / "README.md").read_text(encoding="utf-8")
    body = example.split('"""', 2)[2].lstrip("\n")
    expect.true(f"```python\n{body}print(" in readme, "the README to hold and print the example")
    module = importlib.import_module(".readme_models_example", __package__)
    expect.equal(module.ids, [model["id"] for model in motes.models.list()])
    expect.equal(module.cells, README_CELLS)
    expect.true(module.identical, "the stepped search to equal the search run at once")
    expect.true(module.merged, "the merged shards to equal the whole log")
