# Copyright 2026 Joseph Mearman
"""The work budget of a tick: what each helper spends, and that a tick past it fails."""

from __future__ import annotations

import json
from typing import TYPE_CHECKING

import motes
import pytest
from motes import model as api

from . import expect
from .test_model_api import CELLS, SEED, TABLE, Probe

if TYPE_CHECKING:
    from collections.abc import Callable, Iterator

WORK_TABLE = json.loads(TABLE.read_text(encoding="utf-8"))
BUDGET = int(WORK_TABLE["constants"]["module.TICK_WORK_BUDGET"])
MESSAGE = f"a tick ran past its work budget of {BUDGET} steps"
# The most elements one `upto` call makes while a tick is being brought to its budget.
CHUNK = 1 << 20
# The side and the rules of the world whose visits reach the budget: 256 by 256 cells, 256 rules.
SIDE = 256
RULES = 256
ROWS = WORK_TABLE["work"]


def spend(steps: int) -> None:
    """Spend steps of the running tick's budget with calls of `upto`, whose cost is its count."""
    left = steps
    while left > 0:
        api.upto(min(CHUNK, left))
        left -= CHUNK


def attempts_of(size: int) -> None:
    """Run a loop of `attempts` for exactly `size` passes."""
    passes = [0]

    def done() -> bool:
        return passes[0] >= size

    for _ in api.attempts(size, done):
        passes[0] += 1


def take_all(items: list[float], size: int) -> object:
    """Take as many elements as the list holds."""
    return api.take_first(items, size)


# What each member of a work row does when it is called with the row's size.
CALLS: dict[str, Callable[[list[float], int], object]] = {
    "attempts": lambda _items, size: attempts_of(size),
    "upto": lambda _items, size: api.upto(size),
    "ascending": lambda items, _size: api.ascending(items),
    "with_appended": lambda items, _size: api.with_appended(items, 1.0),
    "with_item_at": lambda items, _size: api.with_item_at(items, 0, 1.0),
    "take_first": take_all,
    "includes_value": lambda items, _size: api.includes_value(items, 2.0),
    "without": lambda items, size: api.without(items, items[: size // 2]),
}


def call(row: dict[str, object]) -> None:
    """Call a member with the size its row names, once."""
    size = int(str(row["size"]))
    CALLS[str(row["python"])]([1.0] * size, size)


def in_a_metric(body: Callable[[], None]) -> None:
    """Run a body as a metric, which is one tick's budget."""
    probe = Probe()

    def metric() -> float:
        body()
        return 0.0

    probe.metric_of("work", metric)
    probe.m.build(SEED).metrics()


def test_every_row_of_the_table_names_a_member_the_api_has_and_a_call() -> None:
    """A row for a member the API lacks fails, so the table and the API stay together."""
    expect.true(len(ROWS) > 0, "the table to have work rows")
    for row in ROWS:
        expect.true(callable(getattr(api, row["python"])), row["python"])
        expect.true(row["python"] in CALLS, f"a call for {row['python']}")


@pytest.mark.parametrize("row", ROWS, ids=lambda row: row["python"])
def test_a_tick_that_ends_exactly_on_the_budget_runs(row: dict[str, object]) -> None:
    """The member spends its steps and the tick has used the budget and no more."""

    def body() -> None:
        spend(BUDGET - int(str(row["steps"])))
        call(row)

    in_a_metric(body)


@pytest.mark.parametrize("row", ROWS, ids=lambda row: row["python"])
def test_a_tick_one_step_past_the_budget_fails_with_the_budgets_message(
    row: dict[str, object],
) -> None:
    """One step more than the budget raises a `ValueError` with the budget's message."""

    def body() -> None:
        spend(BUDGET - int(str(row["steps"])) + 1)
        call(row)

    with pytest.raises(ValueError, match=MESSAGE) as caught:
        in_a_metric(body)
    expect.equal(str(caught.value), MESSAGE)


def test_each_metric_reading_and_the_setup_has_a_budget_of_its_own() -> None:
    """The setup and each reading of the metrics use a budget that starts at nothing."""
    probe = Probe()
    probe.setup(lambda: spend(BUDGET))

    def metric() -> float:
        spend(BUDGET)
        return 0.0

    probe.metric_of("work", metric)
    world = probe.m.build(SEED)
    world.metrics()
    world.metrics()


def test_the_visits_of_a_rule_add_up_within_a_tick_and_start_again_with_the_next() -> None:
    """A rule that spends the budget's share on each of the cells runs; one step more fails."""
    share = BUDGET // CELLS
    within = Probe()
    within.rule("spend", within.cell, "synchronous", lambda _me: spend(share))
    within.m.build(SEED).step(2)
    past = Probe()
    past.rule("spend", past.cell, "synchronous", lambda _me: spend(share + 1))
    with pytest.raises(ValueError, match=MESSAGE):
        past.m.build(SEED).step()


def test_the_helpers_spend_nothing_outside_a_rule_a_setup_and_a_metric() -> None:
    """Pure helpers called anywhere else are not counted."""
    expect.equal(len(api.upto(CHUNK)), CHUNK)
    expect.equal(api.ascending([2.0, 1.0]), [1.0, 2.0])


def world_of(count: int) -> Iterator[motes.World]:
    """Yield a world of 256 by 256 cells visited by the given number of rules that do nothing."""

    def visit(_mote: motes.Mote, _context: motes.Context) -> None:
        return None

    cell = motes.Kind("cell", anchored=True)
    lattice = motes.CubicLattice([motes.Axis(SIDE, wrap=True), motes.Axis(SIDE, wrap=True)])
    systems = [
        motes.System(f"visit{index}", "cell", "synchronous", visit) for index in range(count)
    ]
    yield motes.World(motes.WorldSpec(lattice, 1, [cell], systems))


def test_the_engine_counts_the_motes_its_rules_visit_and_a_tick_of_the_budget_runs() -> None:
    """The engine's own count is the budget too: 256 rules over 65 536 cells reach it exactly."""
    (at_ceiling,) = world_of(RULES)
    at_ceiling.step()
    expect.equal(at_ceiling.tick, 1)
    (past,) = world_of(RULES + 1)
    with pytest.raises(ValueError, match=MESSAGE) as caught:
        past.step()
    expect.equal(str(caught.value), MESSAGE)
