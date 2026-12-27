# Copyright 2026 Joseph Mearman
"""The registered scenario models and the search and sensitivity analysis over them.

The registry, worlds, searchers and estimators are the Rust library's own.

So a search here gives the WebAssembly package's records and makes the command line's runs.

Options and results are plain dicts and lists with the WebAssembly package's camelCase keys.

Every float keeps its bits.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from . import _motes

if TYPE_CHECKING:
    import builtins
    from collections.abc import Callable, Mapping, Sequence

    from .types import (
        AnalysisOutcome,
        Evaluate,
        EvaluationRecord,
        LogSummary,
        Metrics,
        ModelDefinition,
        ParameterValue,
        RunRequest,
        SearchOutcome,
    )


def _merged(
    values: Mapping[str, ParameterValue] | None,
    named: Mapping[str, ParameterValue],
) -> dict[str, ParameterValue]:
    """Join values given as a mapping and as keywords; a keyword wins."""
    return {**(values or {}), **named}


def _perform(runs: Sequence[RunRequest], evaluate: Evaluate) -> builtins.list[EvaluationRecord]:
    """Perform runs with a caller's function."""
    return [
        {
            "candidate": run["candidate"],
            "replicate": run["replicate"],
            "seed": run["seed"],
            "metrics": dict(evaluate(dict(run["candidate"]["values"]), run["seed"])),
        }
        for run in runs
    ]


class Models:
    """The models the engine registers, reached as `motes.models`."""

    def list(self) -> builtins.list[ModelDefinition]:
        """Return every registered model, in the registry's order, as plain data."""
        return _motes.list_models()

    def get(self, model_id: str) -> ModelDefinition:
        """Return the registered model with an id, building only that model."""
        return _motes.describe_model(model_id)

    def create(
        self,
        model_id: str,
        values: Mapping[str, ParameterValue] | None = None,
        /,
        *,
        seed: int,
        **named: ParameterValue,
    ) -> _motes.ModelWorld:
        """Build a model's world at tick 0, with values over its defaults.

        Values come as a mapping, as keywords, or both, a keyword winning.

        A mapping also serves a parameter whose name is not an identifier.
        """
        return _motes.ModelWorld(model_id, _merged(values, named), seed)

    def evaluate(
        self,
        model_id: str,
        values: Mapping[str, ParameterValue] | None = None,
        /,
        *,
        seed: int,
        ticks: int | None = None,
        **named: ParameterValue,
    ) -> Metrics:
        """Run a model for `ticks` ticks, its baseline ticks by default, and return its metrics."""
        return _motes.evaluate_model(model_id, _merged(values, named), seed, ticks)

    def link(
        self,
        model_id: str,
        values: Mapping[str, ParameterValue] | None = None,
        /,
        *,
        seed: int,
        tick: int = 0,
        base_url: str | None = None,
        **named: ParameterValue,
    ) -> str:
        """Return the share link that opens a run of a model in the web app, at `tick`.

        It is the text `motes link` prints for the same model, values, seed and tick.

        That is the fragment from `#/run/`, or a whole URL after `base_url`.

        Values come as for `create`, over the model's defaults.
        """
        return _motes.share_link(model_id, _merged(values, named), seed, tick, base_url)


class Searches:
    """Search and sensitivity analysis, reached as `motes.search`."""

    def create(self, options: Mapping[str, object]) -> _motes.Search:
        """Start a search driven a step at a time.

        `ask` hands out runs, and `tell` takes their records back in any order.
        """
        return _motes.Search(options)

    def outcome(
        self,
        options: Mapping[str, object],
        evaluate: Evaluate | None = None,
        *,
        on_batch: Callable[[builtins.list[EvaluationRecord]], object] | None = None,
    ) -> SearchOutcome:
        """Run a search to the end and return its `log` and, unsharded, its `evaluations`.

        A search over a registered model runs in the engine unless `evaluate` is given.

        A search over a `space` needs `evaluate`.

        `on_batch` receives each batch of records as it is told.
        """
        if evaluate is None and on_batch is None:
            return _motes.run_model_search(options)
        search = _motes.Search(options)
        while not search.done:
            if evaluate is None:
                records = search.run_batch()
            else:
                records = _perform(search.ask(), evaluate)
                search.tell(records)
            if on_batch is not None:
                on_batch(records)
        return search.outcome()

    def run(
        self,
        options: Mapping[str, object],
        evaluate: Evaluate | None = None,
        *,
        on_batch: Callable[[builtins.list[EvaluationRecord]], object] | None = None,
    ) -> builtins.list[EvaluationRecord]:
        """Run a search to the end and return its log, ordered by candidate then replicate."""
        return self.outcome(options, evaluate, on_batch=on_batch)["log"]

    def evaluate_run(self, options: Mapping[str, object], run: RunRequest) -> EvaluationRecord:
        """Perform one run of a search over a registered model, as a worker of a pool does."""
        return _motes.evaluate_run(options, run)

    def link(
        self,
        options: Mapping[str, object],
        record: EvaluationRecord,
        *,
        base_url: str | None = None,
    ) -> str:
        """Return the share link of one run of a search or analysis over a registered model.

        It is the `link` `motes search` writes in the run's row.

        It opens the run at the tick the runs last.
        """
        return _motes.record_link(options, record, base_url)

    def links(
        self,
        options: Mapping[str, object],
        records: Sequence[EvaluationRecord],
        *,
        base_url: str | None = None,
    ) -> builtins.list[str]:
        """Return the share link of every record of a search or analysis, in order.

        Each is the `link` `motes search` writes in the record's row.
        """
        return _motes.record_links(options, records, base_url)

    def merge(self, logs: Sequence[Sequence[EvaluationRecord]]) -> builtins.list[EvaluationRecord]:
        """Merge the logs of every shard of one search into the unsharded log."""
        return _motes.merge_logs(logs)

    def summarise(
        self,
        options: Mapping[str, object],
        records: Sequence[EvaluationRecord],
    ) -> LogSummary:
        """Summarise the complete candidates of a search's log, which may still be growing."""
        return _motes.summarise_search_log(options, records)

    def observed(
        self,
        samples: Sequence[Mapping[str, float]],
        last: Mapping[str, float],
    ) -> Metrics:
        """Return the metrics of an observed run whose model the caller ran.

        They are those read at its end, `last`, and each one's statistics over the `samples`.

        A search over a registered model with `observe` in its options reports the same names.
        """
        return _motes.observed_metrics(samples, last)

    def analysis_runs(self, options: Mapping[str, object]) -> builtins.list[RunRequest]:
        """Return every run of a sensitivity analysis's design."""
        return _motes.analysis_runs(options)

    def analysis_finish(
        self,
        options: Mapping[str, object],
        records: Sequence[EvaluationRecord],
    ) -> AnalysisOutcome:
        """Return an analysis's indices from the records of every run of its design."""
        return _motes.analysis_finish(options, records)

    def analyse_shard(
        self,
        options: Mapping[str, object],
        evaluate: Evaluate | None = None,
    ) -> builtins.list[EvaluationRecord]:
        """Run the options' `shard` of an analysis's design and return its records.

        A `shard` is `{"index": i, "count": n}`; the whole design runs without one.

        A registered model runs in the engine unless `evaluate` is given.
        """
        if evaluate is None:
            return _motes.run_model_analysis_log(options)
        return _perform(_motes.analysis_runs(options), evaluate)

    def merge_analysis(
        self,
        options: Mapping[str, object],
        logs: Sequence[Sequence[EvaluationRecord]],
    ) -> AnalysisOutcome:
        """Merge the logs of every shard of one analysis into the unsharded indices."""
        return _motes.merge_analysis(options, logs)

    def analyse(
        self,
        options: Mapping[str, object],
        evaluate: Evaluate | None = None,
    ) -> AnalysisOutcome:
        """Run a Morris or Sobol sensitivity analysis of one metric to the end."""
        if evaluate is None:
            return _motes.run_model_analysis(options)
        return _motes.analysis_finish(options, _perform(_motes.analysis_runs(options), evaluate))


models = Models()
search = Searches()
