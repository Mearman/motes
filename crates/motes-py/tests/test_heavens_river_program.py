# Copyright 2026 Joseph Mearman
"""The Python source of Heaven's River reaches the registered model's atlas and metrics to the bit."""

from __future__ import annotations

import importlib.machinery
import importlib.util
from typing import TYPE_CHECKING, Callable, cast

import motes
import pytest

from . import expect
from ._manifest import ROOT, bits, fnv1a64, load_manifest

if TYPE_CHECKING:
    from collections.abc import Mapping
    from types import ModuleType

PROGRAM = ROOT / "src" / "models" / "programs" / "heavens-river.py.txt"
# The snapshot is compared on the first few ticks, where the couplings first act, and every tenth after.
FIRST_TICKS = 3
CHECK_EVERY = 10


def program() -> ModuleType:
    """Load the program, which exports `build` and `metrics`."""
    loader = importlib.machinery.SourceFileLoader("heavens_river", str(PROGRAM))
    spec = importlib.util.spec_from_loader("heavens_river", loader)
    if spec is None:
        message = f"no program {PROGRAM}"
        raise FileNotFoundError(message)
    loaded = importlib.util.module_from_spec(spec)
    loader.exec_module(loaded)
    return loaded


def test_the_program_reaches_the_registered_snapshot_and_the_baseline_metrics() -> None:
    """Every compared tick's snapshot equals the registered model's, and the baseline's metrics do too."""
    baseline = load_manifest()["baselines"]["heavens-river"]
    atlas = program().build(baseline["seed"])
    registered = motes.models.create("heavens-river", seed=baseline["seed"])
    expect.equal(fnv1a64(atlas.serialise()), fnv1a64(registered.serialise()))
    for tick in range(1, baseline["ticks"] + 1):
        atlas.step()
        registered.step()
        if tick <= FIRST_TICKS or tick % CHECK_EVERY == 0:
            expect.equal(fnv1a64(atlas.serialise()), fnv1a64(registered.serialise()))
    reached = cast("Callable[..., Mapping[str, float]]", program().metrics)(atlas)
    expect.equal(sorted(reached), sorted(baseline["metrics"]))
    expect.equal(
        {name: bits(value) for name, value in reached.items()},
        {name: entry["bits"] for name, entry in baseline["metrics"].items()},
    )


def test_the_program_builds_the_registered_world_from_chosen_values_and_refuses_bad_ones() -> None:
    """Chosen values reach the registered model's world, and a value outside its range is refused."""
    values = {"focusSegment": 1234, "riverFlow": 1.5, "segments": 3600, "surveillance": 0.4}
    module = program()
    atlas = module.build(3, values)
    registered = motes.models.create("heavens-river", values, seed=3)
    atlas.run(4)
    registered.run(4)
    expect.equal(fnv1a64(atlas.serialise()), fnv1a64(registered.serialise()))
    for bad in ({"riverFlow": 3}, {"segments": 100}, {"focusSegment": 1.5}, {"unknown": 1}):
        with pytest.raises(ValueError, match="heavens-river|outside|whole"):
            module.build(1, bad)
