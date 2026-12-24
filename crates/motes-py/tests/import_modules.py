# Copyright 2026 Joseph Mearman
"""Import every module the installed `motes` holds, naming each that fails.

CI runs this where only the wheel and what it declares are installed.

A module that needs an undeclared package fails there, and passes beside the development tools.
"""

from __future__ import annotations

import importlib
import pkgutil
import sys

import motes


def failure(name: str) -> str | None:
    """Import a module; return why it cannot be, or None when it can."""
    try:
        importlib.import_module(name)
    except ImportError as error:
        return f"{name}: {type(error).__name__}: {error}"
    return None


def failures() -> list[str]:
    """Import every module of the installed package; return a line for each that cannot be."""
    modules = [module.name for module in pkgutil.walk_packages(motes.__path__, "motes.")]
    if "motes.types" not in modules:
        return [f"motes.types is not among the installed modules: {modules}"]
    return [line for line in map(failure, modules) if line is not None]


if __name__ == "__main__":
    lines = failures()
    if lines:
        sys.exit("\n".join(lines))
