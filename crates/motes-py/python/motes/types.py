# Copyright 2026 Joseph Mearman
"""The shapes of the plain data the models, search and analysis functions take and return.

They are the WebAssembly package's objects key for key, so a search runs unchanged in either.

Keys keep the engine's camelCase spelling for that reason.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Callable, Literal, TypedDict, Union

ParameterValue = Union[float, str]
"""A parameter's value: a number, or for a choice a number or a text."""

Values = dict[str, ParameterValue]
"""Parameter values by name."""

Metrics = dict[str, float]
"""Named numbers that summarise a world's state."""

Evaluate = Callable[[Values, int], Mapping[str, float]]
"""Performs one run in the caller: the values searched and the run's seed give the metrics."""


class ParameterSpec(TypedDict, total=False):
    """One parameter: a `kind` with `min` and `max`, or with `choices`.

    A real may have a `scale`, and a real or an integer may have a `unit`.
    """

    kind: Literal["real", "integer", "choice"]
    min: float
    max: float
    scale: Literal["linear", "log"]
    unit: str
    choices: list[ParameterValue]


class LayerSpec(TypedDict):
    """One drawable layer of a model: a field of a kind, through a palette, over a range."""

    kind: str
    field: str
    label: str
    palette: Literal["binary", "categorical", "diverging", "sequential", "terrain", "water"]
    range: tuple[float, float] | Literal["auto"]


class AgentFieldColour(TypedDict):
    """Marks coloured by a field of the kind through a palette over a range."""

    by: Literal["field"]
    field: str
    palette: Literal["binary", "categorical", "diverging", "sequential", "terrain", "water"]
    range: tuple[float, float] | Literal["auto"]


AgentClassColour = TypedDict("AgentClassColour", {"by": Literal["class"], "class": int})
"""Every mark in one class of the categorical palette, counted from 0."""


class AgentSize(TypedDict):
    """Marks sized by a field over a range, its low end smallest."""

    field: str
    range: tuple[float, float] | Literal["auto"]


class _AgentLayerRequired(TypedDict):
    kind: str
    label: str
    colour: AgentFieldColour | AgentClassColour


class AgentLayerSpec(_AgentLayerRequired, total=False):
    """One drawable layer of free motes: each living mote of a kind drawn as a mark.

    `size` and `heading` (one field per coordinate of the space) are absent when the layer has none.
    """

    size: AgentSize
    heading: list[str]


class AgentData(TypedDict):
    """The living motes of an agent layer, one list per quantity, aligned by mote.

    The motes are in ascending slot order.

    `positions` and `heading` are flattened, `dimensions` values each.

    `colour`, `size` and `heading` are empty when the layer does not draw them.
    """

    slots: list[int]
    positions: list[float]
    colour: list[float]
    size: list[float]
    heading: list[float]


class ModelDefinition(TypedDict):
    """A registered model: identity, parameters in display order, defaults and layers."""

    id: str
    title: str
    summary: str
    category: str
    parameters: dict[str, ParameterSpec]
    defaults: Values
    baselineTicks: int
    layers: list[LayerSpec]
    agentLayers: list[AgentLayerSpec]


class SpaceDescription(TypedDict):
    """A world's space: coordinates per point, cells, every cell's centre and axis sizes.

    The centres are flattened, `dimensions` coordinates each.

    The axis sizes are those of a cubic lattice, and empty for a space without axes.
    """

    dimensions: int
    cellCount: int
    centres: list[float]
    axisSizes: list[int]


class LayerData(TypedDict):
    """One field of the living motes of a kind.

    `positions` is flattened, and empty for an anchored kind, whose slots are its cells.
    """

    anchored: bool
    slots: list[int]
    values: list[float]
    positions: list[float]


class Candidate(TypedDict):
    """A candidate: its id and the values of the parameters searched."""

    id: int
    values: Values


class RunRequest(TypedDict):
    """One run to perform: a candidate, which replicate it is and the seed the model receives."""

    candidate: Candidate
    replicate: int
    seed: int


class EvaluationRecord(RunRequest):
    """One performed run: the run and the metrics the model returned."""

    metrics: Metrics


class Evaluation(TypedDict):
    """A candidate's objectives, averaged over its replicates, oriented so smaller is better."""

    candidate: Candidate
    objectives: list[float]


class _OutcomeLog(TypedDict):
    log: list[EvaluationRecord]


class SearchOutcome(_OutcomeLog, total=False):
    """A finished search: the `log` this shard keeps, and the `evaluations` when unsharded."""

    evaluations: list[Evaluation]


class ReplicateSummary(TypedDict):
    """One metric's mean, spread and 95% confidence interval over a candidate's replicates."""

    count: int
    mean: float
    variance: float
    standardError: float
    interval: tuple[float, float]


class CandidateSummary(TypedDict):
    """A candidate with every replicate known: its means, objectives, rank and spread."""

    candidate: Candidate
    metrics: Metrics
    objectives: list[float]
    feasible: bool
    rank: int
    replicates: dict[str, ReplicateSummary]


class LogSummary(TypedDict):
    """A log's complete candidates, and the runs of incomplete ones left out."""

    candidates: list[CandidateSummary]
    pending: int


class Estimate(TypedDict):
    """An index and its bootstrap interval."""

    value: float
    interval: tuple[float, float]


class MorrisIndices(TypedDict):
    """One parameter's Morris indices and its elementary effects."""

    mu: float
    muStar: float
    sigma: float
    effects: list[float]


class SobolIndices(TypedDict):
    """One parameter's first-order and total-effect Sobol indices."""

    firstOrder: Estimate
    total: Estimate


class MorrisOutcome(TypedDict):
    """The Morris indices of an analysis by parameter name."""

    method: Literal["morris"]
    parameters: dict[str, MorrisIndices]


class SobolOutcome(TypedDict):
    """The Sobol indices of an analysis by parameter name, and the variance of the metric."""

    method: Literal["sobol"]
    parameters: dict[str, SobolIndices]
    variance: float


AnalysisOutcome = Union[MorrisOutcome, SobolOutcome]
"""The indices of an analysis, told apart by `method`."""
