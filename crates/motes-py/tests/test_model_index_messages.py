# Copyright 2026 Joseph Mearman
"""An index that names nothing is refused in words that say how many there are."""

from __future__ import annotations

from functools import partial
from typing import TYPE_CHECKING

from motes import model as api

from . import expect

if TYPE_CHECKING:
    from collections.abc import Callable

SIDE = 4
CELLS = SIDE * SIDE
SEED = 1
SALT = 7
PAIR = [1.0, 1.0]


def refusal(call: Callable[[], object]) -> str:
    """Return what a call that is refused says, or an empty string for one that is not."""
    try:
        call()
    except ValueError as error:
        return str(error)
    return ""


def test_a_refused_index_says_how_many_there_are() -> None:
    """Every member that takes an index says what there is instead of the thing asked for."""
    said: list[str] = []
    m = api.model("indexes")
    m.torus([SIDE, SIDE], "moore")
    cell = m.patches("cell", heat=api.f64(0))

    @m.setup(SALT)
    def setup() -> None:
        said.extend(
            refusal(call)
            for call in (
                partial(api.item_at, [], 0),
                partial(api.item_at, [1.0], 3.0),
                partial(api.item_at, PAIR, -1.0),
                partial(api.item_at, PAIR, 0.5),
                partial(api.item_at, [1.0], 0.5),
                partial(api.item_at, [], 0.5),
                partial(api.item_at, PAIR, float("nan")),
                partial(api.item_at, api.empty_motes(cell), 0),
                partial(api.item_at, cell.all(), CELLS),
                partial(api.with_item_at, [], 0, 1.0),
                partial(api.with_item_at, PAIR, 2, 1.0),
                partial(api.coordinate, PAIR, 2),
                partial(api.centre_of, CELLS),
            )
        )

    m.build(SEED)
    expect.equal(
        said,
        [
            "item_at: the list is empty, so there is no item 0",
            "item_at: the list has 1 item, so there is no item 3 (use 0)",
            "item_at: the list has 2 items, so there is no item -1 (use 0 to 1)",
            "item_at: the list has 2 items, and 0.5 is not a whole number (use 0 to 1)",
            "item_at: the list has 1 item, and 0.5 is not a whole number (use 0)",
            "item_at: the list is empty, and 0.5 is not a whole number",
            "item_at: the list has 2 items, and nan is not a whole number (use 0 to 1)",
            "item_at: the list is empty, so there is no item 0",
            "item_at: the list has 16 items, so there is no item 16 (use 0 to 15)",
            "with_item_at: the list is empty, so there is no item 0",
            "with_item_at: the list has 2 items, so there is no item 2 (use 0 to 1)",
            "coordinate: the position has 2 coordinates, so there is no coordinate 2 (use 0 to 1)",
            "the space has 16 cells, so there is no cell 16 (use 0 to 15)",
        ],
    )
