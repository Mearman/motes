# Copyright 2026 Joseph Mearman
"""A pytest plugin that fails the run when any test was skipped, whatever skipped it."""

from __future__ import annotations

import pytest

# A skip report's `longrepr` is the file, the line and the reason.
SKIP_LONGREPR_PARTS = 3


def pytest_sessionfinish(session: pytest.Session) -> None:
    """Turn a run in which a test was skipped into a failed run, naming each skip.

    Args:
        session: The finished session, whose exit status is set.

    """
    reporter = session.config.pluginmanager.get_plugin("terminalreporter")
    if not isinstance(reporter, pytest.TerminalReporter):
        return
    skipped = reporter.stats.get("skipped", [])
    if not skipped:
        return
    reporter.write_sep("=", "skipped tests fail the run")
    for report in skipped:
        reporter.write_line(f"skipped test {getattr(report, 'nodeid', '?')}: {_reason(report)}")
    session.exitstatus = pytest.ExitCode.TESTS_FAILED


def _reason(report: object) -> str:
    """Return why a test was skipped, from the third element of a skip report's `longrepr`."""
    longrepr = getattr(report, "longrepr", None)
    if isinstance(longrepr, tuple) and len(longrepr) == SKIP_LONGREPR_PARTS:
        return str(longrepr[2])
    return str(longrepr)
