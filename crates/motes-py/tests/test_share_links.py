# Copyright 2026 Joseph Mearman
"""Share links of model runs and of search and analysis records.

Each is the text `motes link` prints and `motes search` writes.

They come from the Rust encoder the command line itself calls.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import TYPE_CHECKING, TypedDict, cast

import motes
import pytest

from . import expect

if TYPE_CHECKING:
    from motes.types import ParameterValue

ROOT = Path(__file__).resolve().parents[3]
REFERENCE = ROOT / "crates" / "motes-cli" / "tests" / "fixtures" / "link-reference.json"
COMMAND_LOGS = ROOT / "app" / "test" / "fixtures" / "cli"
MODEL_RUNS = 35
SEARCHES = 3
BASE = "https://example.org/motes/"


class ReferenceCase(TypedDict):
    """A link the web app's encoder wrote, with the run it opens."""

    name: str
    fromModel: bool
    model: str
    seed: int
    tick: int
    values: dict[str, ParameterValue]
    fragment: str


class CommandSearch(TypedDict, total=False):
    """A search behind a log `motes search` wrote, as the options a binding takes."""

    log: str
    baseUrl: str
    options: dict[str, object]


def reference() -> list[ReferenceCase]:
    """Read every case of the committed link reference."""
    return cast("list[ReferenceCase]", json.loads(REFERENCE.read_text(encoding="utf-8")))


def command_searches() -> list[CommandSearch]:
    """Read the searches whose logs the command line wrote for the app."""
    text = (COMMAND_LOGS / "searches.json").read_text(encoding="utf-8")
    return cast("list[CommandSearch]", json.loads(text))


def written_links(log: str) -> list[str]:
    """Read the `link` of every row of a log the command line wrote."""
    lines = (COMMAND_LOGS / log).read_text(encoding="utf-8").splitlines()
    return [cast("str", json.loads(line)["link"]) for line in lines]


def test_a_model_runs_link_is_the_one_motes_link_prints() -> None:
    """Every model run of the reference links as `motes link` prints it, with or without a base."""
    checked = 0
    for case in reference():
        if not case["fromModel"]:
            continue
        model, values, seed, tick = case["model"], case["values"], case["seed"], case["tick"]
        fragment = f"#/run/{case['fragment']}"
        expect.equal(motes.models.link(model, values, seed=seed, tick=tick), fragment)
        with_base = motes.models.link(model, values, seed=seed, tick=tick, base_url=BASE)
        expect.equal(with_base, f"{BASE}{fragment}")
        checked += 1
    expect.true(checked > MODEL_RUNS, f"more than {MODEL_RUNS} model runs, not {checked}")


def test_a_link_takes_values_over_the_defaults_and_as_keywords() -> None:
    """Values come over the defaults, as a mapping or as keywords, and the tick defaults to 0."""
    whole = motes.models.link("life", {"density": 0.3, "size": 16}, seed=7, tick=50)
    expect.equal(motes.models.link("life", {"size": 16}, seed=7, tick=50), whole)
    expect.equal(motes.models.link("life", seed=7, tick=50, size=16), whole)
    at_zero = motes.models.link("life", size=16, seed=7, tick=0)
    expect.equal(motes.models.link("life", {"size": 16}, seed=7), at_zero)


def test_every_record_of_a_search_links_as_motes_search_wrote_it() -> None:
    """The links of a search's records are the `link` column of the log the command line wrote."""
    searches = command_searches()
    expect.equal(len(searches), SEARCHES)
    for search in searches:
        options = search["options"]
        base_url = search.get("baseUrl")
        log = motes.search.run(options)
        written = written_links(search["log"])
        expect.true(len(written) > 0, f"rows in {search['log']}")
        expect.equal(motes.search.links(options, log, base_url=base_url), written)
        one_by_one = [motes.search.link(options, record, base_url=base_url) for record in log]
        expect.equal(one_by_one, written)


def test_every_run_of_an_analysis_shard_links_to_its_values_and_seed() -> None:
    """The link of an analysis run is that of the model with its fixed and varied values."""
    options: dict[str, object] = {
        "model": "life",
        "values": {"size": 8},
        "ranges": {"density": {"min": 0.1, "max": 0.6}},
        "ticks": 5,
        "metric": "density",
        "method": {"name": "morris", "levels": 4, "trajectories": 2},
        "seed": 4,
        "shard": {"index": 2, "count": 3},
    }
    records = motes.search.analyse_shard(options)
    expect.true(len(records) > 0, "runs in the shard")
    for record, link in zip(records, motes.search.links(options, records), strict=True):
        values = {"size": 8, **record["candidate"]["values"]}
        expect.equal(link, motes.models.link("life", values, seed=record["seed"], tick=5))


def test_a_search_over_a_space_or_a_refused_value_has_no_link() -> None:
    """A search over a space opens no model, and a model refuses what it does not accept."""
    with pytest.raises(motes.MotesError, match="no model"):
        motes.search.links({"space": {"x": {"kind": "real", "min": 0, "max": 1}}}, [])
    with pytest.raises(motes.MotesError, match="no model has the id"):
        motes.models.link("no-such-model", seed=1)
    with pytest.raises(motes.MotesError, match="no parameter nothing"):
        motes.models.link("life", seed=1, nothing=1)
