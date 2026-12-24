# Copyright 2026 Joseph Mearman
"""The names a search's options take, and the shape of the records it gives."""

from __future__ import annotations

from typing import TYPE_CHECKING

import motes

from . import expect

if TYPE_CHECKING:
    from motes.types import EvaluationRecord


def search(searcher: str, direction: str) -> list[EvaluationRecord]:
    """Run a small search of `life` with a searcher and a direction named as given."""
    return motes.search.run(
        {
            "model": "life",
            "values": {"size": 8},
            "ranges": {"density": {"min": 0.1, "max": 0.6}},
            "ticks": 2,
            "objectives": [{"name": "density", "direction": direction}],
            "searcher": {"name": searcher},
            "budget": 4,
            "seed": 1,
        },
    )


def test_the_command_lines_names_give_the_same_search() -> None:
    """`lhs`, `min` and `max` are `latin-hypercube`, `minimise` and `maximise`."""
    expect.equal(search("lhs", "min"), search("latin-hypercube", "minimise"))
    expect.equal(search("lhs", "max"), search("latin-hypercube", "maximise"))


def test_a_record_holds_the_members_the_readme_names() -> None:
    """A record has no `index`, `parameters` or `link`, which the command line's rows add."""
    record = search("random", "max")[0]
    expect.equal(sorted(record), ["candidate", "metrics", "replicate", "seed"])
    expect.equal(sorted(record["candidate"]), ["id", "values"])
