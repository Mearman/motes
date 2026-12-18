# Copyright 2026 Joseph Mearman
"""Shared loader and schema-lock verifier for crates/motes/tests/golden/v3_manifest.json."""

from __future__ import annotations

import functools
import json
import math
import struct
from pathlib import Path
from typing import Any, cast

from . import expect

ROOT = Path(__file__).resolve().parents[3]
MANIFEST = ROOT / "crates" / "motes" / "tests" / "golden" / "v3_manifest.json"
MANIFEST_FORMAT_VERSION = 3
MANIFEST_SCHEMA_DESCRIPTOR = (
    "motes-v3-manifest|"
    "top:baselines,crossLanguageModels,formatVersion,maths,noise,rng,"
    "schemaHash,search,searchNumeric,spaces,transfers,worlds|"
    "space:axisSizes,cellContaining,cellCount,cellsWithin(0, 2),"
    "centres,kind,reverseEdge,rowStart,sources,targets|"
    "world:probesAfterEachTick,snapshots"
)

FNV_OFFSET = 0xCBF29CE484222325
FNV_PRIME = 0x100000001B3
MASK_64 = (1 << 64) - 1


def fnv1a64(data: bytes) -> str:
    """Hash bytes with 64-bit FNV-1a, returning 16 lowercase hex characters."""
    value = FNV_OFFSET
    for byte in data:
        value = ((value ^ byte) * FNV_PRIME) & MASK_64
    return f"{value:016x}"


def bits(value: float) -> str:
    """Return a float's IEEE 754 big-endian bit pattern in 16 hex digits, or 'NaN'."""
    if math.isnan(value):
        return "NaN"
    return struct.pack(">d", value).hex()


def unbits(encoded: str) -> float:
    """Decode a 16-hex-digit big-endian float or 'NaN' back into a Python float."""
    if encoded == "NaN":
        return math.nan
    raw = struct.unpack(">d", bytes.fromhex(encoded))[0]
    return float(raw)


@functools.lru_cache(maxsize=1)
def load_manifest() -> dict[str, Any]:
    """Load v3_manifest.json and verify formatVersion == 3 and the FNV-1a schemaHash."""
    data = cast("dict[str, Any]", json.loads(MANIFEST.read_text(encoding="utf-8")))
    expect.equal(data["formatVersion"], MANIFEST_FORMAT_VERSION)
    expected_hash = fnv1a64(MANIFEST_SCHEMA_DESCRIPTOR.encode("utf-8"))
    expect.equal(data["schemaHash"], expected_hash)
    return data


def load_baselines() -> dict[str, dict[int, dict[str, Any]]]:
    """Return each model's stored baselines by id and then by seed, as the manifest holds them.

    The seeds are the set the Rust engine's `BASELINE_SEEDS` defines, read from the manifest and
    never copied: every model must hold the same non-empty set, each entry keyed by its own seed.
    """
    stored = cast("dict[str, dict[str, dict[str, Any]]]", load_manifest()["baselines"])
    by_model = {
        model_id: {int(seed): entry for seed, entry in by_seed.items()}
        for model_id, by_seed in stored.items()
    }
    expect.true(bool(by_model), "baselines for at least one model")
    seeds = sorted(next(iter(by_model.values())))
    expect.true(bool(seeds), "baselines for at least one seed")
    for model_id, by_seed in by_model.items():
        expect.equal(
            {model_id: {seed: entry["seed"] for seed, entry in by_seed.items()}},
            {model_id: {seed: seed for seed in seeds}},
        )
    return by_model


def baseline_seeds() -> list[int]:
    """Return the seeds every model's baseline is stored at, in ascending order."""
    return sorted(next(iter(load_baselines().values())))
