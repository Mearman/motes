# Copyright 2026 Joseph Mearman
"""The template of Heaven's River printed as Python reaches the registered model's atlas."""

from __future__ import annotations

import motes
import pytest

from . import expect
from ._manifest import bits, fnv1a64, load_baselines
from .test_document_corpus import build_of, corpus_directory

# The snapshot is compared on the first ticks, where the couplings first act, then every tenth.
FIRST_TICKS = 3
CHECK_EVERY = 10


def test_the_template_reaches_the_registered_snapshot_and_the_baseline_metrics() -> None:
    """Each compared snapshot equals the registered model's, and so do the baseline's metrics."""
    by_seed = load_baselines()["heavens-river"]
    baseline = by_seed[min(by_seed)]
    world = build_of(corpus_directory() / "heavens-river.py")(baseline["seed"], None)
    registered = motes.models.create("heavens-river", seed=baseline["seed"])
    expect.equal(fnv1a64(world.serialise()), fnv1a64(registered.serialise()))
    for tick in range(1, baseline["ticks"] + 1):
        world.step()
        registered.step()
        if tick <= FIRST_TICKS or tick % CHECK_EVERY == 0:
            expect.equal(fnv1a64(world.serialise()), fnv1a64(registered.serialise()))
    reached = world.metrics()
    expect.equal(sorted(reached), sorted(baseline["metrics"]))
    expect.equal(
        {name: bits(value) for name, value in reached.items()},
        {name: entry["bits"] for name, entry in baseline["metrics"].items()},
    )


def test_the_template_builds_the_registered_world_from_chosen_values_and_refuses_bad_ones() -> None:
    """Chosen values reach the registered model's world, and a value out of range is refused."""
    values: dict[str, float] = {
        "focusSegment": 1234,
        "riverFlow": 1.5,
        "segments": 3600,
        "surveillance": 0.4,
    }
    build = build_of(corpus_directory() / "heavens-river.py")
    world = build(3, {**values})
    registered = motes.models.create("heavens-river", values, seed=3)
    world.run(4)
    registered.run(4)
    expect.equal(fnv1a64(world.serialise()), fnv1a64(registered.serialise()))
    refused: list[dict[str, object]] = [
        {"riverFlow": 3},
        {"segments": 100},
        {"focusSegment": 1.5},
        {"unknown": 1},
    ]
    for bad in refused:
        with pytest.raises(ValueError, match=r"heavens-river|outside|whole|integer"):
            build(1, bad)
