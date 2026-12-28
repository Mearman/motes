# Copyright 2026 Joseph Mearman
"""The package says its version, and what it documents as a module can be imported as one."""

from __future__ import annotations

import importlib
import importlib.metadata
from types import ModuleType

import motes
import pytest

from . import expect


def test_version() -> None:
    """`motes.__version__` is the version the package was installed at."""
    expect.equal(motes.__version__, importlib.metadata.version("motes"))


@pytest.mark.parametrize(
    ("name", "holder"),
    [("search", motes.Searches), ("model", None), ("types", None)],
)
def test_documented_names_are_modules(name: str, holder: type | None) -> None:
    """`import motes.search` works, and gives what `motes.search` is, with every member."""
    module = importlib.import_module(f"motes.{name}")
    expect.true(isinstance(module, ModuleType), f"motes.{name} to be a module")
    expect.true(getattr(motes, name) is module, f"motes.{name} to be the module imported")
    if holder is not None:
        members = {member for member in vars(holder) if not member.startswith("_")}
        expect.equal(members - set(vars(module)), set())
        expect.equal(set(module.__all__), members)
