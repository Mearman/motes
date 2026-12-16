# Copyright 2026 Joseph Mearman
"""A skipped test fails the run, so a check that cannot run is never counted as a pass."""

from __future__ import annotations

from typing import TYPE_CHECKING

from . import expect

if TYPE_CHECKING:
    import pytest

PLUGIN = "tests.no_skips"
EXIT_TESTS_FAILED = 1
EXIT_OK = 0

EXPLICIT_SKIP = """
import pytest

def test_skips() -> None:
    pytest.skip("not today")
"""

SKIP_MARKER = """
import pytest

@pytest.mark.skipif(True, reason="never")
def test_marked() -> None:
    pass
"""

EMPTY_PARAMETER_SET = """
import pytest

@pytest.mark.parametrize("value", [])
def test_without_cases(value: object) -> None:
    pass
"""

PASSING = """
def test_passes() -> None:
    pass
"""


def test_a_skip_of_any_kind_fails_the_run(pytester: pytest.Pytester) -> None:
    """An explicit skip, a skip marker and an empty parameter set each fail the run."""
    for name, source, reason in (
        ("explicit", EXPLICIT_SKIP, "not today"),
        ("marker", SKIP_MARKER, "never"),
        ("empty", EMPTY_PARAMETER_SET, "empty parameter set"),
    ):
        pytester.makepyfile(**{f"test_{name}": source})
        result = pytester.runpytest_inprocess("-p", PLUGIN, "-p", "no:cacheprovider")
        expect.equal(result.ret, EXIT_TESTS_FAILED)
        result.stdout.fnmatch_lines([f"*skipped test*{reason}*"])
        pytester.path.joinpath(f"test_{name}.py").unlink()


def test_a_run_without_skips_passes(pytester: pytest.Pytester) -> None:
    """The plugin changes nothing for a run in which every test ran."""
    pytester.makepyfile(test_passing=PASSING)
    result = pytester.runpytest_inprocess("-p", PLUGIN, "-p", "no:cacheprovider")
    expect.equal(result.ret, EXIT_OK)
