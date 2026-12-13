# Copyright 2026 Joseph Mearman
"""The corpus printed as Python gives, on the wheel, what the same documents give as TypeScript."""

from __future__ import annotations

import importlib.util
import json
import math
import os
from pathlib import Path
from typing import TYPE_CHECKING, Callable, Union, cast

import pytest

from . import expect
from .test_models import fnv1a64

if TYPE_CHECKING:
    import motes.model

ROOT = Path(__file__).resolve().parents[3]
MANIFEST = ROOT / "test" / "fixtures" / "document" / "corpus.json"
DIRECTORY_VARIABLE = "MOTES_CORPUS_DIR"

Described = Union[float, str]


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


def build_of(path: Path) -> Callable[[int], motes.model.Simulation]:
    """Load a printed program and return its `build`."""
    spec = importlib.util.spec_from_file_location(path.stem, path)
    if spec is None or spec.loader is None:
        message = f"no program {path}"
        raise FileNotFoundError(message)
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return cast("Callable[[int], motes.model.Simulation]", loaded.build)


@pytest.mark.parametrize("case", cases(), ids=lambda case: str(case["id"]))
def test_the_printed_python_matches_the_printed_typescript(case: dict[str, object]) -> None:
    """Each program's metrics and snapshot digest equal the TypeScript run's, bit for bit."""
    directory = corpus_directory()
    expected = json.loads((directory / f"{case['id']}.expected.json").read_text(encoding="utf-8"))
    world = build_of(directory / f"{case['id']}.py")(cast("int", case["seed"]))
    world.run(cast("int", case["ticks"]))
    metrics = {name: describe(value) for name, value in world.metrics().items()}
    expect.equal(metrics, expected["metrics"])
    expect.equal(fnv1a64(world.serialise()), expected["digest"])


def test_the_corpus_has_a_program_for_every_case() -> None:
    """Every case of the manifest was printed, so a case cannot be missing from the Python run."""
    printed = {path.stem for path in corpus_directory().glob("*.py")}
    expect.equal(printed, {str(case["id"]) for case in cases()})
