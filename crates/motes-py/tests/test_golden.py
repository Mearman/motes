# Copyright 2026 Joseph Mearman
"""The wheel reproduces the committed golden worlds of the Rust engine from Python behaviours."""

from __future__ import annotations

import json
from pathlib import Path

from . import expect
from .worlds import golden_worlds

GOLDEN = (
    Path(__file__).resolve().parents[3] / "crates" / "motes" / "tests" / "golden" / "worlds.json"
)


def test_every_golden_world_is_reproduced() -> None:
    """Snapshot bytes and per-tick reads equal the committed worlds.json."""
    golden = json.loads(GOLDEN.read_text(encoding="utf-8"))
    computed = golden_worlds()
    expect.equal(sorted(computed), sorted(golden))
    for name, entry in computed.items():
        expect.equal(entry, golden[name])
