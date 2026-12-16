# Copyright 2026 Joseph Mearman
"""Pytest configuration shared by the tests: the plugins that check the checks."""

from __future__ import annotations

# pytester lets `test_no_skips` run an inner pytest, which proves that a skip fails a run.
pytest_plugins = ["pytester"]
