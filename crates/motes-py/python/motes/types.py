# Copyright 2026 Joseph Mearman
"""The shapes of the plain data the models, search and analysis functions take and return.

They are the WebAssembly package's objects key for key, so a search runs unchanged in either.

Keys keep the engine's camelCase spelling for that reason.
"""

from __future__ import annotations

import sys
from collections.abc import Callable, Mapping
from typing import Literal, TypedDict

if sys.version_info >= (3, 11):
    from typing import NotRequired
else:
    from typing_extensions import NotRequired

ParameterValue = float | str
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
    multiTier: NotRequired[bool]


class AxisSummary(TypedDict):
    """Summary of one axis of a cubic lattice."""

    size: int
    wrap: bool


class CubicSpaceKind(TypedDict):
    """Structural metadata of a cubic lattice."""

    kind: Literal["cubic"]
    axes: list[AxisSummary]


class HexSpaceKind(TypedDict):
    """Structural metadata of a hexagonal lattice."""

    kind: Literal["hex"]
    columns: int
    rows: int
    wrap_q: bool
    wrap_r: bool


class GeodesicSpaceKind(TypedDict):
    """Structural metadata of a geodesic sphere."""

    kind: Literal["geodesic"]
    frequency: int


class NetworkSpaceKind(TypedDict):
    """Structural metadata of an explicit network space."""

    kind: Literal["network"]
    node_count: int


class TopopolisSpaceKind(TypedDict):
    """Structural metadata of a torus-knot topopolis megastructure."""

    kind: Literal["topopolis"]
    strands: int
    twists: int
    segments: int
    segmentLengthMiles: float
    tubeRadiusMiles: float
    orbitRadiusAu: float
    braidRadiusAu: float
    axialCells: int
    circumferentialCells: int
    radialShells: int


class OrbitalSystemSpaceKind(TypedDict):
    """Structural metadata of an orbital star-system space."""

    kind: Literal["orbitalSystem"]
    starName: str
    bodyCount: int
    topopolisSectors: int
    dockCount: int


class ContinuousAxisSummary(TypedDict):
    """Summary of one axis of a continuous space."""

    extent: float
    wrap: bool


class ContinuousSpaceKind(TypedDict):
    """Structural metadata of a continuous N-dimensional space."""

    kind: Literal["continuous"]
    axes: list[ContinuousAxisSummary]
    bin: float


SpaceKindDict = (
    CubicSpaceKind
    | HexSpaceKind
    | GeodesicSpaceKind
    | NetworkSpaceKind
    | TopopolisSpaceKind
    | OrbitalSystemSpaceKind
    | ContinuousSpaceKind
)
"""Structured descriptor of any space."""


class SpaceDescription(TypedDict):
    """A world's space: coordinates per point, cells, centres, axis sizes and space kind.

    The centres are flattened, `dimensions` coordinates each, and empty for large spaces.

    The axis sizes are those of a cubic or topopolis lattice, and empty for spaces without axes.
    """

    dimensions: int
    cellCount: int
    centres: list[float]
    axisSizes: list[int]
    spaceKind: SpaceKindDict


class OrbitalBodySnapshot(TypedDict):
    """Snapshot of one orbiting body or macro node for pure viewer rendering.

    A reading the model does not keep is absent.
    """

    id: int
    name: str
    kind: Literal[
        "star",
        "rockyDead",
        "rockyMined",
        "rocky",
        "gasGiant",
        "topopolisSector",
        "spaceDock",
    ]
    posAu: list[float]
    radiusVis: float
    tempK: NotRequired[float]
    alert: NotRequired[float]
    population: NotRequired[float]


class OrbitalSignalSnapshot(TypedDict):
    """One in-flight or active light-speed signal arc between 3D AU endpoints."""

    fromAu: list[float]
    toAu: list[float]
    intensity: float
    channel: int


class OrbitalFrame(TypedDict):
    """Pure multi-scale projection of an orbital megastructure system at a tick.

    `focusSegment` is the segment simulated in detail and `focusParameter` the parameter that
    chooses it, each absent when the model has none. `activeSegments` holds the focus segment, then
    the ones awake. `agents` holds the star system's motes for each of the model's agent layers, at
    positions in astronomical units, and none for a layer whose motes live on another tier.
    """

    tick: int
    bodies: list[OrbitalBodySnapshot]
    knotCenterline: list[list[float]]
    focusSegment: NotRequired[int]
    focusParameter: NotRequired[str]
    activeSegments: list[int]
    dockSegments: list[int]
    lightSignals: list[OrbitalSignalSnapshot]
    agents: list[AgentData]


class SegmentFrame(TypedDict):
    """Pure projection of one topopolis segment for 3D cylinder or slice views.

    `agents` holds the motes inside the segment for each of the model's agent layers, those of the
    window that simulates the segment and those of the ring itself. A reading the model does not
    keep is absent.
    """

    tick: int
    segment: int
    strand: int
    templateId: NotRequired[int]
    climateZone: NotRequired[int]
    dayPhase: NotRequired[float]
    axialCells: int
    circCells: int
    radialShells: int
    values: list[float]
    min: float
    max: float
    agents: list[AgentData]
    isFocused: bool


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


AnalysisOutcome = MorrisOutcome | SobolOutcome
"""The indices of an analysis, told apart by `method`."""
