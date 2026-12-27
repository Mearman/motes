# Copyright 2026 Joseph Mearman
"""The corpus printed as Python gives, on the wheel, what the same documents give as TypeScript."""

from __future__ import annotations

import importlib.util
import json
import math
import os
from pathlib import Path
from typing import TYPE_CHECKING, cast

import motes
import pytest

from . import expect
from ._manifest import baseline_seeds, bits, fnv1a64, load_baselines
from .test_scenarios import digest_doubles

if TYPE_CHECKING:
    from collections.abc import Callable
    from types import ModuleType

    from motes.model import Simulation

ROOT = Path(__file__).resolve().parents[3]
MANIFEST = ROOT / "test" / "fixtures" / "document" / "corpus.json"
# What a document carries of a registered model: not its title, summary, category or baseline ticks.
DECLARED = ("id", "parameters", "defaults", "layers", "agentLayers")
DIRECTORY_VARIABLE = "MOTES_CORPUS_DIR"

# The tick a gallery form's picture is compared at, and how many woken segments are read there.
SHOWN_TICKS = 6
SEGMENTS_READ = 5

Described = float | str


def corpus_directory() -> Path:
    """Return the directory `scripts/emit-corpus.ts` wrote the printed programs and outcomes to."""
    directory = os.environ.get(DIRECTORY_VARIABLE)
    if directory is None:
        message = f"{DIRECTORY_VARIABLE} names the directory scripts/emit-corpus.ts wrote"
        raise RuntimeError(message)
    return Path(directory)


def cases() -> list[dict[str, object]]:
    """Return the corpus manifest's cases, which the TypeScript tests read too."""
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    return cast("list[dict[str, object]]", manifest["cases"])


def describe(value: float) -> Described:
    """Return a number as the TypeScript side's JSON holds it: infinities, NaN and -0 by name."""
    if math.isnan(value):
        return "nan"
    if math.isinf(value):
        return "inf" if value > 0 else "-inf"
    if value == 0 and math.copysign(1.0, value) < 0:
        return "-0"
    return value


def module_of(path: Path) -> ModuleType:
    """Load a printed program, which exports `build` and `definition`."""
    spec = importlib.util.spec_from_file_location(path.stem, path)
    if spec is None or spec.loader is None:
        message = f"no program {path}"
        raise FileNotFoundError(message)
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


def build_of(path: Path) -> Callable[[int, dict[str, object] | None], Simulation]:
    """Load a printed program and return its `build`, of a seed and values chosen over defaults."""
    return cast("Callable[[int, dict[str, object] | None], Simulation]", module_of(path).build)


def readouts(world: Simulation) -> list[dict[str, object]]:
    """Read out each agent layer of a world as a baseline holds it."""
    result: list[dict[str, object]] = []
    for index, layer in enumerate(world.agent_layers):
        data = world.agents(index)
        result.append(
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
    return result


def registered_cases() -> list[dict[str, object]]:
    """Return the cases of a registered model's defaults, which its baseline is of."""
    return [case for case in cases() if "registered" in case and "values" not in case]


@pytest.mark.parametrize("case", cases(), ids=lambda case: str(case["id"]))
def test_the_printed_python_matches_the_printed_typescript(case: dict[str, object]) -> None:
    """Each program's metrics and snapshot digest equal the TypeScript run's, bit for bit."""
    directory = corpus_directory()
    expected = json.loads((directory / f"{case['id']}.expected.json").read_text(encoding="utf-8"))
    values = cast("dict[str, object] | None", case.get("values"))
    world = build_of(directory / f"{case['id']}.py")(cast("int", case["seed"]), values)
    world.run(cast("int", case["ticks"]))
    metrics = {name: describe(value) for name, value in world.metrics().items()}
    expect.equal(metrics, expected["metrics"])
    expect.equal(fnv1a64(world.serialise()), expected["digest"])
    expect.equal(readouts(world), expected["agents"])


def shown(world: Simulation | motes.ModelWorld) -> list[object]:
    """Return what a world shows of its spaces, its ring and some of the ring's segments."""
    orbital = world.orbital_frame()
    segments = (
        [0]
        if orbital is None
        else sorted({0, *orbital["dockSegments"][:1], *orbital["activeSegments"][:SEGMENTS_READ]})
    )
    frames = [
        world.segment_frame(segment, layer["field"], layer["kind"])
        for segment in segments
        for layer in world.layers
    ]
    last = world.space()["cellCount"] - 1
    spaces = [world.tier_space(tier) for tier in range(world.tier_count)]
    return [world.space(), spaces, world.centre_of(last), orbital, *frames]


@pytest.mark.parametrize("case", registered_cases(), ids=lambda case: str(case["id"]))
def test_the_printed_python_shows_what_the_registered_model_shows(case: dict[str, object]) -> None:
    """A gallery form's spaces, orbital frame and segments are the registered model's own."""
    seed = cast("int", case["seed"])
    world = build_of(corpus_directory() / f"{case['id']}.py")(seed, None)
    registered = motes.models.create(str(case["registered"]), seed=seed)
    world.run(SHOWN_TICKS)
    registered.run(SHOWN_TICKS)
    expect.equal(shown(world), shown(registered))


def baseline_comparisons() -> list[tuple[dict[str, object], int]]:
    """Return each gallery form with each seed the baselines are stored at."""
    return [(case, seed) for case in registered_cases() for seed in baseline_seeds()]


@pytest.mark.parametrize(
    ("case", "seed"),
    baseline_comparisons(),
    ids=[f"{case['id']}-seed-{seed}" for case, seed in baseline_comparisons()],
)
def test_the_printed_python_reproduces_the_stored_baseline(
    case: dict[str, object],
    seed: int,
) -> None:
    """A gallery form's metric bits, agent readouts and snapshot equal the baseline at each seed."""
    baseline = load_baselines()[str(case["registered"])][seed]
    expect.equal(case["ticks"], baseline["ticks"])
    world = build_of(corpus_directory() / f"{case['id']}.py")(seed, None)
    world.run(cast("int", baseline["ticks"]))
    expect.equal(
        {name: bits(value) for name, value in world.metrics().items()},
        {name: metric["bits"] for name, metric in baseline["metrics"].items()},
    )
    expect.equal(readouts(world), baseline["agents"])
    # The snapshot comes after the metrics, as the baseline takes it.
    # A metric that reads a generated field realises its chunks, which the snapshot records.
    expect.equal(fnv1a64(world.serialise()), baseline["digest"])


def test_every_registered_model_is_compared_at_every_baseline_seed() -> None:
    """Every registered model's gallery form is compared with its stored baseline at every seed."""
    registered = sorted(str(model["id"]) for model in motes.models.list())
    expect.equal(
        sorted((str(case["registered"]), seed) for case, seed in baseline_comparisons()),
        sorted((model_id, seed) for model_id in registered for seed in baseline_seeds()),
    )


@pytest.mark.parametrize("case", registered_cases(), ids=lambda case: str(case["id"]))
def test_the_printed_python_declares_the_registered_model(case: dict[str, object]) -> None:
    """A gallery form's parameters, defaults, layers and agent layers are the registered model's."""
    registered: dict[str, object] = dict(motes.models.get(str(case["registered"])))
    declared: dict[str, object] = module_of(corpus_directory() / f"{case['id']}.py").definition()
    # A round trip through JSON gives lists where a TypedDict holds tuples, as the registry's.
    expect.equal(
        {name: json.loads(json.dumps(declared[name])) for name in DECLARED},
        {name: registered[name] for name in DECLARED},
    )
    declared_names = list(cast("dict[str, object]", declared["parameters"]))
    registered_names = list(cast("dict[str, object]", registered["parameters"]))
    expect.equal(declared_names, registered_names)
    expect.equal(case["ticks"], registered["baselineTicks"])


@pytest.mark.parametrize(
    "case",
    [case for case in cases() if "registered" in case and "values" in case],
    ids=lambda case: str(case["id"]),
)
def test_the_printed_python_lays_out_the_registered_model_at_its_values(
    case: dict[str, object],
) -> None:
    """A layer's range may follow a parameter, so the layers at chosen values are the registered."""
    values = cast("dict[str, object]", case["values"])
    world = build_of(corpus_directory() / f"{case['id']}.py")(cast("int", case["seed"]), values)
    chosen = cast("dict[str, float | str]", values)
    registered = motes.models.create(
        str(case["registered"]),
        chosen,
        seed=cast("int", case["seed"]),
    )
    expect.equal(
        json.loads(json.dumps(world.layers)),
        json.loads(json.dumps(registered.layers)),
    )
    expect.equal(
        json.loads(json.dumps(world.agent_layers)),
        json.loads(json.dumps(registered.agent_layers)),
    )


def test_the_corpus_has_a_program_for_every_case() -> None:
    """Every case of the manifest was printed, so a case cannot be missing from the Python run."""
    printed = {path.stem for path in corpus_directory().glob("*.py")}
    expect.equal(printed, {str(case["id"]) for case in cases()})
