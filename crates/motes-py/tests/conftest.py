# Copyright 2026 Joseph Mearman
"""Pytest configuration shared by the tests: the plugins that check the checks."""

from __future__ import annotations

# pytester lets `test_no_skips` run an inner pytest; `no_skips` fails a run in which a test skipped.
pytest_plugins = ["pytester", "tests.no_skips"]
