# Copyright 2026 Joseph Mearman
"""The Python models reproduce, through the wheel, the worlds of the registered models."""

from __future__ import annotations

import importlib.util
from typing import TYPE_CHECKING, Callable, cast

from . import expect
from ._manifest import ROOT, fnv1a64, load_manifest

if TYPE_CHECKING:
    import motes

MODELS = ROOT / "examples" / "python"


def build_of(module: str) -> Callable[[int], motes.World]:
    """Load a model's source and return its build function."""
    spec = importlib.util.spec_from_file_location(module, MODELS / f"{module}.py")
    if spec is None or spec.loader is None:
        message = f"no model {module}"
        raise FileNotFoundError(message)
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return cast("Callable[[int], motes.World]", loaded.build)


def test_every_python_model_reproduces_the_registered_world() -> None:
    """Each model's snapshot after the committed ticks matches v3_manifest crossLanguageModels."""
    digests = load_manifest()["crossLanguageModels"]
    for entry in digests["models"].values():
        world = build_of(entry["module"])(digests["seed"])
        world.run(digests["ticks"])
        expect.equal(fnv1a64(world.serialise()), entry["digest"])
