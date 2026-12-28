# Copyright 2026 Joseph Mearman
"""Parameter search and sensitivity analysis over the registered models or a space of your own."""

from ._scenarios import Searches

__all__ = [
    "analyse",
    "analyse_shard",
    "analysis_finish",
    "analysis_runs",
    "create",
    "evaluate_run",
    "link",
    "links",
    "merge",
    "merge_analysis",
    "observed",
    "outcome",
    "run",
    "summarise",
]

_search = Searches()

create = _search.create
outcome = _search.outcome
run = _search.run
evaluate_run = _search.evaluate_run
link = _search.link
links = _search.links
merge = _search.merge
summarise = _search.summarise
observed = _search.observed
analysis_runs = _search.analysis_runs
analysis_finish = _search.analysis_finish
analyse_shard = _search.analyse_shard
merge_analysis = _search.merge_analysis
analyse = _search.analyse
