# Copyright 2026 Joseph Mearman
"""The Python package is a layer over the engine's bindings that gives the Rust engine's bits.

The model API (`motes.model`) runs a model's rules and metrics in Python.

So it holds classes, loops and arithmetic by design, and the engine-only rule cannot apply.

It stays bit-equal with the Rust engine by importing only the bindings and its own modules.

Every random draw, transcendental function and noise value comes from the bindings.

The only `math` it uses is exactly rounded, and it raises nothing to a power itself.

`test/engine-only.unit.test.ts` holds the TypeScript layer to the same rule.
"""

from __future__ import annotations

import ast
from pathlib import Path

import pytest

from . import expect

PACKAGE = Path(__file__).resolve().parents[1] / "python" / "motes"

# The modules the layer may import: typing, structure, text and the Python version.
# None of them computes.
STANDARD_MODULES = frozenset(
    {
        "__future__",
        "abc",
        "builtins",
        "collections.abc",
        "contextlib",
        "dataclasses",
        "math",
        "re",
        "sys",
        "typing",
        "typing_extensions",
    },
)

# The members of `math` whose results IEEE 754 fixes exactly.
# The transcendental functions vary with the platform's library, so the bindings supply them.
EXACT_MATHS = frozenset(
    {
        "ceil",
        "copysign",
        "fabs",
        "floor",
        "fmod",
        "inf",
        "isfinite",
        "isinf",
        "isnan",
        "nan",
        "sqrt",
        "trunc",
    },
)


def _import_offences(node: ast.Import | ast.ImportFrom) -> list[str]:
    """Name each module an import takes that is neither the layer's own nor a standard one."""
    if isinstance(node, ast.Import):
        return [
            f"imports {alias.name}"
            for alias in node.names
            if alias.name not in STANDARD_MODULES or alias.asname is not None
        ]
    # A relative import (level above 0) names the package's own modules or the bindings.
    if node.level == 0 and (node.module not in STANDARD_MODULES or node.module == "math"):
        return [f"imports from {node.module}"]
    return []


def _power(node: ast.AST) -> ast.BinOp | ast.AugAssign | ast.Call | None:
    """Return the node when it is `**`, `**=` or a call of `pow`, all the C library's `pow`."""
    if isinstance(node, (ast.BinOp, ast.AugAssign)):
        return node if isinstance(node.op, ast.Pow) else None
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
        return node if node.func.id == "pow" else None
    return None


def _math_member(node: ast.AST) -> ast.Attribute | None:
    """Return the node when it reads a member of `math`, as `math.floor` does."""
    if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name):
        return node if node.value.id == "math" else None
    return None


def violations(source: str, name: str = "module.py") -> list[str]:
    """Name every way a module of the layer could give other bits than the Rust engine."""
    nodes = list(ast.walk(ast.parse(source, filename=name)))
    offences: list[tuple[int, str]] = []
    for node in nodes:
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            offences.extend((node.lineno, offence) for offence in _import_offences(node))
    powers = [power for power in map(_power, nodes) if power is not None]
    offences.extend((power.lineno, "raises to a power with the host's pow") for power in powers)
    members = [member for member in map(_math_member, nodes) if member is not None]
    offences.extend(
        (member.lineno, f"uses math.{member.attr}, not exactly rounded")
        for member in members
        if member.attr not in EXACT_MATHS
    )
    read = {id(member.value) for member in members}
    offences.extend(
        (node.lineno, "uses math other than by one of its members")
        for node in nodes
        if isinstance(node, ast.Name) and node.id == "math" and id(node) not in read
    )
    return [f"{name}:{line}: {offence}" for line, offence in offences]


def test_every_module_of_the_package_keeps_to_the_layer() -> None:
    """No module imports a numeric library, the host's random stream or inexact maths."""
    modules = sorted(PACKAGE.glob("*.py"))
    expect.true(any(path.name == "model.py" for path in modules), "the model API in the package")
    expect.equal(
        [found for path in modules for found in violations(path.read_text("utf-8"), path.name)],
        [],
    )


ACCEPTED = """
from __future__ import annotations
import math
from . import _motes
from .types import Values
from collections.abc import Sequence
def f(x: float) -> float:
    return math.floor(math.sqrt(math.fabs(x))) + _motes.cos(x)
"""


def test_the_analysis_accepts_the_bindings_and_exactly_rounded_maths() -> None:
    """Relative imports, the allowed standard modules and exact `math` members pass."""
    expect.equal(violations(ACCEPTED), [])


@pytest.mark.parametrize(
    "source",
    [
        "import random",
        "import numpy",
        "import time",
        "import math as m",
        "from math import sin",
        "import math\nx = math.sin(1.0)",
        "import math\nx = math.pow(2.0, 0.5)",
        "import math\nmaths = math",
        "x = 2.0 ** 0.5",
        "x = 2.0\nx **= 0.5",
        "x = pow(2.0, 0.5)",
    ],
    ids=[
        "the host's random stream",
        "a numeric library",
        "a clock",
        "math renamed",
        "a member imported from math",
        "a transcendental of the host",
        "a power of the host",
        "math passed whole",
        "exponentiation",
        "an exponentiating assignment",
        "the builtin pow",
    ],
)
def test_the_analysis_flags_what_could_give_other_bits(source: str) -> None:
    """Each source that could give other bits than the engine is flagged."""
    expect.true(bool(violations(source)), f"{source!r} to be flagged")
