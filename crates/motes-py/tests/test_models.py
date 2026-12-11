# Copyright 2026 Joseph Mearman
"""The Python models reproduce, through the wheel, the worlds of the TypeScript models."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
from typing import TYPE_CHECKING, Callable, cast

from . import expect

if TYPE_CHECKING:
    import motes

ROOT = Path(__file__).resolve().parents[3]
DIGESTS = ROOT / "test" / "fixtures" / "python-model-digests.json"
MODELS = ROOT / "src" / "models" / "python"
FNV_OFFSET = 0xCBF29CE484222325
FNV_PRIME = 0x100000001B3
MASK_64 = (1 << 64) - 1


def fnv1a64(data: bytes) -> str:
    """Hash bytes with 64-bit FNV-1a, as test/support/digest.ts does."""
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


def test_every_python_model_reproduces_the_typescript_world() -> None:
    """Each model's snapshot after the committed ticks has the TypeScript model's digest."""
    digests = json.loads(DIGESTS.read_text(encoding="utf-8"))
    for entry in digests["models"].values():
        world = build_of(entry["module"])(digests["seed"])
        world.run(digests["ticks"])
        expect.equal(fnv1a64(world.serialise()), entry["digest"])
