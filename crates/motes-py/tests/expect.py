# Copyright 2026 Joseph Mearman
"""Comparisons that raise AssertionError with both values, so the tests need no bare assert."""

from __future__ import annotations


def equal(actual: object, expected: object) -> None:
    """Fail unless two values are equal.

    Args:
        actual: The value the code produced.
        expected: The value it should be.

    Raises:
        AssertionError: When they differ.

    """
    if actual != expected:
        message = f"expected {expected!r}, received {actual!r}"
        raise AssertionError(message)


def true(condition: object, description: str) -> None:
    """Fail unless a condition holds.

    Args:
        condition: The condition.
        description: What the condition states, for the failure message.

    Raises:
        AssertionError: When it does not hold.

    """
    if not condition:
        message = f"expected {description}"
        raise AssertionError(message)
