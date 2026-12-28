# Copyright 2026 Joseph Mearman
"""What a declaration refuses, and what it says instead."""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, cast

import pytest
from motes import model as api

from . import expect

if TYPE_CHECKING:
    from collections.abc import Callable

SIDE = 4


@pytest.mark.parametrize("name", ["SIDE", "sideLength", "side_length", "S1"])
def test_constant_names(name: str) -> None:
    """A constant may be named in capitals, in camel case or in snake case."""
    m = api.model("probe")
    side = m.constant(name, SIDE)
    m.torus([side, side])
    m.patches("cell", on=api.u8(0))
    expect.equal(m.build(1).space()["axisSizes"], [SIDE, SIDE])


@pytest.mark.parametrize(
    ("declare", "name"),
    [
        (lambda name: api.model("probe").constant(name, 1), "side-length"),
        (lambda name: api.model("probe").patches(name), "Cell"),
        (
            lambda name: api.model("probe").integer(name, initial=1, minimum=0, maximum=2),
            "Size",
        ),
        (api.model, "Game of Life"),
        (lambda name: api.model("probe").tier(name), "Ring"),
    ],
)
def test_refused_names_say_what_is_allowed(declare: Callable[[str], object], name: str) -> None:
    """A refused name comes with what a name is."""
    with pytest.raises(ValueError, match=r"is not an allowed name; .*letter"):
        declare(name)


def _layer(given: float) -> None:
    m = api.model("probe")
    m.patches("cell", on=api.u8(0))
    m.layer(api.FieldRef("cell", "on"), "On", "binary", (0, given))


DECLARATIONS: dict[str, Callable[[float], object]] = {
    "constant": lambda given: api.model("probe").constant("side", given),
    "size": lambda given: api.model("probe").torus([SIDE, given]),
    "frequency": lambda given: api.model("probe").sphere(given),
    "nodes": lambda given: api.model("probe").small_world(given, 1, 0, 1),
    "range": _layer,
}


@pytest.mark.parametrize("declaration", DECLARATIONS)
@pytest.mark.parametrize("given", [None, "4", float("nan"), True, [SIDE]])
def test_values_that_are_no_number(declaration: str, given: object) -> None:
    """A value that is no number is refused where it is declared, not when a world is built."""
    # What untyped code can hand a declaration, which the annotations refuse.
    untyped = cast("float", given)
    with pytest.raises(TypeError, match=r"a number, a parameter, a constant or a function"):
        DECLARATIONS[declaration](untyped)


def test_constant_is_named() -> None:
    """The refusal names the constant."""
    with pytest.raises(TypeError, match=re.escape("the constant side")):
        api.model("probe").constant("side", cast("float", "4"))


SIZED: dict[str, Callable[[api.Model, api.Constant], object]] = {
    "lattice": lambda m, side: m.torus([side, SIDE]),
    "hexagons": lambda m, side: m.hex(side, SIDE),
    "sphere": lambda m, side: m.sphere(side),
}


@pytest.mark.parametrize("space", SIZED)
def test_constant_that_is_no_size(space: str) -> None:
    """A size a constant gives is refused by the constant's name."""
    m = api.model("probe")
    SIZED[space](m, m.constant("side", lambda: 9.6))
    m.patches("cell")
    said = re.escape("is a whole number of at least 1, and the constant side is 9.6")
    with pytest.raises(ValueError, match=said):
        m.build(1)
