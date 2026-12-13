# Copyright 2026 Joseph Mearman
"""The Python models reproduce, through the wheel, the worlds of the registered models."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
from typing import TYPE_CHECKING, Callable, cast

import motes

from . import expect

if TYPE_CHECKING:
    from types import ModuleType

ROOT = Path(__file__).resolve().parents[3]
DIGESTS = ROOT / "test" / "fixtures" / "python-model-digests.json"
MODELS = ROOT / "examples" / "python"
FNV_OFFSET = 0xCBF29CE484222325
FNV_PRIME = 0x100000001B3
MASK_64 = (1 << 64) - 1


def fnv1a64(data: bytes) -> str:
    """Hash bytes with 64-bit FNV-1a, as src/web/digest.ts does."""
    value = FNV_OFFSET
    for byte in data:
        value = ((value ^ byte) * FNV_PRIME) & MASK_64
    return f"{value:016x}"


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
    """Each model's snapshot after the committed ticks has the registered model's digest."""
    digests = json.loads(DIGESTS.read_text(encoding="utf-8"))
    for entry in digests["models"].values():
        world = build_of(entry["module"])(digests["seed"])
        world.run(digests["ticks"])
        expect.equal(fnv1a64(world.serialise()), entry["digest"])


def model_api_of(module: str) -> ModuleType:
    """Load a model declared with the model API."""
    spec = importlib.util.spec_from_file_location(
        f"model_{module}",
        MODELS / "model" / f"{module}.py",
    )
    if spec is None or spec.loader is None:
        message = f"no model API source {module}"
        raise FileNotFoundError(message)
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


def test_every_model_api_source_reproduces_the_registered_model() -> None:
    """Each declared model describes the registered one and its world has the registered digest."""
    digests = json.loads(DIGESTS.read_text(encoding="utf-8"))
    for model_id, entry in digests["models"].items():
        if not entry.get("modelApi"):
            continue
        source = model_api_of(entry["module"])
        # A round trip through JSON gives lists where a TypedDict holds tuples, as the registry's.
        expect.equal(json.loads(json.dumps(source.definition())), motes.models.get(model_id))
        world = source.build(digests["seed"])
        world.run(digests["ticks"])
        expect.equal(fnv1a64(world.serialise()), entry["digest"])
        reference = motes.models.create(model_id, seed=digests["seed"])
        reference.run(digests["ticks"])
        expect.equal(world.metrics(), reference.metrics())
        expect.equal(world.space(), reference.space())
        for layer in reference.layers:
            expect.equal(
                world.layer(layer["kind"], layer["field"]),
                reference.layer(layer["kind"], layer["field"]),
            )


def test_model_api_values_are_followed_as_the_registered_model_does() -> None:
    """Chosen values change the declared world as they change the registered one."""
    digests = json.loads(DIGESTS.read_text(encoding="utf-8"))
    chosen: dict[str, dict[str, float | str]] = {
        "forest-fire": {"density": 0.4, "growth": 0.02, "neighbourhood": "moore", "size": 20},
        "life": {"density": 0.25, "size": 24},
    }
    for model_id, entry in digests["models"].items():
        if not entry.get("modelApi"):
            continue
        world = model_api_of(entry["module"]).build(digests["seed"], chosen[model_id])
        reference = motes.models.create(model_id, chosen[model_id], seed=digests["seed"])
        world.run(digests["ticks"])
        reference.run(digests["ticks"])
        expect.equal(world.values, reference.values)
        expect.equal(fnv1a64(world.serialise()), fnv1a64(reference.serialise()))
        expect.equal(world.metrics(), reference.metrics())
