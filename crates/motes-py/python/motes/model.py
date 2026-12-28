# Copyright 2026 Joseph Mearman
"""The model API: a declarative layer over `motes.World` with a registered model's surface.

A model is declared once with `model`, and `build(seed, values)` makes a world from it.

The world has parameters with ranges and defaults, layers, agent layers and metrics.

Its surface is that of the registered models' worlds (`motes.ModelWorld`).

The functions a rule calls (`chance`, `spawn`, `total`...) act on the running callback's world.

So a rule or a metric is written without naming a world.

All numbers are floats and every random draw comes from the engine's stream.

So a model written here gives the same bits as one written against `motes.World`.

The WebAssembly package's `@mearman/motes-wasm/model` is the same API with the same members.

Its names are camelCase, and the Python names that would shadow a builtin differ.

`absolute`, `minimum`, `maximum`, `power` and `upto` are its `abs`, `min`, `max`, `pow` and `range`.
"""

from __future__ import annotations

import math
import re
from abc import ABC, abstractmethod
from collections.abc import Callable
from contextlib import contextmanager
from dataclasses import dataclass, field, replace
from typing import TYPE_CHECKING, Literal, NoReturn, SupportsFloat, TypedDict, TypeVar, overload

from . import _motes

if TYPE_CHECKING:
    _RuleMode = Literal["sequential", "synchronous"]
    _Palette = Literal["binary", "categorical", "diverging", "sequential", "terrain", "water"]
    _Neighbourhood = Literal["moore", "von-neumann"]
    from collections.abc import Iterable, Iterator, Mapping, Sequence
    from contextlib import AbstractContextManager

    from typing_extensions import Required, Unpack

    from .types import (
        AgentClassColour,
        AgentData,
        AgentFieldColour,
        AgentLayerSpec,
        LayerData,
        LayerSpec,
        Metrics,
        ModelDefinition,
        OrbitalBodySnapshot,
        OrbitalFrame,
        ParameterSpec,
        ParameterValue,
        SegmentFrame,
        SpaceDescription,
        Values,
    )

__all__ = [
    "DEFAULT_BASELINE_TICKS",
    "INFINITY",
    "TICK_WORK_BUDGET",
    "AgentKind",
    "AgentLayerOptions",
    "Body",
    "ChoiceOptions",
    "Constant",
    "Emission",
    "FieldRef",
    "IntegerOptions",
    "Model",
    "ModelMote",
    "MoteList",
    "NumberParameter",
    "Parameter",
    "PatchKind",
    "ProjectionOptions",
    "RealOptions",
    "SegmentStrokes",
    "Simulation",
    "Tier",
    "TierView",
    "absolute",
    "ascending",
    "attempts",
    "below",
    "ceil",
    "cell_index",
    "cell_of",
    "cells_within",
    "centre_of",
    "chance",
    "conserved",
    "coordinate",
    "cos",
    "count",
    "divide",
    "emit",
    "empty_motes",
    "exp",
    "f64",
    "floor",
    "fmod",
    "focus",
    "fractal_noise",
    "generated",
    "group_sizes",
    "hypot",
    "i32",
    "includes_value",
    "item_at",
    "length_of",
    "light_delay",
    "link_delays",
    "link_targets",
    "log",
    "maximum",
    "mean_nearest_neighbour",
    "minimum",
    "model",
    "nearest",
    "neighbours_of",
    "orbit_position",
    "pick",
    "position",
    "power",
    "random",
    "received",
    "seed",
    "sin",
    "spawn",
    "sqrt",
    "take_first",
    "tick",
    "total",
    "transfer",
    "u8",
    "upto",
    "value_noise",
    "watermark",
    "with_appended",
    "with_item_at",
    "without",
    "woken",
    "xor",
]

DEFAULT_BASELINE_TICKS = 100
"""The ticks of a model's baseline when it does not say."""

# The cells on a side of the widest square world a registered model offers.
_LARGEST_SIDE = 256
# The passes the document format lets a loop make for each cell of the largest world, counting
# the constant counts and guards of loops nested in one another.
_PASSES_PER_CELL = 256
TICK_WORK_BUDGET = _PASSES_PER_CELL * _LARGEST_SIDE * _LARGEST_SIDE
"""The most steps of work one tick may do: 256 passes for each cell of the largest world.

That is the most one nest of loops may make in a document: a tick may do as much as one such nest.

A step is a pass of a loop helper (`attempts`), an element `upto` makes, an element a list helper
scans, a mote a list of motes is made of, a call of a helper that copies a list with one change
(`with_appended`, `with_item_at`, `take_first`), or a mote the engine's systems visit.

A copy is native work that one step stands for, so the budget does not count it by the element: a
tick that copies ever longer lists is ended by the app's watchdog.

The model API of each language and the engine count them against the same number.

A setup, a tick and a reading of the metrics each have a budget of their own.
"""

T = TypeVar("T")
SetupT = TypeVar("SetupT", bound=Callable[[], object])
MetricT = TypeVar("MetricT", bound=Callable[[], float])

# What a field may not be named: the members of a mote and of a kind.
_RESERVED_MEMBERS = frozenset(
    {
        "all",
        "anchored",
        "at",
        "by_cell",
        "cell",
        "clear_drawing",
        "count",
        "die",
        "first",
        "first_occupant",
        "move_to",
        "name",
        "near",
        "neighbours",
        "occupants",
        "occupants_at",
        "pen_down",
        "pen_up",
        "position",
        "set_pen_colour",
        "set_pen_width",
        "slot",
        "within",
    },
)
_UINT32_MASK = 0xFFFFFFFF
_Lattice = (
    _motes.CubicLattice
    | _motes.HexLattice
    | _motes.GeodesicSphere
    | _motes.SmallWorld
    | _motes.NetworkSpace
    | _motes.TopopolisSpace
    | _motes.OrbitalSystemSpace
    | _motes.ContinuousSpace
)
HALF = 0.5
_TORUS_AXES = 2
# What an index counts, one and many: in a list, in a position and in a space.
_ITEM = ("item", "items")
_COORDINATE = ("coordinate", "coordinates")
_CELL = ("cell", "cells")
# The most cells whose centres a description of a space holds, as a registered model's has.
_EAGER_CENTRES = 65_536
# How far a cell of a ring reaches either side of its centre, which is at its index.
_CELL_REACH = 0.5


class IntegerOptions(TypedDict, total=False):
    """An integer parameter: `initial` on [`minimum`, `maximum`], and an optional `unit`."""

    initial: Required[float]
    minimum: Required[float]
    maximum: Required[float]
    unit: str


class RealOptions(IntegerOptions, total=False):
    """A real parameter: the integer's options and a `scale` of `"linear"` or `"log"`."""

    scale: Literal["linear", "log"]


class ChoiceOptions(TypedDict):
    """A parameter that is one of `choices`, with an `initial` one of them."""

    initial: ParameterValue
    choices: Sequence[ParameterValue]


class AgentLayerOptions(TypedDict, total=False):
    """How an agent layer's marks are coloured, sized and pointed.

    Exactly one of `class_` and `colour_by` is given.

    `class_` puts every mark in one class of the categorical palette, counted from 0.

    `colour_by` is the field colouring each mark through `palette` (sequential when absent).

    `colour_range` is its range, fitted to what is shown when absent. Each end is a number, a
    parameter, a constant or a function of them, evaluated for each world built.

    `size_by` is the field sizing each mark over `size_range`, its low end smallest and its ends
    as those of `colour_range`.

    `heading` names the fields holding each mote's heading, one per coordinate of the space.
    """

    class_: int
    colour_by: str
    palette: _Palette
    colour_range: tuple[LayerBound, LayerBound]
    size_by: str
    size_range: tuple[LayerBound, LayerBound]
    heading: Sequence[str]


@dataclass(frozen=True)
class FieldRef:
    """A field of a kind: what a layer, a sum or a transfer names."""

    kind: str
    field: str


class ProjectionOptions(TypedDict, total=False):
    """What a projection shows beyond its ring; what is left out is not shown.

    `window` is the tier, also a topopolis, that simulates some of the ring's segments in detail.
    Without one the ring's own cells are drawn.

    `segment` gives the ring's segment that a segment of the window is, and is given exactly when
    `window` is. The window's middle segment is the focus.

    `focus` is the integer parameter that chooses the focus.

    `temperature` (in kelvin), `alert` (from 0 to 1) and `population` are the fields holding each
    body's readings, of patch kinds of the star system around the ring.

    `day` gives how light it is in a segment, from 0 to 1, and `climate` and `template` its climate
    zone and its template, each a whole number from 0.

    `elsewhere` pairs a field of the window with what gives it at a cell of a segment outside the
    window: from the ring's segment and the cell's axial, circumferential and radial place in it.
    A field not listed has no value there.
    """

    window: Tier
    segment: Callable[[float], float]
    focus: Parameter
    temperature: FieldRef
    alert: FieldRef
    population: FieldRef
    day: Callable[[float], float]
    climate: Callable[[float], float]
    template: Callable[[float], float]
    elsewhere: Sequence[tuple[FieldRef, Callable[[float, float, float, float], float]]]


class Parameter:
    """A parameter of a model: a slider declared once.

    Its `value` is the one chosen for the world whose rule, setup or metric is running.
    """

    def __init__(self, name: str) -> None:
        """Make the parameter of a name."""
        self.name = name

    @property
    def value(self) -> ParameterValue:
        """The value chosen for the running callback's world.

        Raises:
            RuntimeError: Outside a rule, a setup or a metric.

        """
        return _chosen(self.name)


class NumberParameter(Parameter):
    """A parameter that is a number, an integer or a real."""

    @property
    def value(self) -> float:
        """The number chosen for the running callback's world.

        Raises:
            RuntimeError: Outside a rule, a setup or a metric.
            TypeError: When the chosen value is not a number.

        """
        chosen = _chosen(self.name)
        if isinstance(chosen, str):
            message = f"the parameter {self.name} is not a number"
            raise TypeError(message)
        return float(chosen)


class Constant:
    """A named number of a model that is no slider.

    It is a fixed number, or one worked out from the parameters and other constants. Its `value` is
    that of the world whose rule, setup or metric is running.
    """

    def __init__(
        self, name: str, given: float | Parameter | Constant | Callable[[], float]
    ) -> None:
        """Make the constant of a name from its value."""
        self.name = name
        self._given = given

    @property
    def value(self) -> float:
        """The number in the running callback's world.

        Raises:
            RuntimeError: Outside a rule, a setup or a metric.
            TypeError: When it is not a number.

        """
        given = self._given
        if isinstance(given, (Constant, Parameter)):
            number = given.value
        elif callable(given):
            number = given()
        else:
            number = given
        if isinstance(number, str):
            message = f"the constant {self.name} is not a number"
            raise TypeError(message)
        return float(number)


NumberOrParameter = float | Parameter | Constant
SpaceSize = float | Parameter | Constant | Callable[[], float]
LayerBound = float | Parameter | Constant | Callable[[], float]


@dataclass
class _Kind:
    name: str
    anchored: bool
    fields: dict[str, _motes.Field]
    # The index of the tier the kind lives in: 0 for a model of one world.
    tier: int = 0


@dataclass
class _Rule:
    name: str
    kind: str
    mode: str
    period: int
    run: Callable[[ModelMote], object]
    # Present for a rule that visits only the woken cells and their halo, as active scope does.
    halo: int | None = None


@dataclass
class _Space:
    wrap: bool | Callable[[], bool]
    sizes: Sequence[SpaceSize]
    neighbourhood: _Neighbourhood | Parameter


@dataclass
class _Sphere:
    frequency: SpaceSize

    @property
    def sizes(self) -> Sequence[SpaceSize]:
        """Return every count and length the space is declared with, as it was given."""
        return (self.frequency,)


@dataclass
class _Hex:
    columns: SpaceSize
    rows: SpaceSize
    wrap: bool | Callable[[], bool]

    @property
    def sizes(self) -> Sequence[SpaceSize]:
        """Return every count and length the space is declared with, as it was given."""
        return (self.columns, self.rows)


@dataclass
class _Continuous:
    dimensions: SpaceSize
    extent: SpaceSize
    bin_size: SpaceSize
    wrap: bool | Callable[[], bool]

    @property
    def sizes(self) -> Sequence[SpaceSize]:
        """Return every count and length the space is declared with, as it was given."""
        return (self.dimensions, self.extent, self.bin_size)


@dataclass
class _SmallWorld:
    nodes: SpaceSize
    reach: SpaceSize
    rewiring: SpaceSize
    salt: int

    @property
    def sizes(self) -> Sequence[SpaceSize]:
        """Return every count and length the space is declared with, as it was given."""
        return (self.nodes, self.reach, self.rewiring)


@dataclass
class _Topopolis:
    """A torus-knot topopolis in the engine's canonical geometry, its counts not yet resolved."""

    segments: SpaceSize
    axial: SpaceSize
    circumferential: SpaceSize
    shells: SpaceSize

    @property
    def sizes(self) -> Sequence[SpaceSize]:
        """Return every count and length the space is declared with, as it was given."""
        return (self.segments, self.axial, self.circumferential, self.shells)


class Body(TypedDict):
    """A body of a star system that comes before a ring's sectors and docks: the star or a planet.

    `kind` is the body's kind as the engine names it in TypeScript (`star`, `rocky`, `rockyDead`,
    `rockyMined`, `gasGiant`), `au` its distance from the star, `angle` its angle at tick 0 and
    `speed` the angle it turns each tick, in radians.
    """

    name: str
    kind: str
    au: float
    angle: float
    speed: float


@dataclass
class _RingSystem:
    """The star system of another tier's topopolis: its bodies, then the ring's sectors, docks."""

    star: str
    bodies: list[Body]
    ring: int
    sectors: int
    spin: float


# A tier's space as declared, its sizes not yet resolved.
_DeclaredSpace = _Space | _SmallWorld | _Sphere | _Hex | _Continuous | _Topopolis | _RingSystem


@dataclass
class _Tier:
    """A tier as declared: a world of its own; one unnamed tier is a model of one world."""

    name: str | None
    rules: list[_Rule] = field(default_factory=list)
    space: _DeclaredSpace | None = None
    setup: tuple[int, Callable[[], object]] | None = None


@dataclass
class _Coupling:
    """A coupling between two tiers as declared: its ledgers and its hooks, once declared."""

    name: str
    parent: int
    child: int
    period: int
    ledgers: list[tuple[FieldRef, FieldRef]]
    down: Callable[[], object] | None = None
    up: Callable[[], object] | None = None


@dataclass
class _Window:
    """The tier that simulates some of the ring's segments in detail, as declared."""

    tier: int
    segment: Callable[[float], float]
    elsewhere: list[tuple[FieldRef, Callable[[float, float, float, float], float]]]


@dataclass
class _Projection:
    """How a topopolis ring and its star system are drawn, as declared."""

    ring: int
    window: _Window | None
    options: ProjectionOptions


@dataclass
class _DeclaredLayer:
    """A layer as declared, its range's ends not yet evaluated as they may read parameters."""

    kind: str
    field: str
    label: str
    palette: _Palette
    bounds: tuple[LayerBound, LayerBound] | None


@dataclass
class _DeclaredAgentLayer:
    """An agent layer as declared, the ends of its ranges not yet evaluated."""

    spec: AgentLayerSpec
    colour_bounds: tuple[LayerBound, LayerBound] | None
    size_bounds: tuple[LayerBound, LayerBound] | None


@dataclass
class _Declaration:
    id: str
    title: str
    summary: str
    category: str
    baseline_ticks: int
    parameters: dict[str, ParameterSpec] = field(default_factory=dict)
    defaults: dict[str, ParameterValue] = field(default_factory=dict)
    constants: set[str] = field(default_factory=set)
    kinds: dict[str, _Kind] = field(default_factory=dict)
    metrics: dict[str, Callable[[], float]] = field(default_factory=dict)
    layers: list[_DeclaredLayer] = field(default_factory=list)
    agent_layers: list[_DeclaredAgentLayer] = field(default_factory=list)
    tiers: list[_Tier] = field(default_factory=lambda: [_Tier(None)])
    couplings: list[_Coupling] = field(default_factory=list)
    projection: _Projection | None = None


def _kind_of(declaration: _Declaration, name: str) -> _Kind:
    kind = declaration.kinds.get(name)
    if kind is None:
        message = f"{declaration.id} has no kind {name}"
        raise ValueError(message)
    return kind


def _refuse(what: str, where: str) -> NoReturn:
    message = f"{what} is available only {where}"
    raise RuntimeError(message)


# ----------------------------------------------------------------------------------------------
# What a callback runs in
# ----------------------------------------------------------------------------------------------


# A change to a pen: what changes, and the colour or width it changes to (0 for the others).
_PenChange = tuple[Literal["down", "up", "colour", "width", "clear"], float]
_PEN_COLOURS = 1 << 32


def _pen_colour(colour: float) -> int:
    """Return a pen colour as the engine takes it.

    Raises:
        ValueError: For a colour that is not a whole number from 0 below 2^32.

    """
    if not (math.isfinite(colour) and colour == math.floor(colour) and 0 <= colour < _PEN_COLOURS):
        message = f"a pen colour must be a whole number from 0 below 2^32, received {colour}"
        raise ValueError(message)
    return int(colour)


class _Access(ABC):
    """What a callback may do to the world it runs in; each member refuses what it may not."""

    @abstractmethod
    def tick(self) -> int:
        """Return the tick."""

    def rng(self) -> _motes.Rng | _motes.WorldRng:
        _refuse("a random draw", "in a rule or the setup")

    @abstractmethod
    def read(self, kind: str, slot: int, name: str) -> float:
        """Read a field."""

    @abstractmethod
    def write(self, kind: str, slot: int, name: str, value: float) -> None:
        """Write a field."""

    @abstractmethod
    def occupants(self, kind: str, cell: int) -> list[int]:
        """Return the living free motes of a kind in a cell."""

    @abstractmethod
    def position(self, kind: str, slot: int) -> list[float]:
        """Return the position of a mote."""

    @abstractmethod
    def near(self, kind: str, centre: Sequence[float], radius: float) -> list[int]:
        """Return the living free motes of a kind within a radius of a point of the space."""

    @abstractmethod
    def spawn(self, kind: str, at: Sequence[float], fields: Mapping[str, float]) -> None:
        """Create a free mote."""

    def kill(self, _kind: str, _slot: int) -> None:
        _refuse("die", "in a rule")

    def move_to(self, _kind: str, _slot: int, _point: Sequence[float]) -> None:
        _refuse("move_to", "in a rule")

    def pen(self, _kind: str, _slot: int, _change: _PenChange) -> None:
        _refuse("a pen", "in a rule or the setup")

    def transfer(self, _field: FieldRef, _source: int, _target: int, _amount: float) -> None:
        _refuse("transfer", "in a rule")

    def slots(self, _kind: str) -> list[int]:
        _refuse("the list of a free kind", "in the setup and in metrics")

    def count(self, _kind: str) -> int:
        _refuse("count", "in the setup and in metrics")

    def total(self, _kind: str, _name: str) -> float:
        _refuse("total", "in the setup and in metrics")

    def signals(self) -> list[_motes.Signal]:
        _refuse("the signals of a cell", "in a rule")

    def emit(self, _signal: _motes.Signal) -> None:
        _refuse("emit", "in a rule")

    def links(self, _channel: int) -> list[_motes.Link]:
        _refuse("the links of a cell", "in a rule")

    def woken(self, _kind: str) -> list[int]:
        _refuse("the woken cells", "in metrics")

    def focus(self, _region: int, _centre: int, _radius: int) -> None:
        _refuse("focus", "in the setup")

    def watermark(self, _kind: str, _cell: int, _tick: int) -> None:
        _refuse("watermark", "in a coupling")


class _RuleAccess(_Access):
    """A rule acts through the engine's context, on the visited mote or on others."""

    def __init__(self) -> None:
        self.mote: _motes.Mote | None = None
        self.context: _motes.Context | None = None
        self.kind = ""

    def _visit(self) -> tuple[_motes.Mote, _motes.Context]:
        if self.mote is None or self.context is None:
            message = "no rule is running"
            raise RuntimeError(message)
        return self.mote, self.context

    def _visited(self, what: str, kind: str, slot: int) -> _motes.Mote:
        mote, _ = self._visit()
        if mote.slot != slot or self.kind != kind:
            _refuse(what, "for the mote the rule visits")
        return mote

    def tick(self) -> int:
        return self._visit()[1].tick

    def rng(self) -> _motes.Rng | _motes.WorldRng:
        return self._visit()[1].rng

    def read(self, kind: str, slot: int, name: str) -> float:
        return self._visit()[1].read(kind, slot, name)

    def write(self, kind: str, slot: int, name: str, value: float) -> None:
        mote, context = self._visit()
        if mote.slot == slot and self.kind == kind:
            mote.set(name, value)
        else:
            context.write(kind, slot, name, value)

    def occupants(self, kind: str, cell: int) -> list[int]:
        return self._visit()[1].occupants(kind, cell)

    def position(self, kind: str, slot: int) -> list[float]:
        mote, context = self._visit()
        if mote.slot == slot and self.kind == kind:
            return mote.position
        return context.position_of(kind, slot)

    def near(self, kind: str, centre: Sequence[float], radius: float) -> list[int]:
        return self._visit()[1].within_radius(kind, centre, radius)

    def spawn(self, kind: str, at: Sequence[float], fields: Mapping[str, float]) -> None:
        self._visit()[1].spawn(kind, at, fields)

    def kill(self, kind: str, slot: int) -> None:
        mote, context = self._visit()
        if mote.slot == slot and self.kind == kind:
            mote.kill()
        else:
            context.kill(kind, slot)

    def move_to(self, kind: str, slot: int, point: Sequence[float]) -> None:
        self._visited("move_to", kind, slot).move_to(point)

    def pen(self, kind: str, slot: int, change: _PenChange) -> None:
        mote = self._visited("a pen", kind, slot)
        what, value = change
        if what == "down":
            mote.pen_down()
        elif what == "up":
            mote.pen_up()
        elif what == "colour":
            mote.set_pen_colour(_pen_colour(value))
        elif what == "width":
            mote.set_pen_width(value)
        else:
            mote.clear_drawing()

    def transfer(self, field_ref: FieldRef, source: int, target: int, amount: float) -> None:
        if field_ref.kind != self.kind:
            moved = f"{field_ref.kind}.{field_ref.field}"
            message = f"transfer moves {moved} but the rule visits {self.kind}"
            raise ValueError(message)
        self._visit()[1].transfer(field_ref.field, source, target, amount)

    def signals(self) -> list[_motes.Signal]:
        return self._visit()[1].signals_here()

    def emit(self, signal: _motes.Signal) -> None:
        self._visit()[1].emit(signal)

    def links(self, channel: int) -> list[_motes.Link]:
        return self._visit()[1].links(channel)


_TierStore = _motes.World | _motes.AtlasTier


class _WorldAccess(_Access):
    """The setup and the metrics act on the world from outside any system, each kind in its tier."""

    def __init__(
        self,
        declaration: _Declaration,
        tiers: Sequence[_TierStore],
        stream: _motes.Rng | None,
        setup_tier: int | None,
    ) -> None:
        self.declaration = declaration
        self.tiers = tiers
        self.stream = stream
        self.setup_tier = setup_tier

    def _of(self, kind: str) -> _TierStore:
        return self.tiers[_kind_of(self.declaration, kind).tier]

    def tick(self) -> int:
        return self.tiers[0].tick

    def rng(self) -> _motes.Rng | _motes.WorldRng:
        if self.stream is None:
            _refuse("a random draw", "in a rule or the setup")
        return self.stream

    def read(self, kind: str, slot: int, name: str) -> float:
        return self._of(kind).read(kind, slot, name)

    def write(self, kind: str, slot: int, name: str, value: float) -> None:
        if self.setup_tier is None:
            _refuse("a write", "in the setup")
        self._of(kind).write(kind, slot, name, value)

    def occupants(self, kind: str, cell: int) -> list[int]:
        return self._of(kind).occupants(kind, cell)

    def position(self, kind: str, slot: int) -> list[float]:
        return self._of(kind).position_of(kind, slot)

    def near(self, kind: str, centre: Sequence[float], radius: float) -> list[int]:
        return self._of(kind).within_radius(kind, centre, radius)

    def spawn(self, kind: str, at: Sequence[float], fields: Mapping[str, float]) -> None:
        if self.setup_tier is None:
            _refuse("spawn", "in the setup")
        self._of(kind).spawn(kind, at, fields)

    def pen(self, kind: str, slot: int, change: _PenChange) -> None:
        if self.setup_tier is None:
            _refuse("a pen", "in a rule or the setup")
        store = self._of(kind)
        what, value = change
        if what == "down":
            store.pen_down(kind, slot)
        elif what == "up":
            store.pen_up(kind, slot)
        elif what == "colour":
            store.set_pen_colour(kind, slot, _pen_colour(value))
        elif what == "width":
            store.set_pen_width(kind, slot, value)
        else:
            store.clear_drawing(kind, slot)

    def slots(self, kind: str) -> list[int]:
        return self._of(kind).slots(kind)

    def count(self, kind: str) -> int:
        return self._of(kind).count(kind)

    def total(self, kind: str, name: str) -> float:
        return self._of(kind).total(kind, name)

    def woken(self, kind: str) -> list[int]:
        return self._of(kind).woken_cells()

    def focus(self, region: int, centre: int, radius: int) -> None:
        if self.setup_tier is None:
            _refuse("focus", "in the setup")
        self.tiers[self.setup_tier].add_focus(region, centre, radius)


class _CouplingAccess(_Access):
    """A coupling's hook reads and writes the kinds of its tiers and records watermarks."""

    _WHERE = "in a rule, the setup or a metric"

    def __init__(
        self,
        declaration: _Declaration,
        tiers: Sequence[_motes.CouplingTier],
        watermarks: _motes.CouplingWatermarks,
        at: int,
    ) -> None:
        self.declaration = declaration
        self.tiers = tiers
        self.watermarks = watermarks
        self.at = at

    def _tier(self, kind: str) -> int:
        return _kind_of(self.declaration, kind).tier

    def tick(self) -> int:
        return self.at

    def read(self, kind: str, slot: int, name: str) -> float:
        return self.tiers[self._tier(kind)].read(kind, slot, name)

    def write(self, kind: str, slot: int, name: str, value: float) -> None:
        self.tiers[self._tier(kind)].write(kind, slot, name, value)

    def occupants(self, _kind: str, _cell: int) -> list[int]:
        _refuse("occupants", self._WHERE)

    def position(self, _kind: str, _slot: int) -> list[float]:
        _refuse("the position of a free mote", self._WHERE)

    def near(self, _kind: str, _centre: Sequence[float], _radius: float) -> list[int]:
        _refuse("near", self._WHERE)

    def spawn(self, _kind: str, _at: Sequence[float], _fields: Mapping[str, float]) -> None:
        _refuse("spawn", "in a rule or the setup")

    def total(self, kind: str, name: str) -> float:
        return self.tiers[self._tier(kind)].total(kind, name)

    def watermark(self, kind: str, cell: int, tick: int) -> None:
        self.watermarks[(self._tier(kind), cell)] = tick


class _GeneratorAccess(_Access):
    """A generator computes from its cell, the parameters and the seed, and does nothing else."""

    _WHERE = "in a rule, the setup or a metric"

    def tick(self) -> int:
        _refuse("tick", self._WHERE)

    def read(self, _kind: str, _slot: int, _name: str) -> float:
        _refuse("a read of a field", self._WHERE)

    def write(self, _kind: str, _slot: int, _name: str, _value: float) -> None:
        _refuse("a write", self._WHERE)

    def occupants(self, _kind: str, _cell: int) -> list[int]:
        _refuse("occupants", self._WHERE)

    def position(self, _kind: str, _slot: int) -> list[float]:
        _refuse("the position of a free mote", self._WHERE)

    def near(self, _kind: str, _centre: Sequence[float], _radius: float) -> list[int]:
        _refuse("near", self._WHERE)

    def spawn(self, _kind: str, _at: Sequence[float], _fields: Mapping[str, float]) -> None:
        _refuse("spawn", self._WHERE)


class _Work:
    """The steps the callbacks of one world have done in the setup, tick or metrics reading."""

    def __init__(self) -> None:
        self._spent = 0

    def reset(self) -> None:
        """Start a budget of its own: for the setup, each tick and each reading of the metrics."""
        self._spent = 0

    def spend(self, steps: int) -> None:
        """Count steps against the budget.

        Raises:
            ValueError: When the steps done in this tick pass `TICK_WORK_BUDGET`.

        """
        self._spent += steps
        if self._spent > TICK_WORK_BUDGET:
            message = f"a tick ran past its work budget of {TICK_WORK_BUDGET} steps"
            raise ValueError(message)


@dataclass
class _Frame:
    """A running callback's surroundings: the declaration, the world's values, seed and space."""

    declaration: _Declaration
    values: Values
    # The space of the tier the callback acts in: a rule's or a setup's own, tier 0's in a metric,
    # the child's in a coupling.
    space: _Lattice
    access: _Access
    seed: int
    work: _Work
    # The space of each tier, by index: one for a model of one world.
    tier_spaces: Sequence[_Lattice]
    generating: str | None = None


_frames: list[_Frame] = []


@contextmanager
def _in_frame(frame: _Frame) -> Iterator[None]:
    """Make a frame the one the model functions act on, restoring the previous one after."""
    _frames.append(frame)
    try:
        yield
    finally:
        _frames.pop()


def _spend_work(steps: int) -> None:
    """Count steps of work against the running callback's tick.

    Outside a rule, a setup and a metric nothing runs a tick, so nothing is counted.

    Raises:
        ValueError: When the steps done in the tick pass `TICK_WORK_BUDGET`.

    """
    if _frames:
        _frames[-1].work.spend(steps)


def _current() -> _Frame:
    if not _frames:
        message = "this is available only in a rule, a setup or a metric of a built world"
        raise RuntimeError(message)
    return _frames[-1]


_value_frames: list[Values] = []


@contextmanager
def _with_values(values: Values) -> Iterator[None]:
    """Make some chosen values the ones parameters read while a world's space is built."""
    _value_frames.append(values)
    try:
        yield
    finally:
        _value_frames.pop()


def _space_of(frame: _Frame, kind: _Kind) -> _Lattice:
    """Return the space of a kind's tier in a running callback's world."""
    return frame.tier_spaces[kind.tier]


def _chosen(name: str) -> ParameterValue:
    value = (_value_frames[-1] if _value_frames else _current().values).get(name)
    if value is None:
        message = f"no value for the parameter {name}"
        raise ValueError(message)
    return value


# ----------------------------------------------------------------------------------------------
# Motes and lists
# ----------------------------------------------------------------------------------------------


class ModelMote:
    """A mote of a kind, as a rule, the setup or a metric sees it.

    The kind's fields are its attributes, read and written as numbers.

    A write in a synchronous rule lands when the pass ends.

    A write to another mote needs a sequential rule.
    """

    __slots__ = ("_kind", "_slot")

    _kind: str
    _slot: int

    def __init__(self, kind: str, slot: int) -> None:
        """Make the mote of a kind in a slot."""
        object.__setattr__(self, "_kind", kind)
        object.__setattr__(self, "_slot", slot)

    def __getattr__(self, name: str) -> float:
        """Read a field."""
        frame = _current()
        kind = _kind_of(frame.declaration, self._kind)
        if name not in kind.fields:
            message = f"{kind.name} has no field {name}"
            raise AttributeError(message)
        return frame.access.read(kind.name, self._slot, name)

    def __setattr__(self, name: str, value: float) -> None:
        """Write a field."""
        frame = _current()
        kind = _kind_of(frame.declaration, self._kind)
        if name not in kind.fields:
            message = f"{kind.name} has no field {name}"
            raise AttributeError(message)
        frame.access.write(kind.name, self._slot, name, value)

    def set(self, field_ref: FieldRef, value: float) -> None:
        """Write a field of the mote; assigning the attribute does the same.

        In a synchronous rule it takes effect when the pass ends.

        A write to another mote needs a sequential rule.

        A conserved field is moved by `transfer`.

        Raises:
            ValueError: For a field of another kind.

        """
        if field_ref.kind != self._kind:
            message = f"{field_ref.kind}.{field_ref.field} is not a field of a {self._kind}"
            raise ValueError(message)
        _current().access.write(field_ref.kind, self._slot, field_ref.field, value)

    @property
    def slot(self) -> int:
        """The mote's slot in its kind's storage: the cell for a patch."""
        return self._slot

    @property
    def position(self) -> list[float]:
        """The mote's position: the centre of its cell for a patch.

        In a synchronous rule, another free mote's position is where it was when the pass began.
        """
        frame = _current()
        kind = _kind_of(frame.declaration, self._kind)
        if kind.anchored:
            return _space_of(frame, kind).centre_of(self._slot)
        return frame.access.position(self._kind, self._slot)

    def __cell_index__(self) -> int:
        """Return what `cell_index` gives of the mote: the cell it is in, in its own tier's space.

        Raises:
            ValueError: For a free mote outside the space, or a patch in a slot with no cell.

        """
        frame = _current()
        kind = _kind_of(frame.declaration, self._kind)
        space = _space_of(frame, kind)
        if kind.anchored:
            return _checked_cell(self._slot, space)
        cell = space.cell_containing(frame.access.position(kind.name, self._slot))
        if cell is None:
            message = f"the {kind.name} in slot {self._slot} is outside the space"
            raise ValueError(message)
        return cell

    @property
    def cell(self) -> ModelMote:
        """The patch under a free mote, or the patch itself.

        A model with more than one patch kind says which with `PatchKind.at`.
        """
        frame = _current()
        own = _kind_of(frame.declaration, self._kind)
        if own.anchored:
            return self
        cell = self.__cell_index__()
        patches = [
            kind
            for kind in frame.declaration.kinds.values()
            if kind.anchored and kind.tier == own.tier
        ]
        if len(patches) != 1:
            message = "cell needs a tier with exactly one patch kind: use PatchKind.at(slot)"
            raise RuntimeError(message)
        return ModelMote(patches[0].name, cell)

    def _patch(self) -> tuple[_Frame, _Lattice]:
        """Return the running frame and the space of the patch's tier, refusing a free mote."""
        frame = _current()
        kind = _kind_of(frame.declaration, self._kind)
        if not kind.anchored:
            message = f"{self._kind} is a free kind: use its cell for the members of a patch"
            raise RuntimeError(message)
        return frame, _space_of(frame, kind)

    def neighbours(self) -> MoteList:
        """Return the patches next to a patch, in the engine's order."""
        _, space = self._patch()
        cells = list(space.neighbours(self._slot))
        _spend_work(len(cells))
        return MoteList(ModelMote(self._kind, cell) for cell in cells)

    def within(self, radius: float) -> MoteList:
        """Return the patches within some whole number of steps of a patch, itself first."""
        _, space = self._patch()
        rings = _whole("within", radius)
        cells = list(space.cells_within(self._slot, rings))
        _spend_work(len(cells))
        return MoteList(ModelMote(self._kind, cell) for cell in cells)

    def near(self, kind: AgentKind, radius: float) -> MoteList:
        """Return the living free motes of a kind within a radius of this mote, in slot order.

        The space must be continuous: the distance is measured the shorter way round each wrapped
        axis, the boundary is included, and a free mote of the kind at the centre, this mote
        itself included, is among them. In a synchronous rule, where the motes were when the pass
        began.
        """
        frame = _current()
        slots = frame.access.near(kind.name, self.position, radius)
        _spend_work(len(slots))
        return MoteList(ModelMote(kind.name, slot) for slot in slots)

    def occupants(self, kind: AgentKind) -> MoteList:
        """Return the living free motes of a kind on a patch, in slot order."""
        frame, _ = self._patch()
        slots = frame.access.occupants(kind.name, self._slot)
        _spend_work(len(slots))
        return MoteList(ModelMote(kind.name, slot) for slot in slots)

    def count(self, kind: AgentKind) -> float:
        """Return the number of living free motes of a kind on a patch, as a float."""
        frame, _ = self._patch()
        return float(len(frame.access.occupants(kind.name, self._slot)))

    def first(self, kind: AgentKind) -> ModelMote | None:
        """Return the first living free mote of a kind on a patch, or None when there is none."""
        return next(iter(self.occupants(kind)), None)

    def first_occupant(self, kind: AgentKind) -> ModelMote:
        """Return the first living free mote of a kind on a patch.

        For a caller that has checked there is one with `count`.

        Raises:
            ValueError: When there is none.

        """
        found = self.first(kind)
        if found is None:
            message = f"there is no {kind.name} on the patch in slot {self._slot}"
            raise ValueError(message)
        return found

    def die(self) -> None:
        """Remove the mote; a rule may remove another mote only when it is sequential."""
        _current().access.kill(self._kind, self._slot)

    def move_to(self, target: ModelMote | Sequence[float]) -> None:
        """Move the visited free mote to a patch or to a point, one coordinate per dimension."""
        frame = _current()
        point = (
            frame.space.centre_of(target.slot) if isinstance(target, ModelMote) else list(target)
        )
        frame.access.move_to(self._kind, self._slot, point)

    def pen_down(self) -> None:
        """Lower the mote's pen, so its moves draw; in a rule only the visited mote's.

        In a synchronous rule a mote's last move of the pass is drawn, from where it was when the
        pass began.
        """
        _current().access.pen(self._kind, self._slot, ("down", 0.0))

    def pen_up(self) -> None:
        """Raise the mote's pen, so its moves draw nothing."""
        _current().access.pen(self._kind, self._slot, ("up", 0.0))

    def set_pen_colour(self, colour: float) -> None:
        """Set the colour of the mote's pen, a class of the renderer's palette counted from 0."""
        _current().access.pen(self._kind, self._slot, ("colour", colour))

    def set_pen_width(self, width: float) -> None:
        """Set the width of the mote's pen, finite and positive, in the units of the space."""
        _current().access.pen(self._kind, self._slot, ("width", width))

    def clear_drawing(self) -> None:
        """Remove every stroke the mote has drawn; in a synchronous rule as the pass ends."""
        _current().access.pen(self._kind, self._slot, ("clear", 0.0))


RuleT = TypeVar("RuleT", bound=Callable[[ModelMote], object])


class MoteList(list[ModelMote]):
    """Motes in an order, with the reporters of the dialect."""

    def at(self, index: int) -> ModelMote | None:
        """Return the mote at an index, or None past the end."""
        return self[index] if -len(self) <= index < len(self) else None

    def sum(self, field_ref: FieldRef) -> float:
        """Return the sum of a field over the motes, added in list order."""
        access = _current().access
        total_so_far = 0.0
        for item in self:
            total_so_far += access.read(field_ref.kind, item.slot, field_ref.field)
        return total_so_far

    def count_where(self, field_ref: FieldRef, value: float) -> float:
        """Return how many motes have a field equal to a value, as a float."""
        access = _current().access
        matches = 0
        for item in self:
            if access.read(field_ref.kind, item.slot, field_ref.field) == value:
                matches += 1
        return float(matches)

    def best(self, field_ref: FieldRef) -> MoteList:
        """Return the motes with the greatest value of a field, in list order.

        A random pick among ties is a separate, visible draw.
        """
        access = _current().access
        greatest = -math.inf
        best: list[ModelMote] = []
        for item in self:
            value = access.read(field_ref.kind, item.slot, field_ref.field)
            if value > greatest:
                greatest = value
                best = [item]
            elif value == greatest:
                best.append(item)
        return MoteList(best)


class _KindMembers:
    """What every kind offers besides its fields, which are `FieldRef` attributes."""

    def __init__(self, declaration: _Declaration, kind: _Kind) -> None:
        self._declaration = declaration
        self._kind = kind
        self._patch_motes: dict[int, tuple[ModelMote, ...]] = {}

    def __getattr__(self, name: str) -> FieldRef:
        """Return the reference to a field, kept as an attribute.

        A rule names the same fields on every visit, and the attribute is found without this call.
        """
        if name.startswith("_") or name not in self._kind.fields:
            message = f"{self._kind.name} has no field {name}"
            raise AttributeError(message)
        reference = FieldRef(self._kind.name, name)
        setattr(self, name, reference)
        return reference

    @property
    def name(self) -> str:
        """The kind's name."""
        return self._kind.name

    @property
    def anchored(self) -> bool:
        """Whether the kind is a patch: one mote per cell."""
        return self._kind.anchored

    def all(self) -> MoteList:
        """Return the living motes of the kind in slot order: every cell for a patch.

        Of a free kind, only in the setup and in metrics.
        """
        frame = _current()
        if self._kind.anchored:
            count = _space_of(frame, self._kind).cell_count
            _spend_work(count)
            cached = self._patch_motes.get(count)
            if cached is None:
                cached = tuple(ModelMote(self._kind.name, slot) for slot in range(count))
                self._patch_motes[count] = cached
            return MoteList(cached)
        slots = frame.access.slots(self._kind.name)
        _spend_work(len(slots))
        return MoteList(ModelMote(self._kind.name, slot) for slot in slots)

    def by_cell(self) -> MoteList:
        """Return the living motes ordered by the cell they stand in and then by slot.

        It is the order a metric sums a free kind in to match a model that visits cell by cell.

        Of a patch kind it is the same as `all`.
        """
        frame = _current()
        if self._kind.anchored:
            return self.all()
        space = _space_of(frame, self._kind)
        _spend_work(space.cell_count)
        slots = [
            slot
            for cell in range(space.cell_count)
            for slot in frame.access.occupants(self._kind.name, cell)
        ]
        return MoteList(ModelMote(self._kind.name, slot) for slot in slots)

    def occupants_at(self, cell: float) -> MoteList:
        """Return the motes of this kind in a cell: a free kind's in slot order, or a patch's own.

        Raises:
            ValueError: For a cell outside the space.

        """
        frame = _current()
        here = _checked_cell(cell, _space_of(frame, self._kind))
        slots = [here] if self._kind.anchored else frame.access.occupants(self._kind.name, here)
        _spend_work(len(slots))
        return MoteList(ModelMote(self._kind.name, slot) for slot in slots)

    def at(self, slot: float) -> ModelMote:
        """Return the mote in a slot, a whole number.

        Raises:
            ValueError: For a slot that is not a whole number.

        """
        return ModelMote(self._kind.name, _whole("a slot", slot))


class PatchKind(_KindMembers):
    """A kind with one mote per cell."""


class AgentKind(_KindMembers):
    """A kind of motes that move through the space."""


# ----------------------------------------------------------------------------------------------
# Field declarations
# ----------------------------------------------------------------------------------------------


def u8(initial: float = 0) -> _motes.Field:
    """Declare an unsigned byte field that a new mote starts with `initial` in."""
    return _motes.Field("u8", initial)


def i32(initial: float = 0) -> _motes.Field:
    """Declare a 32-bit signed integer field that a new mote starts with `initial` in."""
    return _motes.Field("i32", initial)


def f64(initial: float = 0) -> _motes.Field:
    """Declare a 64-bit float field that a new mote starts with `initial` in."""
    return _motes.Field("f64", initial)


def conserved(initial: float, exponent: int) -> _motes.Field:
    """Declare a conserved field that only `transfer` moves, in multiples of 2**exponent."""
    return _motes.Field("f64", initial, quantum=_motes.exact_power_of_two(exponent))


# ----------------------------------------------------------------------------------------------
# The functions of rules, setups and metrics
# ----------------------------------------------------------------------------------------------


def random() -> float:
    """Return a float in [0, 1) from the engine's stream.

    It is the world's stream in a rule and the setup's stream in the setup.
    """
    return _current().access.rng().next_float()


def chance(probability: float) -> bool:
    """Return whether a draw is below a probability: `random() < probability`."""
    return random() < probability


def _whole(what: str, x: float) -> int:
    """Return a whole number given as a float as an int, so a count a rule computes is accepted.

    Raises:
        ValueError: For a number that is not whole.

    """
    if not math.isfinite(x) or x != int(x):
        message = f"{what} takes a whole number, not {x}"
        raise ValueError(message)
    return int(x)


def below(bound: float) -> float:
    """Return an unbiased whole number in [0, bound) for a whole bound from 1 to 2**32, as a float.

    Raises:
        ValueError: For any other bound.

    """
    return float(_current().access.rng().next_int(_whole("below", bound)))


def pick(items: Sequence[T]) -> T:
    """Return one element chosen at random: one draw of `below(len(items))`.

    Raises:
        ValueError: For an empty sequence.

    """
    if len(items) == 0:
        message = "pick needs a non-empty list"
        raise ValueError(message)
    return items[_current().access.rng().next_int(len(items))]


def attempts(limit: float, until: Callable[[], bool]) -> Iterator[float]:
    """Return the passes of a loop that repeats until a condition holds.

    The condition is tested before each pass, so a draw in it happens once per test, and the loop is
    left as soon as it is true. At most `limit` passes run: a condition still false after them is
    an error, never a silent exit. Each pass is its number, from 0, as a float.

    Raises:
        ValueError: For a limit that is not a whole number of at least 1, or when the condition is
            still false after `limit` passes.

    """
    if not math.isfinite(limit) or limit != int(limit) or limit < 1:
        message = f"attempts takes a whole number of at least 1, not {limit}"
        raise ValueError(message)
    pass_number = 0
    while not until():
        if pass_number >= limit:
            message = f"the condition of a repeat until still fails after {int(limit)} passes"
            raise ValueError(message)
        _spend_work(1)
        yield float(pass_number)
        pass_number += 1


def upto(count_to: int) -> list[float]:
    """Return the integers from 0 up to a count, as floats.

    Raises:
        ValueError: For a count that is not a non-negative whole number, or one that takes the tick
            past its work budget: each integer is a step, spent before the list is made.

    """
    if count_to != int(count_to) or count_to < 0:
        message = f"upto takes a non-negative whole number, not {count_to}"
        raise ValueError(message)
    _spend_work(int(count_to))
    return [float(index) for index in range(int(count_to))]


def length_of(items: Sequence[object]) -> float:
    """Return the number of elements of a list of numbers or of motes, as a float."""
    return float(len(items))


def _index(holder: str, counted: tuple[str, str], count: int, index: float) -> int:
    """Return an index into something that is counted, such as the items of a list, as an int.

    The holder is what a refusal starts with, and `counted` is what the index counts: one and many.

    Raises:
        ValueError: Unless it is a whole number from 0 below the count.

    """
    whole = math.isfinite(index) and index == int(index)
    if whole and 0 <= index < count:
        return int(index)
    one, many = counted
    absent = f"so there is no {one} {int(index)}" if whole else f"and {index} is not a whole number"
    if count == 0:
        message = f"{holder} is empty, {absent}"
    elif count == 1:
        message = f"{holder} has 1 {one}, {absent} (use 0)"
    else:
        message = f"{holder} has {count} {many}, {absent} (use 0 to {count - 1})"
    raise ValueError(message)


@overload
def item_at(items: Sequence[float], index: float) -> float: ...


@overload
def item_at(items: MoteList, index: float) -> ModelMote: ...


def item_at(items: Sequence[float] | MoteList, index: float) -> float | ModelMote:
    """Return the element of a list of numbers or of motes at an index.

    Raises:
        ValueError: For an index that is not a whole number from 0 below the length; a negative one
            does not count from the end, which a list of motes' own `at` does.

    """
    return items[_index("item_at: the list", _ITEM, len(items), index)]


def empty_motes(kind: _KindMembers) -> MoteList:
    """Return an empty list of the motes of a kind, which `with_appended` adds motes to.

    Raises:
        ValueError: For a kind the model does not declare.

    """
    _kind_of(_current().declaration, kind.name)
    return MoteList()


@overload
def with_appended(items: Sequence[float], value: float) -> list[float]: ...


@overload
def with_appended(items: MoteList, value: ModelMote) -> MoteList: ...


def with_appended(
    items: Sequence[float] | MoteList,
    value: float | ModelMote,
) -> list[float] | MoteList:
    """Return a new list with one element added; the list given is left as it is.

    A list of numbers takes a number and a list of motes takes a mote.

    Raises:
        TypeError: For a value that is not the kind of element the list holds.

    """
    if isinstance(items, MoteList):
        if not isinstance(value, ModelMote):
            message = "a list of motes takes a mote"
            raise TypeError(message)
        _spend_work(1)
        return MoteList([*items, value])
    if isinstance(value, ModelMote):
        message = "a list of numbers takes a number"
        raise TypeError(message)
    _spend_work(1)
    return [*items, float(value)]


@overload
def with_item_at(items: Sequence[float], index: float, value: float) -> list[float]: ...


@overload
def with_item_at(items: MoteList, index: float, value: ModelMote) -> MoteList: ...


def with_item_at(
    items: Sequence[float] | MoteList,
    index: float,
    value: float | ModelMote,
) -> list[float] | MoteList:
    """Return a new list with one element replaced; the list given is left as it is.

    A list of numbers takes a number and a list of motes takes a mote.

    Raises:
        ValueError: For an index that is not a whole number from 0 below the length.
        TypeError: For a value that is not the kind of element the list holds.

    """
    at = _index("with_item_at: the list", _ITEM, len(items), index)
    if isinstance(items, MoteList):
        if not isinstance(value, ModelMote):
            message = "a list of motes takes a mote"
            raise TypeError(message)
        _spend_work(1)
        return MoteList([*items[:at], value, *items[at + 1 :]])
    if isinstance(value, ModelMote):
        message = "a list of numbers takes a number"
        raise TypeError(message)
    _spend_work(1)
    return [*items[:at], float(value), *items[at + 1 :]]


def _total_order(value: float) -> tuple[int, float, int]:
    """Return the key of a number in the total order: minus zero before plus zero, NaN last."""
    if math.isnan(value):
        return (1, 0.0, 0)
    return (0, value, 0 if math.copysign(1.0, value) < 0 else 1)


def ascending(items: Sequence[float]) -> list[float]:
    """Return a copy of a list of numbers in ascending order.

    Minus zero comes before plus zero, NaN last, and equal numbers keep their original order.
    """
    _spend_work(len(items))
    return sorted(items, key=_total_order)


@overload
def take_first(items: Sequence[float], length: float) -> list[float]: ...


@overload
def take_first(items: MoteList, length: float) -> MoteList: ...


def take_first(items: Sequence[float] | MoteList, length: float) -> list[float] | MoteList:
    """Return a copy of at most the first `length` elements of a list of numbers or of motes.

    Raises:
        ValueError: For a length that is not a non-negative whole number.

    """
    if not math.isfinite(length) or length != int(length) or length < 0:
        message = f"take_first takes a non-negative whole number, not {length}"
        raise ValueError(message)
    if isinstance(items, MoteList):
        _spend_work(1)
        return MoteList(items[: int(length)])
    _spend_work(1)
    return list(items[: int(length)])


@overload
def includes_value(items: Sequence[float], value: float) -> bool: ...


@overload
def includes_value(items: MoteList, value: ModelMote) -> bool: ...


def includes_value(items: Sequence[float] | MoteList, value: float | ModelMote) -> bool:
    """Return whether a list holds a value.

    A number is found by IEEE equality, so NaN never is, and a mote by identity: the same kind and
    slot.

    Raises:
        TypeError: For a value that is not the kind of element the list holds.

    """
    if isinstance(items, MoteList):
        if not isinstance(value, ModelMote):
            message = "a list of motes takes a mote"
            raise TypeError(message)
        _spend_work(len(items))
        return any(mote.slot == value.slot for mote in items)
    if isinstance(value, ModelMote):
        message = "a list of numbers takes a number"
        raise TypeError(message)
    _spend_work(len(items))
    return _holds(items, value)


def _holds(items: Sequence[float], value: float) -> bool:
    """Return whether a list of numbers holds a number, by IEEE equality, counting no work."""
    return any(element == value for element in items)


@overload
def without(items: Sequence[float], removed: Sequence[float]) -> list[float]: ...


@overload
def without(items: MoteList, removed: MoteList) -> MoteList: ...


def without(
    items: Sequence[float] | MoteList,
    removed: Sequence[float] | MoteList,
) -> list[float] | MoteList:
    """Return the elements of a list that another list does not hold, in the first list's order.

    Numbers are left out by IEEE equality and motes by identity: the same kind and slot.

    Raises:
        TypeError: For one list of numbers and one of motes.

    """
    if isinstance(items, MoteList) and isinstance(removed, MoteList):
        _spend_work(len(items) + len(removed))
        slots = {mote.slot for mote in removed}
        return MoteList([mote for mote in items if mote.slot not in slots])
    if not isinstance(items, MoteList) and not isinstance(removed, MoteList):
        _spend_work(len(items) + len(removed))
        return [element for element in items if not _holds(removed, element)]
    message = "without takes two lists of numbers or two lists of motes"
    raise TypeError(message)


def tick() -> float:
    """Return the tick being computed, as a float like every number of the model API."""
    return float(_current().access.tick())


def count(kind: _KindMembers) -> float:
    """Return the number of living motes of a kind, as a float; not in a rule."""
    return float(_current().access.count(kind.name))


def total(field_ref: FieldRef) -> float:
    """Return the sum of a field over the living motes of a kind, in slot order; not in a rule."""
    return _current().access.total(field_ref.kind, field_ref.field)


def spawn(kind: AgentKind, fields: Mapping[str, float], at: Sequence[float] | ModelMote) -> None:
    """Create a free mote; in a synchronous rule it appears when the pass ends.

    `fields` are those that differ from the kind's initial values.

    `at` is one coordinate per dimension, or a patch for its centre.
    """
    frame = _current()
    point = frame.space.centre_of(at.slot) if isinstance(at, ModelMote) else list(at)
    frame.access.spawn(kind.name, point, dict(fields))


def position(*coordinates: float) -> list[float]:
    """Return a point from one coordinate per dimension."""
    return list(coordinates)


def transfer(field_ref: FieldRef, source: ModelMote, target: ModelMote, amount: float) -> None:
    """Ask to move some of a conserved field between two motes of the visited kind.

    Requests settle together when the pass ends.

    The amount is rounded down to the quantum and scaled down if the source cannot afford it.
    """
    _current().access.transfer(field_ref, source.slot, target.slot, amount)


def floor(x: float) -> float:
    """Return the greatest whole number not above a number, keeping the sign of a zero."""
    if not math.isfinite(x):
        return x
    result = float(math.floor(x))
    return math.copysign(0.0, x) if result == 0 else result


def ceil(x: float) -> float:
    """Return the least whole number not below a number, keeping the sign of a zero."""
    if not math.isfinite(x):
        return x
    result = float(math.ceil(x))
    return math.copysign(0.0, x) if result == 0 else result


def nearest(x: float) -> float:
    """Return the nearest whole number, halves rounding towards positive infinity.

    It is the engine's `js::round`: -0.25 gives -0 and 0.49999999999999994 gives 0.
    """
    if not math.isfinite(x) or x == 0:
        return x
    if -HALF <= x < 0:
        return -0.0
    below = math.floor(x)
    return float(below + 1 if x - below >= HALF else below)


def absolute(x: float) -> float:
    """Return the magnitude of a number."""
    return math.fabs(x)


def minimum(a: float, b: float) -> float:
    """Return the lesser of two numbers: NaN if either is NaN, and -0 below 0."""
    # Two numbers that differ are ordered by `<`, which is false for NaN,
    # so only equal numbers and NaN reach the checks below.
    if a < b:
        return a
    if b < a:
        return b
    if math.isnan(a) or math.isnan(b):
        return math.nan
    return a if math.copysign(1.0, a) < 0 else b


def maximum(a: float, b: float) -> float:
    """Return the greater of two numbers: NaN if either is NaN, and 0 above -0."""
    # Two numbers that differ are ordered by `>`, which is false for NaN,
    # so only equal numbers and NaN reach the checks below.
    if a > b:
        return a
    if b > a:
        return b
    if math.isnan(a) or math.isnan(b):
        return math.nan
    return b if math.copysign(1.0, a) < 0 else a


def divide(a: float, b: float) -> float:
    """Return `a / b` as IEEE division: infinity or NaN for a zero divisor, never an exception."""
    if b == 0:
        if a == 0 or math.isnan(a):
            return math.nan
        return math.copysign(math.inf, a) * math.copysign(1.0, b)
    return a / b


def sqrt(x: float) -> float:
    """Return the correctly rounded square root, NaN for a negative number."""
    return math.sqrt(x) if x >= 0 or math.isnan(x) else math.nan


def fmod(a: float, b: float) -> float:
    """Return the remainder of a division with the sign of the dividend, as C's `fmod`.

    NaN when the divisor is zero or the dividend is infinite.
    """
    if b == 0 or math.isinf(a) or math.isnan(a) or math.isnan(b):
        return math.nan
    return math.fmod(a, b)


def xor(a: float, b: float) -> float:
    """Return the exclusive or of two whole numbers as unsigned 32-bit integers.

    This is how the engine combines a seed with a salt.

    Raises:
        ValueError: For a number that is not whole.

    """
    return float((_whole("xor", a) & _UINT32_MASK) ^ (_whole("xor", b) & _UINT32_MASK))


hypot = _motes.hypot
sin = _motes.sin
cos = _motes.cos
power = _motes.power
exp = _motes.exp
log = _motes.log
INFINITY = math.inf
"""Positive infinity: negate it for negative infinity."""


def seed() -> float:
    """Return the seed of the world whose callback is running, as an unsigned 32-bit integer."""
    return float(_current().seed)


def value_noise(noise_seed: float, point: Sequence[float]) -> float:
    """Return smoothly interpolated value noise at a point, in [0, 1).

    The seed is a whole number, converted to 32 bits as a world's is.

    Raises:
        ValueError: For a seed that is not a whole number.

    """
    return _motes.value_noise(_whole("value_noise", noise_seed) & _UINT32_MASK, point)


def fractal_noise(noise_seed: float, point: Sequence[float], octaves: float) -> float:
    """Return octaves of value noise summed, at the engine's default lacunarity and gain.

    The seed is a whole number, converted to 32 bits as a world's is.

    Raises:
        ValueError: For a seed or a number of octaves that is not a whole number.
        ValueError: For a number of octaves the engine refuses.

    """
    return _motes.fractal_noise(
        _whole("fractal_noise", noise_seed) & _UINT32_MASK,
        point,
        _whole("fractal_noise", octaves),
    )


def coordinate(point: Sequence[float], axis: float) -> float:
    """Return one coordinate of a position.

    Raises:
        ValueError: For an axis that is not a whole number from 0 below the number of coordinates.

    """
    return point[_index("coordinate: the position", _COORDINATE, len(point), axis)]


def _checked_cell(cell: float, space: _Lattice | None = None) -> int:
    """Return a cell index as an int.

    The space is that of the tier the running callback acts in unless given.

    Raises:
        ValueError: Unless it is a whole number from 0 below the number of cells.

    """
    count = (_current().space if space is None else space).cell_count
    return _index("the space", _CELL, count, cell)


def cell_of(point: Sequence[float]) -> float:
    """Return the index of the cell of the space that contains a point.

    It names a cell for a model with no patches kind.

    Raises:
        ValueError: For a point outside a bounded space or of the wrong dimension.

    """
    cell = _current().space.cell_containing(point)
    if cell is None:
        message = f"the point ({', '.join(str(each) for each in point)}) is outside the space"
        raise ValueError(message)
    return float(cell)


def centre_of(cell: float) -> list[float]:
    """Return the position at the centre of a cell, one coordinate per axis."""
    return list(_current().space.centre_of(_checked_cell(cell)))


def neighbours_of(cell: float) -> list[float]:
    """Return the cells that neighbour a cell, in ascending order, as the engine lists them."""
    return [float(each) for each in _current().space.neighbours(_checked_cell(cell))]


def cells_within(cell: float, radius: float) -> list[float]:
    """Return the cells within some whole number of steps of a cell, the cell itself first."""
    rings = _whole("cells_within", radius)
    return [float(each) for each in _current().space.cells_within(_checked_cell(cell), rings)]


def _point_of(mote: ModelMote) -> tuple[float, float]:
    """Return the first two coordinates of a mote's position."""
    position = mote.position
    if len(position) < _TORUS_AXES:
        message = "a point of a torus has two coordinates, and the space has fewer axes"
        raise ValueError(message)
    return position[0], position[1]


def _flat(motes: Iterable[ModelMote]) -> list[float]:
    """Return the points of some motes as an x then a y for each, in order."""
    return [coordinate for mote in motes for coordinate in _point_of(mote)]


def mean_nearest_neighbour(motes: Iterable[ModelMote], size: float) -> float:
    """Return the mean over motes of the distance to the nearest other mote on a square torus.

    The distance is along the shortest way round a torus of side `size`, and the mean is 0 for
    fewer than two motes. The motes are summed in the order given, such as `kind.by_cell()`.
    """
    return _motes.mean_nearest_neighbour(_flat(motes), size)


def group_sizes(motes: Iterable[ModelMote], size: float, link: float) -> list[float]:
    """Return the sizes, largest first, of the groups of motes that lie within `link` of each other.

    Motes are linked directly or through others, on a square torus of side `size`.
    """
    return [float(each) for each in _motes.group_sizes(_flat(motes), size, link)]


def cell_index(mote: ModelMote) -> float:
    """Return the index of the cell a mote is in, in the space of its own tier.

    A patch's is its slot, and a free mote's the cell containing its position. Where several bodies
    of a star system share a place, each body has its own index and a free mote there is in the
    first of them.

    Raises:
        ValueError: For a free mote outside the space, or a patch in a slot with no cell.

    """
    return float(mote.__cell_index__())


def generated(
    chunk_size: int,
    generate: Callable[[ModelMote], float],
    exponent: int | None = None,
) -> _motes.Field:
    """Declare a generated field of a patch kind, computed from its cell when first needed.

    Its value in a cell is a pure function of the cell's position, the parameters and the seed.

    It may not read a field, draw, read the tick or write.

    A write to a generated field is kept as an edit that replaces the generated value for that cell.

    The edit is part of a snapshot, and the generated values are not.

    With an `exponent` the field is conserved, as `conserved` declares one: only `transfer` and a
    coupling's ledger move it, in multiples of two to that power.
    """

    def compute(cell: int, _space: _Lattice, _seed: int) -> float:
        frame = _current()
        if frame.generating is None:
            message = "a generated field is computed only by the engine"
            raise RuntimeError(message)
        return generate(ModelMote(frame.generating, cell))

    # The world's seed replaces this when the world is built: the declaration does not know it.
    return _motes.Field(
        "f64",
        0.0,
        quantum=None if exponent is None else _motes.exact_power_of_two(exponent),
        generator=_motes.Generator(0, chunk_size, compute),
    )


class Emission(TypedDict):
    """A signal to queue, by keyword.

    It travels on `channel`, `kind` is a whole number saying what it means, it leaves the cell
    `source` and arrives at the cell `target` on the tick `arrives`, and it carries `value`.
    """

    channel: float
    kind: float
    source: float
    target: float
    arrives: float
    value: float


def emit(**signal: Unpack[Emission]) -> None:
    """Queue a signal, which arrives at its target's cell on a later tick. Only in a rule."""
    _current().access.emit(
        _motes.Signal(
            int(signal["arrives"]),
            int(signal["source"]),
            int(signal["target"]),
            int(signal["channel"]),
            int(signal["kind"]),
            [signal["value"], 0.0, 0.0, 0.0],
        ),
    )


def received(channel: float) -> list[float]:
    """Return the values of the signals on a channel delivered to the visited mote's cell."""
    signals = _current().access.signals()
    _spend_work(len(signals))
    return [signal.payload[0] for signal in signals if signal.channel == channel]


def link_targets(channel: float) -> list[float]:
    """Return the cells the links of a channel lead to from the visited mote's cell."""
    found = _current().access.links(int(channel))
    _spend_work(len(found))
    return [float(link.target) for link in found]


def link_delays(channel: float) -> list[float]:
    """Return the delays in ticks of a channel's links from the visited mote's cell.

    They are in the order `link_targets` gives the cells.
    """
    found = _current().access.links(int(channel))
    _spend_work(len(found))
    return [float(link.delay) for link in found]


def light_delay(source: float, target: float) -> float:
    """Return the ticks light takes between two cells of the running tier's space.

    Between the middles of two segments of a topopolis, or between two bodies of a star system
    where they are on the running tick: at least 1 between two cells, 0 from a cell to itself.

    Raises:
        TypeError: In a space that is neither a topopolis nor a star system.

    """
    frame = _current()
    space = frame.space
    if isinstance(space, _motes.OrbitalSystemSpace):
        return float(
            space.light_delay_ticks(
                _checked_cell(source),
                _checked_cell(target),
                frame.access.tick(),
            ),
        )
    if isinstance(space, _motes.TopopolisSpace):
        return float(space.light_delay_ticks(_checked_cell(source), _checked_cell(target)))
    message = "light delay is of a topopolis or a star system"
    raise TypeError(message)


def orbit_position(cell: float) -> list[float]:
    """Return where a body of the running tier's star system is on the running tick.

    Raises:
        TypeError: In a space that is not a star system.

    """
    frame = _current()
    space = frame.space
    if not isinstance(space, _motes.OrbitalSystemSpace):
        message = "a body's orbit is of a star system"
        raise TypeError(message)
    return space.position_at_tick(_checked_cell(cell), frame.access.tick())


def woken(kind: _KindMembers) -> list[float]:
    """Return the cells of a kind's tier woken for the next tick, in ascending order.

    They are the cells an active rule visits besides their halo. Only in metrics.
    """
    cells = _current().access.woken(kind.name)
    _spend_work(len(cells))
    return [float(cell) for cell in cells]


def focus(region: float, centre: float, radius: float) -> None:
    """Add a focus region to the setup's tier: its cells within `radius` of `centre` stay woken."""
    _current().access.focus(int(region), int(centre), int(radius))


def watermark(kind: _KindMembers, cell: float, at: float) -> None:
    """Record the tick a coupling last synchronised a cell of a kind's tier. Only in a coupling."""
    _current().access.watermark(kind.name, int(cell), int(at))


# ----------------------------------------------------------------------------------------------
# Building a world
# ----------------------------------------------------------------------------------------------


def _number_for(what: str, given: SpaceSize, values: Values) -> float:
    value: float | str | None
    if callable(given):
        with _with_values(values):
            value = given()
    elif isinstance(given, Constant):
        with _with_values(values):
            value = given.value
    else:
        value = values.get(given.name) if isinstance(given, Parameter) else given
    if value is None or isinstance(value, str):
        message = f"{what} is not a number"
        raise ValueError(message)
    return value


def _resolved_range(
    what: str,
    bounds: tuple[LayerBound, LayerBound] | None,
    values: Values,
) -> tuple[float, float] | Literal["auto"]:
    """Return a layer's range with each end evaluated, "auto" when it declares none.

    Raises:
        ValueError: When an end is not a number or the low end is not below the high end.

    """
    if bounds is None:
        return "auto"
    low = _number_for(f"the low end of {what}", bounds[0], values)
    high = _number_for(f"the high end of {what}", bounds[1], values)
    if not low < high:
        message = f"the range of {what} has its low end {low} at or above its high end {high}"
        raise ValueError(message)
    return (low, high)


def _resolved_layers(layers: Sequence[_DeclaredLayer], values: Values) -> list[LayerSpec]:
    """Return the layers as a registered model lists them, each end of a range evaluated.

    Raises:
        ValueError: When an end is not a number or the low end is not below the high end.

    """
    return [
        {
            "kind": layer.kind,
            "field": layer.field,
            "label": layer.label,
            "palette": layer.palette,
            "range": _resolved_range(f"the {layer.label} layer", layer.bounds, values),
        }
        for layer in layers
    ]


def _whole_count(count: float, what: str) -> int:
    """Return a count as an int.

    Raises:
        ValueError: Unless it is a whole number of at least 0.

    """
    if not math.isfinite(count) or count != int(count) or count < 0:
        message = f"{what} is a whole number, not {count}"
        raise ValueError(message)
    return int(count)


def _whole_size(what: str, given: SpaceSize, values: Values) -> int:
    """Return a size a space declares as an int, evaluated for some values.

    One a constant gives is refused by the constant's name, since what is wrong is written there.

    Raises:
        ValueError: Unless it is a whole number of at least 1.

    """
    size = _number_for(what, given, values)
    if not math.isfinite(size) or size != int(size) or size < 1:
        rule = f"{what} is a whole number of at least 1"
        if isinstance(given, Constant):
            message = f"{rule}, and the constant {given.name} is {size}"
        else:
            message = f"{rule}, not {size}"
        raise ValueError(message)
    return int(size)


def _check_value(declaration: _Declaration, name: str, spec: ParameterSpec, value: object) -> None:
    prefix = f"{declaration.id}.{name}"
    if spec["kind"] == "choice":
        if value not in spec["choices"]:
            message = f"{prefix}: {value} is not one of the choices"
            raise ValueError(message)
        return
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        message = f"{prefix}: a number is required"
        raise ValueError(message)
    if spec["kind"] == "integer" and value != int(value):
        message = f"{prefix}: an integer is required"
        raise ValueError(message)
    if value < spec["min"] or value > spec["max"]:
        message = f"{prefix}: {value} is outside [{spec['min']}, {spec['max']}]"
        raise ValueError(message)


def _resolve_values(declaration: _Declaration, chosen: Mapping[str, ParameterValue]) -> Values:
    values: Values = {}
    for name, spec in declaration.parameters.items():
        value = chosen.get(name, declaration.defaults.get(name))
        if value is None:
            message = f"{declaration.id}.{name} has no default and no chosen value"
            raise ValueError(message)
        _check_value(declaration, name, spec, value)
        values[name] = value if isinstance(value, str) else float(value)
    unknown = next((name for name in chosen if name not in declaration.parameters), None)
    if unknown is not None:
        message = f"{declaration.id} has no parameter {unknown}"
        raise ValueError(message)
    return values


# The engine's kind of each body of a star system, by the name the document gives it.
_BODY_KINDS = {
    "star": _motes.OrbitalBodyKind.Star,
    "rocky": _motes.OrbitalBodyKind.Rocky,
    "rockyDead": _motes.OrbitalBodyKind.RockyDead,
    "rockyMined": _motes.OrbitalBodyKind.RockyMined,
    "gasGiant": _motes.OrbitalBodyKind.GasGiant,
    "topopolisSector": _motes.OrbitalBodyKind.TopopolisSector,
    "spaceDock": _motes.OrbitalBodyKind.SpaceDock,
}


def _tier_spaces(declaration: _Declaration, values: Values, seed: int) -> list[_Lattice]:
    """Return the space of every tier, a ring system's built after its ring's."""
    built: dict[int, _Lattice] = {}
    order = sorted(
        range(len(declaration.tiers)),
        key=lambda index: isinstance(declaration.tiers[index].space, _RingSystem),
    )
    for index in order:
        built[index] = _lattice_of(
            declaration,
            declaration.tiers[index].space,
            values,
            seed,
            built,
        )
    return [built[index] for index in range(len(declaration.tiers))]


def _wrap_for(values: Values, *, wrap: bool | Callable[[], bool]) -> bool:
    """Return whether a declared space wraps, calling a function of the parameters for it."""
    if callable(wrap):
        with _with_values(values):
            return wrap()
    return wrap


def _continuous_of(given: _Continuous, values: Values) -> _motes.ContinuousSpace:
    """Return the continuous space a declaration gives for some values."""
    dimensions = _whole_size("the dimensions of the continuous space", given.dimensions, values)
    extent = _number_for("the extent of the continuous space", given.extent, values)
    bin_size = _number_for("the bin of the continuous space", given.bin_size, values)
    wrapped = _wrap_for(values, wrap=given.wrap)
    axes = [_motes.ContinuousAxis(extent, wrap=wrapped)] * dimensions
    return _motes.ContinuousSpace(axes, bin_size)


def _hex_of(given: _Hex, values: Values) -> _motes.HexLattice:
    """Return the hexagonal lattice a declaration gives for some values."""
    columns = _whole_size("the columns of the hexagonal lattice", given.columns, values)
    rows = _whole_size("the rows of the hexagonal lattice", given.rows, values)
    wrapped = _wrap_for(values, wrap=given.wrap)
    return _motes.HexLattice(columns, rows, wrap_q=wrapped, wrap_r=wrapped)


def _topopolis_of(given: _Topopolis, values: Values) -> _motes.TopopolisSpace:
    """Return the topopolis a declaration gives for some values."""
    counts = {
        what: _whole_size(f"the {what} of the topopolis", size, values)
        for what, size in (
            ("segments", given.segments),
            ("axial cells", given.axial),
            ("circumferential cells", given.circumferential),
            ("shells", given.shells),
        )
    }
    # The spec's other members default to the engine's canonical geometry.
    spec = _motes.TopopolisSpec(
        segments=counts["segments"],
        axial_cells=counts["axial cells"],
        circumferential_cells=counts["circumferential cells"],
        radial_shells=counts["shells"],
    )
    return _motes.TopopolisSpace(spec)


def _ring_system_of(
    given: _RingSystem,
    built: Mapping[int, _Lattice],
) -> _motes.OrbitalSystemSpace:
    """Return the star system around the ring another tier built.

    Raises:
        TypeError: When the ring's tier is not a topopolis.

    """
    ring = built.get(given.ring)
    if not isinstance(ring, _motes.TopopolisSpace):
        message = f"the ring of {given.star} is not a topopolis"
        raise TypeError(message)
    planets = [
        _motes.OrbitalBodySpec(
            body["name"],
            _BODY_KINDS[body["kind"]],
            body["au"],
            body["angle"],
            body["speed"],
        )
        for body in given.bodies
    ]
    return _motes.OrbitalSystemSpace.around_ring(
        given.star,
        planets,
        ring,
        given.sectors,
        given.spin,
    )


def _small_world_of(given: _SmallWorld, values: Values, seed: int) -> _motes.SmallWorld:
    """Return the small-world network a declaration gives for some values and a world's seed."""
    count = {
        what: _number_for(f"the {what} of the network", size, values)
        for what, size in (
            ("nodes", given.nodes),
            ("reach", given.reach),
            ("rewiring", given.rewiring),
        )
    }
    return _motes.SmallWorld(
        _whole_count(count["nodes"], "the nodes of the network"),
        _whole_count(count["reach"], "the reach of the network"),
        count["rewiring"],
        (seed ^ given.salt) & _UINT32_MASK,
    )


def _cubic_of(given: _Space, values: Values) -> _motes.CubicLattice:
    """Return the cubic lattice a declaration gives for some values.

    Raises:
        ValueError: When the neighbourhood is neither moore nor von-neumann.

    """
    sizes = [_whole_size("a size of the space", size, values) for size in given.sizes]
    neighbourhood = (
        values.get(given.neighbourhood.name)
        if isinstance(given.neighbourhood, Parameter)
        else given.neighbourhood
    )
    if neighbourhood not in {"moore", "von-neumann"}:
        message = "the neighbourhood is neither moore nor von-neumann"
        raise ValueError(message)
    wrap = _wrap_for(values, wrap=given.wrap)
    axes = [_motes.Axis(size, wrap=wrap) for size in sizes]
    return _motes.CubicLattice(axes, str(neighbourhood))


def _lattice_of(
    declaration: _Declaration,
    given: _DeclaredSpace | None,
    values: Values,
    seed: int,
    built: Mapping[int, _Lattice],
) -> _Lattice:
    if given is None:
        message = f"{declaration.id} has no space: declare one with torus, bounded or space"
        raise RuntimeError(message)
    if isinstance(given, _Space):
        space: _Lattice = _cubic_of(given, values)
    elif isinstance(given, _Topopolis):
        space = _topopolis_of(given, values)
    elif isinstance(given, _RingSystem):
        space = _ring_system_of(given, built)
    elif isinstance(given, _Continuous):
        space = _continuous_of(given, values)
    elif isinstance(given, _Hex):
        space = _hex_of(given, values)
    elif isinstance(given, _Sphere):
        frequency = _whole_size("the frequency of the sphere", given.frequency, values)
        space = _motes.GeodesicSphere(frequency)
    else:
        space = _small_world_of(given, values, seed)
    return space


def _generated_fields(kind: _Kind, frame: _Frame, seed: int) -> dict[str, _motes.Field]:
    """Return a kind's fields, each generator given the world's seed and run in its own frame."""

    def given(field: _motes.Field) -> _motes.Field:
        generator = field.generator
        if generator is None:
            return field
        compute = generator.generate

        def generate(cell: int, space: _Lattice, _seed: int) -> float:
            frame.work.reset()
            with _in_frame(replace(frame, generating=kind.name)):
                return compute(cell, space, seed)

        return _motes.Field(
            field.type,
            field.initial,
            quantum=field.quantum,
            generator=_motes.Generator(seed, generator.chunk_size, generate),
        )

    return {name: given(field) for name, field in kind.fields.items()}


def _ledger_quantum(declaration: _Declaration, parent: FieldRef, child: FieldRef) -> float:
    """Return the quantum a ledger keeps: the one both of its conserved fields have.

    Raises:
        ValueError: Unless both fields are conserved with one quantum.

    """
    high = _kind_of(declaration, parent.kind).fields[parent.field].quantum
    low = _kind_of(declaration, child.kind).fields[child.field].quantum
    if high is None or high != low:
        message = (
            "a ledger joins conserved fields of one quantum, not "
            f"{parent.kind}.{parent.field} and {child.kind}.{child.field}"
        )
        raise ValueError(message)
    return high


def _sparse_chunk_size(kind: _Kind) -> int | None:
    if not kind.anchored or not kind.fields:
        return None
    specs = list(kind.fields.values())
    first = specs[0].generator
    if first is None:
        return None
    chunk_size = first.chunk_size
    return (
        chunk_size
        if all(s.generator is not None and s.generator.chunk_size == chunk_size for s in specs)
        else None
    )


def _agent_layer_for(layer: _DeclaredAgentLayer, values: Values) -> AgentLayerSpec:
    """Return an agent layer with each end of the ranges of its colour and its size evaluated.

    Raises:
        ValueError: When an end is not a number or a low end is not below its high end.

    """
    spec = layer.spec.copy()
    label = spec["label"]
    colour = spec["colour"]
    if colour["by"] == "field":
        spec["colour"] = {
            **colour,
            "range": _resolved_range(
                f"the colour of the {label} layer", layer.colour_bounds, values
            ),
        }
    if "size" in spec:
        spec["size"] = {
            "field": spec["size"]["field"],
            "range": _resolved_range(f"the size of the {label} layer", layer.size_bounds, values),
        }
    return spec


def _resolved_agent_layers(declaration: _Declaration, values: Values) -> list[AgentLayerSpec]:
    """Return the agent layers a declaration describes, for some values.

    They are those declared, then one for each free kind no layer of either sort draws, named for
    the kind and in the first class no other agent layer has, so every mote of a world is seen.
    """
    declared = [_agent_layer_for(layer, values) for layer in declaration.agent_layers]
    drawn = {layer["kind"] for layer in declared} | {layer.kind for layer in declaration.layers}
    undrawn = [
        kind.name
        for kind in declaration.kinds.values()
        if not kind.anchored and kind.name not in drawn
    ]
    colours = [layer["colour"] for layer in declared]
    taken = {colour["class"] for colour in colours if colour["by"] == "class"}
    # As many classes as there are layers always leave one for each undrawn kind.
    free = [index for index in range(len(declared) + len(undrawn)) if index not in taken]
    implied: list[AgentLayerSpec] = [
        {"kind": name, "label": name, "colour": {"by": "class", "class": index}}
        for name, index in zip(undrawn, free, strict=False)
    ]
    return declared + implied


def _primary_tier(declaration: _Declaration) -> int:
    """Return the tier a world's view is of.

    It is the ring its projection declares, else the tier of the kind its first layer draws, else
    the first tier. A star system is drawn about its ring, so its ring stands for it.
    """
    if declaration.projection is not None:
        return declaration.projection.ring
    tier = _kind_of(declaration, declaration.layers[0].kind).tier if declaration.layers else 0
    ring = _ring_of(declaration, tier)
    return tier if ring is None else ring


def _drawn_tier(declaration: _Declaration, kind: str) -> int:
    """Return the tier a layer of a kind is drawn on.

    It is the kind's own, except that the window of a ring is drawn as the segments of the ring it
    simulates.
    """
    tier = _kind_of(declaration, kind).tier
    projection = declaration.projection
    window = None if projection is None else projection.window
    if projection is None or window is None or window.tier != tier:
        return tier
    return projection.ring


def _drawn_tiers(declaration: _Declaration) -> list[int]:
    """Return every tier a world is drawn on: the primary one, then the others as declared.

    They are the tiers that hold a kind, the window of a ring counted as the ring.
    """
    held = sorted({_drawn_tier(declaration, kind) for kind in declaration.kinds})
    primary = _primary_tier(declaration)
    return [
        *(tier for tier in held if tier == primary),
        *(tier for tier in held if tier != primary),
    ]


def _ring_of(declaration: _Declaration, tier: int) -> int | None:
    """Return the ring a tier's orbital frame is about.

    It is the tier itself when it is a topopolis, the ring a star system lies around, and None for
    a tier of any other space.
    """
    space = declaration.tiers[tier].space
    if isinstance(space, _RingSystem):
        return space.ring
    return tier if isinstance(space, _Topopolis) else None


def _system_tier(declaration: _Declaration, ring: int) -> int | None:
    """Return the tier whose bodies a ring's orbital frame shows.

    It is the star system around the ring, and None when the ring lies in no star system.
    """
    return next(
        (
            index
            for index, tier in enumerate(declaration.tiers)
            if isinstance(tier.space, _RingSystem) and tier.space.ring == ring
        ),
        None,
    )


def _agents_of(
    store: _TierStore,
    layer: AgentLayerSpec,
    slots: list[int],
    place: Callable[[Sequence[float]], Sequence[float]] = lambda position: position,
    turn: Callable[[Sequence[float]], Sequence[float]] = lambda heading: heading,
) -> AgentData:
    """Return the motes of an agent layer in some slots.

    `place` and `turn` take a position and a heading into the grid the motes are drawn in.
    """
    kind = layer["kind"]
    colour = layer["colour"]
    size = layer.get("size")

    def read(name: str) -> list[float]:
        return [store.read(kind, slot, name) for slot in slots]

    return {
        "slots": slots,
        "positions": [
            coordinate for slot in slots for coordinate in place(store.position_of(kind, slot))
        ],
        "colour": read(colour["field"]) if colour["by"] == "field" else [],
        "size": read(size["field"]) if size is not None else [],
        "heading": [
            component
            for slot in slots
            for component in turn(
                [store.read(kind, slot, name) for name in layer.get("heading", [])],
            )
        ],
    }


class _RingView:
    """The views of a topopolis ring, read from its model's tiers inside a reading frame."""

    def __init__(
        self,
        source: _ViewSource,
        index: int,
        system: int | None,
    ) -> None:
        """View the ring of tier `index`, among the bodies of the star system of tier `system`."""
        declaration = source.declaration
        spaces = source.spaces
        ring = spaces[index]
        if not isinstance(ring, _motes.TopopolisSpace):
            message = f"the ring of {declaration.id} is not a topopolis"
            raise TypeError(message)
        self._declaration = declaration
        self._agent_layers = source.agent_layers
        self._stores = source.stores
        self._index = index
        self._ring = ring
        # A ring other than the one the projection names is drawn as if there were no projection.
        declared = declaration.projection
        projection = declared if declared is not None and declared.ring == index else None
        self._options: ProjectionOptions = {} if projection is None else projection.options
        self._declared = None if projection is None else projection.window
        self._window_index = index if self._declared is None else self._declared.tier
        window = spaces[self._window_index]
        if not isinstance(window, _motes.TopopolisSpace):
            message = f"the window of {declaration.id} is not a topopolis"
            raise TypeError(message)
        self._window = window
        around = None if system is None else spaces[system]
        self._system = (
            (system, around)
            if system is not None and isinstance(around, _motes.OrbitalSystemSpace)
            else None
        )

    def orbital_frame(self) -> OrbitalFrame:
        """Return the ring and the bodies around it, with the readings the projection declares."""
        ring = self._stores[self._index]
        request: dict[str, object] = {
            "tick": ring.tick,
            "woken": ring.woken_cells(),
            "signals": [],
        }
        if self._declared is not None:
            middle = self._window.spec.segments // 2
            request["focusSegment"] = _whole_place(self._declared.segment(float(middle)))
        focus = self._options.get("focus")
        if focus is not None:
            request["focusParameter"] = focus.name
        if self._system is None:
            alone = self._ring.orbital_frame(request)
            alone["agents"] = [_agents_of(ring, layer, []) for layer in self._agent_layers]
            return alone
        tier, space = self._system
        store = self._stores[tier]
        request["signals"] = [
            {
                "channel": signal.channel,
                "intensity": signal.payload[0],
                "source": signal.source,
                "target": signal.target,
            }
            for signal in store.pending_signals()
        ]
        frame = self._ring.orbital_frame(request, space)
        frame["agents"] = [
            _agents_of(
                store,
                layer,
                store.slots(layer["kind"])
                if _kind_of(self._declaration, layer["kind"]).tier == tier
                else [],
            )
            for layer in self._agent_layers
        ]
        for body in frame["bodies"]:
            self._read_body(store, body)
        return frame

    def _read_body(self, store: _TierStore, body: OrbitalBodySnapshot) -> None:
        temperature = self._options.get("temperature")
        alert = self._options.get("alert")
        population = self._options.get("population")
        cell = body["id"]
        if temperature is not None:
            body["tempK"] = store.read(temperature.kind, cell, temperature.field)
        if alert is not None:
            body["alert"] = store.read(alert.kind, cell, alert.field)
        if population is not None:
            body["population"] = store.read(population.kind, cell, population.field)

    def _local_of(self, segment: int) -> int | None:
        """Return the window's segment that simulates a segment of the ring, if one does."""
        segments = self._ring.spec.segments
        if not 0 <= segment < segments:
            message = f"segment {segment} out of range 0..{segments}"
            raise ValueError(message)
        declared = self._declared
        if declared is None:
            return segment
        return next(
            (
                local
                for local in range(self._window.spec.segments)
                if declared.segment(float(local)) == segment
            ),
            None,
        )

    def _layer_kind(self, layer: str, named: str | None) -> _Kind:
        """Return the kind named, else the first patch kind with the field, the window's first."""
        kinds = self._declaration.kinds.values()
        candidates = (
            [
                kind
                for tier in dict.fromkeys((self._window_index, self._index))
                for kind in kinds
                if kind.anchored and kind.tier == tier
            ]
            if named is None
            else [_kind_of(self._declaration, named)]
        )
        found = next((kind for kind in candidates if layer in kind.fields), None)
        if found is None:
            message = f"{' and '.join(kind.name for kind in candidates)} has no field {layer}"
            raise ValueError(message)
        return found

    def _ring_cell(self, segment: int, cell: int) -> int:
        """Return the ring's cell that a cell of the window's grid lies in, in a segment."""
        at = self._window.decode(cell)
        fine = self._window.spec
        coarse = self._ring.spec
        return self._ring.cell_id(
            _motes.TopopolisCoord(
                segment,
                at.axial * coarse.axial_cells // fine.axial_cells,
                at.circ * coarse.circumferential_cells // fine.circumferential_cells,
                at.shell * coarse.radial_shells // fine.radial_shells,
            ),
        )

    def _reader(
        self,
        segment: int,
        local: int | None,
        layer: str | None,
        named: str | None,
    ) -> Callable[[int], float]:
        """Return what reads a field at a cell of a segment; with no layer no cell has a value.

        A layer of a kind neither the window nor the ring holds has no value there, nor has a window
        field that says nothing of a segment outside the window.
        """
        if layer is None:
            return lambda _cell: math.nan
        kind = self._layer_kind(layer, named)
        if not kind.anchored:
            return self._mean_over(kind, segment, local, layer)
        if kind.tier == self._window_index:
            if local is not None:
                store = self._stores[self._window_index]
                first = local * self._window.segment_stride
                return lambda cell: store.read(kind.name, first + cell, layer)
            report = self._elsewhere(FieldRef(kind.name, layer))
            if report is not None:
                return self._reporting(segment, report)
        elif kind.tier == self._index:
            ring = self._stores[self._index]
            return lambda cell: ring.read(kind.name, self._ring_cell(segment, cell), layer)
        return lambda _cell: math.nan

    def _mean_over(
        self,
        kind: _Kind,
        segment: int,
        local: int | None,
        field: str,
    ) -> Callable[[int], float]:
        """Return what reads a field of a free kind at a cell of a segment.

        It is the mean over the motes whose own cells the cell shows, and nothing where there are
        none, as on any other space.
        """
        store = self._stores[kind.tier]
        inside = kind.tier == self._window_index
        space = self._window if inside else self._ring
        own = local if inside else segment if kind.tier == self._index else None
        standing: list[tuple[_motes.TopopolisCoord, float]] = []
        for slot in [] if own is None else _slots_in(store, kind.name, space, own):
            cell = space.cell_containing(store.position_of(kind.name, slot))
            if cell is not None:
                standing.append((space.decode(cell), store.read(kind.name, slot, field)))

        def read(cell: int) -> float:
            shown = self._window.decode(cell)
            total, count = 0.0, 0
            # Added one by one, as TypeScript does, where `sum` would round otherwise.
            for at, value in standing:
                if _overlaps(shown, self._window, at, space):
                    total += value
                    count += 1
            return total / count if count else math.nan

        return read

    def _elsewhere(
        self,
        wanted: FieldRef,
    ) -> Callable[[float, float, float, float], float] | None:
        """Return what gives a field of the window at a cell outside it, when something does."""
        listed = [] if self._declared is None else self._declared.elsewhere
        return next((report for given, report in listed if given == wanted), None)

    def _reporting(
        self,
        segment: int,
        report: Callable[[float, float, float, float], float],
    ) -> Callable[[int], float]:
        def read(cell: int) -> float:
            at = self._window.decode(cell)
            return report(float(segment), float(at.axial), float(at.circ), float(at.shell))

        return read

    def inspect(self, segment: int, layer: str, cell: int, named: str | None) -> float:
        """Return the value of a field at a cell of a segment."""
        local = self._local_of(segment)
        if not 0 <= cell < self._window.segment_stride:
            message = f"local interior cell {cell} out of range"
            raise ValueError(message)
        return float(self._reader(segment, local, layer, named)(cell))

    def segment_frame(self, segment: int, layer: str | None, named: str | None) -> SegmentFrame:
        """Return a segment: the value of a field at each cell, if one is named, and its motes."""
        local = self._local_of(segment)
        read = self._reader(segment, local, layer, named)
        values = [float(read(cell)) for cell in range(self._window.segment_stride)]
        shown = [value for value in values if not math.isnan(value)]
        low = min(shown, default=math.inf)
        high = max(shown, default=-math.inf)
        finite = len(shown) == len(values) and math.isfinite(low) and math.isfinite(high)
        spec = self._ring.spec
        strand_segments = max(1, spec.segments // spec.strands)
        window = self._window.spec
        frame: SegmentFrame = {
            "tick": self._stores[self._index].tick,
            "segment": segment,
            "strand": min(spec.strands - 1, segment // strand_segments),
            "axialCells": window.axial_cells,
            "circCells": window.circumferential_cells,
            "radialShells": window.radial_shells,
            "values": values,
            "min": low if finite else 0.0,
            "max": high if finite else 1.0,
            "isFocused": local is not None,
            "agents": [self._agents_in(layer, segment, local) for layer in self._agent_layers],
        }
        day = self._options.get("day")
        climate = self._options.get("climate")
        template = self._options.get("template")
        if day is not None:
            frame["dayPhase"] = float(day(float(segment)))
        if climate is not None:
            frame["climateZone"] = _whole_place(climate(float(segment)))
        if template is not None:
            frame["templateId"] = _whole_place(template(float(segment)))
        return frame

    def segment_strokes(self, segment: int) -> list[SegmentStrokes]:
        """Return the window's drawing, in a segment it simulates, and the ring's own."""
        local = self._local_of(segment)
        shown = [(self._index, self._ring, segment)]
        if local is not None and self._window_index != self._index:
            shown.insert(0, (self._window_index, self._window, local))
        return [
            {
                "axialCells": space.spec.axial_cells,
                "circCells": space.spec.circumferential_cells,
                "segment": own,
                "segments": space.spec.segments,
                "strokes": self._stores[tier].strokes(),
            }
            for tier, space, own in shown
        ]

    def _agents_in(self, layer: AgentLayerSpec, segment: int, local: int | None) -> AgentData:
        """Return the motes of an agent layer inside a segment.

        They are those of the window, in a segment it simulates, and those of the ring itself.
        """
        tier = _kind_of(self._declaration, layer["kind"]).tier
        store = self._stores[self._window_index]
        if tier == self._window_index:
            within = [] if local is None else _slots_in(store, layer["kind"], self._window, local)
            return _agents_of(store, layer, within)
        if tier != self._index:
            return _agents_of(store, layer, [])
        store = self._stores[self._index]
        return _agents_of(
            store,
            layer,
            _slots_in(store, layer["kind"], self._ring, segment),
            self._regridded,
            self._stretched,
        )

    def _regridded(self, position: Sequence[float]) -> list[float]:
        """Return where a mote of the ring is drawn in the window's grid of a segment.

        It is at the same share of the way along and around the segment, on the lowest shell of the
        window that its own shell covers, along the segment from its own start.
        """
        fine, coarse = self._window.spec, self._ring.spec
        along, around, up = position

        def scaled(value: float, cells: int, drawn: int) -> float:
            place = math.fmod(math.fmod(value + _CELL_REACH, cells) + cells, cells)
            return place * drawn / cells - _CELL_REACH

        return [
            scaled(along, coarse.axial_cells, fine.axial_cells),
            scaled(around, coarse.circumferential_cells, fine.circumferential_cells),
            float(math.floor(up + _CELL_REACH) * fine.radial_shells // coarse.radial_shells),
        ]

    def _stretched(self, heading: Sequence[float]) -> list[float]:
        """Return a heading of a mote of the ring in cells of the window's grid of a segment."""
        fine, coarse = self._window.spec, self._ring.spec
        ratios = (
            fine.axial_cells / coarse.axial_cells,
            fine.circumferential_cells / coarse.circumferential_cells,
            fine.radial_shells / coarse.radial_shells,
        )
        return [component * ratios[axis] for axis, component in enumerate(heading)]


def _overlaps(
    cell: _motes.TopopolisCoord,
    grid: _motes.TopopolisSpace,
    other: _motes.TopopolisCoord,
    other_grid: _motes.TopopolisSpace,
) -> bool:
    """Return whether cells of two grids of a segment have any of the segment in common."""

    def meets(first: int, cells: int, second: int, others: int) -> bool:
        return first * others < (second + 1) * cells and second * cells < (first + 1) * others

    fine, coarse = grid.spec, other_grid.spec
    return (
        meets(cell.axial, fine.axial_cells, other.axial, coarse.axial_cells)
        and meets(
            cell.circ,
            fine.circumferential_cells,
            other.circ,
            coarse.circumferential_cells,
        )
        and meets(cell.shell, fine.radial_shells, other.shell, coarse.radial_shells)
    )


def _slots_in(
    store: _TierStore,
    kind: str,
    space: _motes.TopopolisSpace,
    segment: int,
) -> list[int]:
    """Return the motes of a kind in one segment of the ring its tier's space is."""
    found: list[int] = []
    for slot in store.slots(kind):
        cell = space.cell_containing(store.position_of(kind, slot))
        if cell is not None and cell // space.segment_stride == segment:
            found.append(slot)
    return found


def _whole_place(value: float) -> int:
    """Return what a projection's reporter gives as the whole number it stands for.

    Raises:
        ValueError: When it is not a whole number from 0.

    """
    if not (math.isfinite(value) and value == math.floor(value) and value >= 0):
        message = f"a projection's segment, climate or template is a whole number, not {value}"
        raise ValueError(message)
    return int(value)


class SegmentStrokes(TypedDict):
    """The drawing of a tier that a topopolis segment shows, with the cells its strokes are in.

    `segment` is which of the tier's `segments` is shown, of `axialCells` along the ring and
    `circCells` around it. `strokes` is every stroke the tier holds, in the order drawn, those of
    its other segments included. A point is its place along the whole ring, around it and its shell,
    each cell centred on its index, and a stroke over a seam of the ring is one stroke between the
    cells on either side.
    """

    axialCells: int
    circCells: int
    segment: int
    segments: int
    strokes: list[_motes.Stroke]


@dataclass(frozen=True)
class _ViewSource:
    """What the view of a tier reads of its world."""

    declaration: _Declaration
    # The agent layers, the ends of their ranges evaluated for the world.
    agent_layers: Sequence[AgentLayerSpec]
    spaces: Sequence[_Lattice]
    # Each tier's store.
    stores: Sequence[_TierStore]
    # Describes a tier's space.
    describe: Callable[[int], SpaceDescription]
    # Runs a reader where metrics read the world, with a work budget of its own.
    reading: Callable[[], AbstractContextManager[None]]
    # Raises once the world is closed.
    live: Callable[[], object]
    # The view of a tier.
    view: Callable[[int], TierView]


class TierView:
    """A tier of a model's world as a renderer draws it, which `Simulation.tier_view` gives.

    Layers drawn on one tier share one object, so two are drawn on the same space exactly when
    their views are the same object.
    """

    def __init__(self, source: _ViewSource, tier: int, layers: Sequence[LayerSpec]) -> None:
        """View a tier, with the layers drawn on it."""
        self._source = source
        self._tier = tier
        self._layers = layers
        self._about = _ring_of(source.declaration, tier)
        self._orbit = (
            None
            if self._about is None
            else _RingView(
                source,
                self._about,
                _system_tier(source.declaration, tier) if self._about == tier else tier,
            )
        )
        # Only a ring has segments: a star system's orbital frame is about the ring it holds.
        self._segments = self._orbit if self._about == tier else None

    @property
    def layers(self) -> list[LayerSpec]:
        """The layers drawn on the tier."""
        return [layer.copy() for layer in self._layers]

    @property
    def name(self) -> str | None:
        """The tier's name in its model, or None for a model of one world."""
        return self._source.declaration.tiers[self._tier].name

    @property
    def ring(self) -> TierView | None:
        """The tier of the topopolis ring the orbital frame is about.

        It is the view itself for a ring, the ring it lies around for a star system, and None for
        any other space.
        """
        return None if self._about is None else self._source.view(self._about)

    def space(self) -> SpaceDescription:
        """Describe the tier's space, as `Simulation.tier_space` does."""
        return self._source.describe(self._tier)

    def orbital_frame(self) -> OrbitalFrame | None:
        """Return the ring and the bodies around it now, or None for a tier of another space."""
        if self._orbit is None:
            return None
        with self._source.reading():
            return self._orbit.orbital_frame()

    def segment_frame(
        self,
        segment: int,
        layer: str | None = None,
        kind: str | None = None,
    ) -> SegmentFrame | None:
        """Return a segment of the ring drawn by a field, or None for a tier that is no ring.

        The field is the one `layer` names, of `kind` or else of the finest patch kind with it.
        With no layer every cell's value is NaN, which is how a model without a layer is drawn.

        Raises:
            ValueError: For a segment outside the ring, or a field no such kind has.

        """
        if self._segments is None:
            return None
        with self._source.reading():
            return self._segments.segment_frame(segment, layer, kind)

    def segment_strokes(self, segment: int) -> list[SegmentStrokes]:
        """Return the drawings a segment of the ring shows, each in its own tier's cells.

        They are that of the window that simulates the segment, when one does, then that of the ring
        itself, and none for a tier that is no ring.

        Raises:
            ValueError: For a segment outside the ring.

        """
        if self._segments is None:
            return []
        with self._source.reading():
            return self._segments.segment_strokes(segment)

    def inspect_segment_cell(
        self,
        segment: int,
        layer: str,
        cell: int,
        kind: str | None = None,
    ) -> float:
        """Return the value `segment_frame` draws at one cell of a segment.

        Raises:
            ValueError: For a tier that is no ring, a segment outside it, a cell outside the
                segment, or a field no such kind has.

        """
        if self._segments is None:
            message = "model does not support segment inspection"
            raise ValueError(message)
        with self._source.reading():
            return self._segments.inspect(segment, layer, cell, kind)

    def cell_containing(self, point: Sequence[float]) -> int | None:
        """Return the cell of the space containing a point, or None outside a bounded space."""
        return self._source.spaces[self._tier].cell_containing(point)

    def centre_of(self, cell: int) -> list[float]:
        """Return the centre of a cell of the space."""
        return self._source.spaces[self._tier].centre_of(cell)

    def strokes(self) -> list[_motes.Stroke]:
        """Return the drawing of the tier: every stroke drawn and not cleared, in that order."""
        self._source.live()
        return self._source.stores[self._tier].strokes()


class Simulation:
    """A model's world, with the surface of a registered model's `motes.ModelWorld`.

    Layers and agent layers are plain data; `layer` and `agents` read the living motes they draw.
    Its space is its primary tier's; `tier_view` gives the tier a layer is drawn on.
    """

    def __init__(
        self,
        declaration: _Declaration,
        seed: int,
        chosen: Mapping[str, ParameterValue],
    ) -> None:
        """Build the world of a declaration at tick 0: one world, or an atlas of its tiers."""
        self._declaration = declaration
        self._values = _resolve_values(declaration, chosen)
        self._layers = _resolved_layers(declaration.layers, self._values)
        self._agent_layers = _resolved_agent_layers(declaration, self._values)
        self._seed = seed & _UINT32_MASK
        self._spaces = _tier_spaces(declaration, self._values, self._seed)
        rules = _RuleAccess()
        self._work = _Work()
        specs = [
            self._tier_spec(index, tier, rules) for index, tier in enumerate(declaration.tiers)
        ]
        self._closed = False
        self._engine: _motes.World | _motes.Atlas
        if len(specs) == 1 and not declaration.couplings:
            self._engine = _motes.World(specs[0])
            stores: list[_TierStore] = [self._engine]
        else:
            self._engine = _motes.Atlas(
                _motes.AtlasSpec(
                    specs,
                    [self._coupling(coupling) for coupling in declaration.couplings],
                ),
            )
            stores = [self._engine.tier(index) for index in range(len(specs))]
        self._stores = stores
        for index, tier in enumerate(declaration.tiers):
            if tier.setup is None:
                continue
            salt, run = tier.setup
            stream = _motes.Rng((self._seed ^ salt) & _UINT32_MASK)
            self._work.reset()
            with _in_frame(
                self._frame_of(index, _WorldAccess(declaration, stores, stream, index)),
            ):
                run()
        self._read = self._frame_of(0, _WorldAccess(declaration, stores, None, None))
        self._views: dict[int, TierView] = {}
        self._primary = self._view(_primary_tier(declaration))

    def _view(self, tier: int) -> TierView:
        """Return the view of a tier, the same object each time."""
        known = self._views.get(tier)
        if known is not None:
            return known
        view = TierView(
            _ViewSource(
                declaration=self._declaration,
                agent_layers=self._agent_layers,
                spaces=self._spaces,
                stores=self._stores,
                describe=self.tier_space,
                reading=self._reading,
                live=self._live,
                view=self._view,
            ),
            tier,
            [
                layer
                for layer in self._layers
                if _drawn_tier(self._declaration, layer["kind"]) == tier
            ],
        )
        self._views[tier] = view
        return view

    def _frame_of(self, tier: int, access: _Access) -> _Frame:
        return _Frame(
            self._declaration,
            self._values,
            self._spaces[tier],
            access,
            self._seed,
            self._work,
            self._spaces,
        )

    def _tier_spec(self, index: int, tier: _Tier, rules: _RuleAccess) -> _motes.WorldSpec:
        generating = replace(self._frame_of(index, _GeneratorAccess()), work=_Work())
        kinds = [
            _motes.Kind(
                kind.name,
                anchored=kind.anchored,
                chunk_size=_sparse_chunk_size(kind),
                fields=_generated_fields(kind, generating, self._seed),
            )
            for kind in self._declaration.kinds.values()
            if kind.tier == index
        ]
        frame = self._frame_of(index, rules)
        systems = [self._system(rule, rules, frame) for rule in tier.rules]
        return _motes.WorldSpec(self._spaces[index], self._seed, kinds, systems)

    def _coupling(self, coupling: _Coupling) -> _motes.TierCoupling:
        def hook(run: Callable[[], object] | None) -> _motes._CouplingHook | None:
            if run is None:
                return None

            def call(
                tiers: list[_motes.CouplingTier],
                watermarks: _motes.CouplingWatermarks,
                tick: int,
            ) -> None:
                self._work.reset()
                access = _CouplingAccess(self._declaration, tiers, watermarks, tick)
                with _in_frame(self._frame_of(coupling.child, access)):
                    run()

            return call

        return _motes.TierCoupling(
            coupling.name,
            coupling.parent,
            coupling.child,
            coupling.period,
            [
                _motes.LedgerBinding(
                    parent.kind,
                    parent.field,
                    child.kind,
                    child.field,
                    _ledger_quantum(self._declaration, parent, child),
                )
                for parent, child in coupling.ledgers
            ],
            hook(coupling.down),
            hook(coupling.up),
        )

    def _store_of(self, kind: str) -> _TierStore:
        self._live()
        return self._stores[_kind_of(self._declaration, kind).tier]

    def _live(self) -> _motes.World | _motes.Atlas:
        if self._closed:
            message = "the world is closed"
            raise RuntimeError(message)
        return self._engine

    def _system(self, rule: _Rule, access: _RuleAccess, frame: _Frame) -> _motes.System:
        def run(mote: _motes.Mote, context: _motes.Context) -> None:
            access.mote = mote
            access.context = context
            access.kind = rule.kind
            # What `_in_frame` does, written out: the engine calls this for every mote a rule
            # visits, and entering a generator-based context manager on every visit costs more
            # than the push and pop it wraps.
            _frames.append(frame)
            try:
                rule.run(ModelMote(rule.kind, mote.slot))
            finally:
                _frames.pop()

        if rule.halo is None:
            return _motes.System(rule.name, rule.kind, rule.mode, run, period=rule.period)
        return _motes.System(
            rule.name,
            rule.kind,
            rule.mode,
            run,
            period=rule.period,
            halo=rule.halo,
            scope="active",
        )

    @property
    def id(self) -> str:
        """The model's id."""
        return self._declaration.id

    @property
    def seed(self) -> int:
        """The seed, converted to 32 bits."""
        return self._seed

    @property
    def values(self) -> Values:
        """The value of every parameter, the defaults included."""
        return dict(self._values)

    @property
    def layers(self) -> list[LayerSpec]:
        """The layers a renderer offers, first the one shown by default."""
        return [layer.copy() for layer in self._layers]

    @property
    def agent_layers(self) -> list[AgentLayerSpec]:
        """The layers of free motes a renderer draws over the cell layer, in drawing order."""
        return [layer.copy() for layer in self._agent_layers]

    @property
    def tick(self) -> int:
        """The ticks computed so far."""
        return self._live().tick

    def step(self, ticks: int = 1) -> None:
        """Compute ticks, one when absent."""
        self.run(ticks)

    def run(self, ticks: int) -> None:
        """Compute ticks, each with a work budget of its own."""
        world = self._live()
        if ticks < 0:
            # The engine refuses a negative count, as it always has.
            world.run(ticks)
        for _ in range(ticks):
            self._work.reset()
            world.run(1)

    def metrics(self) -> Metrics:
        """Return the model's metrics now, in declaration order."""
        self._work.reset()
        with _in_frame(self._read):
            return {name: float(report()) for name, report in self._declaration.metrics.items()}

    def serialise(self) -> bytes:
        """Return the state as bytes."""
        return self._live().serialise()

    def restore(self, snapshot: bytes) -> None:
        """Replace the state with bytes `serialise` gave for the same model, values and seed."""
        self._live().load(snapshot)

    @property
    def tier_count(self) -> int:
        """Number of coupled simulation tiers (1 for a model of one world)."""
        return len(self._spaces)

    def space(self) -> SpaceDescription:
        """Describe the space the world is drawn in: the ring its projection declares.

        Without a projection it is the space of its first layer's kind, or of the ring about which
        that kind's star system lies, and the first tier's in a model of no layers.
        """
        return self._primary.space()

    def tier_space(self, tier: int) -> SpaceDescription:
        """Describe tier `tier`'s space: dimensions, cell count, every cell's centre and more.

        The tier is chosen by its number, from 0 in the order declared, and only its space is
        described. `tier_view` is chosen by a kind's name instead, gives the whole tier as it is
        drawn (space, cells, layers and strokes), and gives the ring for a kind on the window that
        simulates some of its segments, where this gives the window's own space.

        The centres are absent, an empty list, for a space of more than 65,536 cells: `centre_of`
        gives a cell's.
        """
        if not 0 <= tier < len(self._spaces):
            message = f"tier {tier} is out of range"
            raise ValueError(message)
        space = self._spaces[tier]
        return {
            "dimensions": space.dimensions,
            "cellCount": space.cell_count,
            "centres": [
                coordinate
                for cell in range(space.cell_count if space.cell_count <= _EAGER_CENTRES else 0)
                for coordinate in space.centre_of(cell)
            ],
            "axisSizes": space.axis_sizes,
            "spaceKind": space.kind.to_dict(),
        }

    def tier_view(self, kind: str) -> TierView:
        """Return the tier a layer or agent layer of a kind is drawn on, not always the primary one.

        It is the tier the kind lives on, or the ring for a kind on the window that simulates some
        of the ring's segments in detail. Every kind drawn on a tier is given the same object.

        `tier_space` differs: it takes a tier's number, not a kind's name, gives the description of
        that tier's space alone, and never puts the ring in the window's place.

        Raises:
            ValueError: For a kind the world does not have.

        """
        return self._view(_drawn_tier(self._declaration, kind))

    def tier_views(self) -> list[TierView]:
        """Return every tier that holds a kind, whether or not a layer draws it.

        The primary one is first, then the others in the order declared, each the object
        `tier_view` gives. The window that simulates some of a ring's segments in detail is drawn as
        the ring, so the ring stands for it.
        """
        return [self._view(tier) for tier in _drawn_tiers(self._declaration)]

    @contextmanager
    def _reading(self) -> Iterator[None]:
        """Read the world as metrics do, with a work budget of its own."""
        self._live()
        self._work.reset()
        with _in_frame(self._read):
            yield

    def orbital_frame(self) -> OrbitalFrame | None:
        """Return the ring and the bodies around it now, or None for a model without a ring."""
        return self._primary.orbital_frame()

    def segment_frame(
        self,
        segment: int,
        layer: str | None = None,
        kind: str | None = None,
    ) -> SegmentFrame | None:
        """Return a segment of the ring drawn by a field, or None for a model without a ring.

        The field is the one `layer` names, of `kind` or else of the finest patch kind with it.
        With no layer every cell's value is NaN, which is how a model without a layer is drawn.

        Raises:
            ValueError: For a segment outside the ring, or a field no such kind has.

        """
        return self._primary.segment_frame(segment, layer, kind)

    def segment_strokes(self, segment: int) -> list[SegmentStrokes]:
        """Return the drawings a segment of the ring shows, each in its own tier's cells.

        They are that of the window that simulates the segment, when one does, then that of the ring
        itself, and none for a model without a ring.

        Raises:
            ValueError: For a segment outside the ring.

        """
        return self._primary.segment_strokes(segment)

    def inspect_segment_cell(
        self,
        segment: int,
        layer: str,
        cell: int,
        kind: str | None = None,
    ) -> float:
        """Return the value `segment_frame` draws at one cell of a segment.

        Raises:
            ValueError: For a model without a ring, a segment outside it, a cell outside the
                segment, or a field no such kind has.

        """
        return self._primary.inspect_segment_cell(segment, layer, cell, kind)

    def cell_containing(self, point: Sequence[float]) -> int | None:
        """Return the cell of `space` containing a point, or None outside a bounded space."""
        return self._primary.cell_containing(point)

    def centre_of(self, cell: int) -> list[float]:
        """Return the centre of a cell of `space`."""
        return self._primary.centre_of(cell)

    def layer(self, kind: str, field_name: str) -> LayerData:
        """Read one field of every living mote of a kind."""
        anchored = _kind_of(self._declaration, kind).anchored
        store = self._store_of(kind)
        slots = store.slots(kind)
        positions: list[float] = []
        if not anchored:
            for slot in slots:
                positions.extend(store.position_of(kind, slot))
        return {
            "anchored": anchored,
            "slots": slots,
            "values": [store.read(kind, slot, field_name) for slot in slots],
            "positions": positions,
        }

    def layer_bytes(self, kind: str, field_name: str) -> bytes:
        """Read one field as bytes, for a field the model keeps as `u8`."""
        return bytes(int(value) for value in self.layer(kind, field_name)["values"])

    def agents(self, index: int) -> AgentData:
        """Read the living motes of an agent layer, in ascending slot order."""
        layers = self._agent_layers
        if not 0 <= index < len(layers):
            message = f"no agent layer {index} of {len(layers)}"
            raise ValueError(message)
        layer = layers[index]
        store = self._store_of(layer["kind"])
        return _agents_of(store, layer, store.slots(layer["kind"]))

    def strokes(self) -> list[_motes.Stroke]:
        """Return the drawing in `space`: every stroke drawn and not cleared, in the order drawn."""
        return self._primary.strokes()

    def close(self) -> None:
        """End use of the world: every later call raises."""
        self._closed = True


# ----------------------------------------------------------------------------------------------
# Declaring a model
# ----------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class _NameShape:
    """The shape of a name, and what it allows in words."""

    pattern: str
    allowed: str


_IDENTIFIER = _NameShape(
    r"[a-z][a-z0-9_]*",
    "lower case letters, digits and underscores, starting with a letter",
)
# A metric's or a parameter's name, which may be camel case.
_CAMEL_NAME = _NameShape(
    r"[a-z][A-Za-z0-9_]*",
    "letters, digits and underscores, starting with a lower case letter",
)
# A constant's name, which may be in capitals too.
_CONSTANT_NAME = _NameShape(
    r"[A-Za-z][A-Za-z0-9_]*",
    "letters, digits and underscores, starting with a letter",
)
_MODEL_ID = _NameShape(
    r"[a-z][a-z0-9_-]*",
    "lower case letters, digits, hyphens and underscores, starting with a letter",
)


def _check_name(what: str, name: str, shape: _NameShape) -> None:
    if re.fullmatch(shape.pattern, name) is None:
        message = f"{what} {name!r} is not an allowed name; use {shape.allowed}"
        raise ValueError(message)


def _is_number(given: object) -> bool:
    """Whether a value is a number, NumPy's included. A truth value and NaN are none."""
    return (
        isinstance(given, SupportsFloat) and not isinstance(given, bool) and not math.isnan(given)
    )


def _check_given(what: str, given: SpaceSize | LayerBound) -> None:
    """Refuse something given where a declaration takes a number, before a world is built.

    Untyped code can hand a declaration anything, and the build is far from the line at fault.

    Raises:
        TypeError: When it is not a number, a parameter, a constant or a function.

    """
    if not (_is_number(given) or isinstance(given, (Parameter, Constant)) or callable(given)):
        message = (
            f"{what} is a number, a parameter, a constant or a function of no arguments that "
            f"works one out, as in lambda: size.value + 2, not {given!r}"
        )
        raise TypeError(message)


def _check_bounds(bounds: tuple[LayerBound, LayerBound] | None) -> None:
    """Refuse an end of a layer's range that can be no number."""
    if bounds is not None:
        _check_given("the low end of a range", bounds[0])
        _check_given("the high end of a range", bounds[1])


class _TierMembers:
    """The members that declare a world: its space, kinds, setup and rules."""

    def __init__(self, declaration: _Declaration, index: int) -> None:
        self._declaration = declaration
        self._index = index

    def _own(self) -> _Tier:
        """Return the tier declared to, refusing a model of tiers declared to as one world."""
        return self._declaration.tiers[self._index]

    def _declare_space(
        self,
        space: _DeclaredSpace,
    ) -> None:
        tier = self._own()
        if tier.space is not None:
            message = f"{tier.name or self._declaration.id} already has a space"
            raise RuntimeError(message)
        for size in () if isinstance(space, _RingSystem) else space.sizes:
            _check_given("a size of the space", size)
        tier.space = space

    def _space(
        self,
        sizes: Sequence[SpaceSize],
        neighbourhood: _Neighbourhood | Parameter,
        *,
        wrap: bool | Callable[[], bool],
    ) -> None:
        self._declare_space(_Space(wrap, list(sizes), neighbourhood))

    def space(
        self,
        wrapped: Callable[[], bool],
        sizes: Sequence[SpaceSize],
        neighbourhood: _Neighbourhood | Parameter = "moore",
    ) -> None:
        """Declare the space: a cubic lattice whose axes all wrap or none does, as a function says.

        `wrapped` reads the parameters and is called once for each world that is built, so a choice
        parameter can select between a torus (true) and open edges (false).
        The other arguments are those of `torus`.
        """
        self._space(sizes, neighbourhood, wrap=wrapped)

    def sphere(self, frequency: SpaceSize) -> None:
        """Declare the space: a geodesic sphere.

        Its cells are the vertices of an icosahedron with each edge divided into `frequency`
        segments and projected onto the unit sphere, so there are ten times the square of the
        frequency plus two of them. A position is a point of the unit sphere with three
        coordinates, and the neighbours of a cell are those the subdivision gives it.

        `frequency` is a number, a parameter or a function of no arguments, a whole number of at
        least 1. A function gives a number and is called when a world is built.

        Raises:
            RuntimeError: When the model already has a space.

        """
        self._declare_space(_Sphere(frequency))

    def hex(
        self,
        columns: SpaceSize,
        rows: SpaceSize,
        *,
        wrapped: bool | Callable[[], bool] = True,
    ) -> None:
        """Declare the space: a lattice of pointy-top hexagons in axial coordinates.

        It has `columns` cells along q and `rows` along r, each a hexagon of circumradius 1, and
        cell `q + r * columns` is centred at x = sqrt(3) (q + r / 2), y = 1.5 r. A position is a
        point of that plane with two coordinates, a cell holds the points nearer its centre than
        any other's, and the neighbours of a cell are the six hexagons around it. When the axes
        wrap the lattice is a periodic parallelogram, and a cell on one edge is a neighbour of the
        cells across the other.

        `columns` and `rows` are numbers, parameters or functions of no arguments, each a whole
        number of at least 1. `wrapped` says whether both axes wrap, or is a function of no
        arguments called once for each world.

        Raises:
            RuntimeError: When the tier already has a space.

        """
        self._declare_space(_Hex(columns, rows, wrapped))

    def continuous(
        self,
        dimensions: SpaceSize,
        extent: SpaceSize,
        bin_size: SpaceSize,
        *,
        wrapped: bool | Callable[[], bool] = True,
    ) -> None:
        """Declare the space: a continuous space of `dimensions` axes, each `extent` long.

        It is cut into cubic bins of side `bin_size`, which are its cells. A position is any point
        with a coordinate per axis in [0, extent), held exactly; along a wrapped axis a position
        past one end is folded back in, and along an open one it is refused. `near` finds the free
        motes within a radius by visiting only the bins a ball can reach.

        `dimensions` is a number, a parameter or a function of no arguments, a whole number of at
        least 1; `extent` and `bin_size` likewise, finite and positive. `wrapped` says whether
        every axis wraps, or is a function of no arguments called once for each world.

        Raises:
            RuntimeError: When the model already has a space.

        """
        self._declare_space(_Continuous(dimensions, extent, bin_size, wrapped))

    def small_world(
        self,
        nodes: SpaceSize,
        reach: SpaceSize,
        rewiring: SpaceSize,
        salt: int,
    ) -> None:
        """Declare the space: a small-world network, a ring of nodes with some links rewired.

        Each node is linked to the `reach` nodes either side.
        Then each link to a farther node is rewired to a random node with probability `rewiring`.
        A node is a cell, and a position is one coordinate, the node's index.

        `nodes`, `reach` and `rewiring` are numbers, parameters or functions of no arguments.
        A function gives a number and is called when a world is built.

        `salt` is combined with the world's seed as `seed ^ salt`.
        That seeds the stream that wires the network, which is never the world's own.

        Raises:
            RuntimeError: When the model already has a space.

        """
        self._declare_space(_SmallWorld(nodes, reach, rewiring, salt))

    def torus(
        self,
        sizes: Sequence[SpaceSize],
        neighbourhood: _Neighbourhood | Parameter = "moore",
    ) -> None:
        """Declare the space: a cubic lattice whose axes all wrap.

        A size is a number, a parameter or a function of no arguments that gives a number.
        A function reads the parameters and is called when a world is built.
        Each size is a whole number of at least 1.

        The neighbourhood is `"moore"`, `"von-neumann"` or a choice parameter giving one.
        """
        self._space(sizes, neighbourhood, wrap=True)

    def bounded(
        self,
        sizes: Sequence[SpaceSize],
        neighbourhood: _Neighbourhood | Parameter = "moore",
    ) -> None:
        """Declare the space: a cubic lattice with open edges; arguments as `torus`."""
        self._space(sizes, neighbourhood, wrap=False)

    def _kind(self, name: str, fields: Mapping[str, _motes.Field], *, anchored: bool) -> _Kind:
        declaration = self._declaration
        _check_name("a kind", name, _IDENTIFIER)
        if name in declaration.kinds:
            message = f"{declaration.id} already has a kind {name}"
            raise ValueError(message)
        for field_name in fields:
            _check_name("a field", field_name, _IDENTIFIER)
            if field_name in _RESERVED_MEMBERS:
                message = f"{field_name} is a member of a mote or a kind and cannot name a field"
                raise ValueError(message)
        kind = _Kind(name, anchored, dict(fields), self._index)
        self._own()
        declaration.kinds[name] = kind
        return kind

    def patches(self, name: str, **fields: _motes.Field) -> PatchKind:
        """Declare a kind with one mote per cell; its fields are the keywords, in storage order."""
        return PatchKind(self._declaration, self._kind(name, fields, anchored=True))

    def agents(self, name: str, **fields: _motes.Field) -> AgentKind:
        """Declare a kind of motes that move through the space; its fields are the keywords."""
        return AgentKind(self._declaration, self._kind(name, fields, anchored=False))

    def setup(self, salt: int) -> Callable[[SetupT], SetupT]:
        """Declare what happens once when a world is built; use it as a decorator.

        Its random draws come from the stream seeded `seed ^ salt`, never the world's own.

        Raises:
            RuntimeError: When the model already has a setup.

        """

        def decorate(function: SetupT) -> SetupT:
            tier = self._own()
            if tier.setup is not None:
                message = f"{tier.name or self._declaration.id} already has a setup"
                raise RuntimeError(message)
            tier.setup = (salt, function)
            return function

        return decorate

    def rule(
        self,
        name: str,
        kind: _KindMembers,
        mode: _RuleMode,
        *,
        period: int = 1,
        halo: int | None = None,
    ) -> Callable[[RuleT], RuleT]:
        """Declare a rule applied to every mote of a kind each tick; use it as a decorator.

        A sequential rule has each mote see the writes before it.

        A synchronous rule has every mote see the state from the start of the pass.

        It runs on ticks that are a multiple of `period`.

        With a `halo` it visits only the cells woken for the tick and those within `halo` steps of
        them, as active scope does; a tier of more cells than one tick may visit needs it.

        Raises:
            ValueError: For a kind of another tier.

        """
        declared = _kind_of(self._declaration, kind.name)
        if declared.tier != self._index:
            message = f"{kind.name} is not a kind of this tier"
            raise ValueError(message)

        def decorate(function: RuleT) -> RuleT:
            self._own().rules.append(_Rule(name, kind.name, mode, period, function, halo))
            return function

        return decorate

    def topopolis(
        self,
        segments: SpaceSize,
        axial: SpaceSize,
        circumferential: SpaceSize,
        shells: SpaceSize,
    ) -> None:
        """Declare the space: a torus-knot topopolis in the engine's canonical geometry.

        It is a ring of `segments` segments around the star, each a cylinder of `axial`,
        `circumferential` and `shells` cells, each count a number, a parameter or a function of no
        arguments giving a whole number of at least 1. A cell is numbered segment by segment, then
        axial, circumferential and radial within a segment, the last fastest.

        Raises:
            RuntimeError: When the tier already has a space.

        """
        self._declare_space(_Topopolis(segments, axial, circumferential, shells))

    def ring_system(
        self,
        *,
        star: str,
        bodies: Sequence[Body],
        ring: Tier,
        sectors: int,
        spin: float,
    ) -> None:
        """Declare the space: the star system of another tier's topopolis.

        Its cells are `bodies` in order (the star first), then `sectors` sectors along the ring's
        centreline, then a body at each of the ring's docks, every one of the ring's bodies turning
        about the star by `spin` radians each tick. A position is a point in astronomical units.

        Raises:
            RuntimeError: When the tier already has a space.
            ValueError: For a ring of another model.

        """
        index = next(
            (found for found, tier in enumerate(self._declaration.tiers) if tier.name == ring.name),
            None,
        )
        if index is None:
            message = f"{self._declaration.id} has no tier {ring.name}"
            raise ValueError(message)
        self._declare_space(
            _RingSystem(star, [body.copy() for body in bodies], index, sectors, spin),
        )


class Tier(_TierMembers):
    """A tier of a model: a world of its own in the model's atlas."""

    @property
    def name(self) -> str:
        """The tier's name."""
        name = self._own().name
        if name is None:
            message = "a declared tier has a name"
            raise RuntimeError(message)
        return name


def _topopolis_tier(declaration: _Declaration, what: str, tier: Tier) -> int:
    """Return the index of a tier a projection names, which is a topopolis."""
    index = next(
        (
            index
            for index, found in enumerate(declaration.tiers)
            if found.name == tier.name and isinstance(found.space, _Topopolis)
        ),
        None,
    )
    if index is None:
        message = f"the {what} of a projection is a topopolis of {declaration.id}, not {tier.name}"
        raise ValueError(message)
    return index


def _check_patch_of(
    declaration: _Declaration,
    what: str,
    ref: FieldRef,
    tier: int | None,
) -> None:
    """Check that a field a projection names is of a patch kind of a tier."""
    kind = _kind_of(declaration, ref.kind)
    if ref.field not in kind.fields:
        message = f"{kind.name} has no field {ref.field}"
        raise ValueError(message)
    if not kind.anchored or kind.tier != tier:
        message = f"{ref.kind}.{ref.field} is not a field of a patch of {what}"
        raise ValueError(message)


def _window_declared(declaration: _Declaration, options: ProjectionOptions) -> _Window | None:
    """Check the window a projection names and what depends on it, and return it as declared."""
    window = options.get("window")
    segment = options.get("segment")
    elsewhere = options.get("elsewhere", [])
    focus = options.get("focus")
    if (window is None) != (segment is None):
        message = "a projection has a window and the segments it is of, or neither"
        raise ValueError(message)
    if window is None or segment is None:
        if elsewhere or focus is not None:
            message = "a projection without a window has no focus and nothing elsewhere"
            raise ValueError(message)
        return None
    if focus is not None:
        chosen = declaration.parameters.get(focus.name)
        if chosen is None or chosen["kind"] != "integer":
            message = f"{declaration.id} has no whole-number parameter {focus.name}"
            raise ValueError(message)
    tier = _topopolis_tier(declaration, "window", window)
    seen: set[FieldRef] = set()
    for ref, _ in elsewhere:
        _check_patch_of(declaration, "the window", ref, tier)
        if ref in seen:
            message = f"{ref.kind}.{ref.field} is given twice"
            raise ValueError(message)
        seen.add(ref)
    return _Window(tier, segment, list(elsewhere))


def _projection_declared(
    declaration: _Declaration,
    ring: Tier,
    options: ProjectionOptions,
) -> _Projection:
    """Check what a projection names and return it as declared."""
    index = _topopolis_tier(declaration, "ring", ring)
    window = _window_declared(declaration, options)
    system = next(
        (
            tier
            for tier, found in enumerate(declaration.tiers)
            if isinstance(found.space, _RingSystem) and found.space.ring == index
        ),
        None,
    )
    for ref in (options.get("temperature"), options.get("alert"), options.get("population")):
        if ref is not None:
            _check_patch_of(declaration, "the star system around the ring", ref, system)
    return _Projection(index, window, options)


class Model(_TierMembers):
    """A model's declaration: parameters, a space, kinds, a setup, rules, metrics and layers.

    A model is one world, declared on the model itself, or tiers of one atlas, each declared with
    `tier` before anything is declared to it, with couplings between them.

    Declare with the members below, then `build(seed, values)` as often as wanted.
    """

    def __init__(self, model_id: str, **options: object) -> None:
        """Declare a model; see `model`."""
        _check_name("the model id", model_id, _MODEL_ID)
        baseline = options.get("baseline_ticks", DEFAULT_BASELINE_TICKS)
        self._declaration = _Declaration(
            id=model_id,
            title=str(options.get("title", model_id)),
            summary=str(options.get("summary", "")),
            category=str(options.get("category", "showcase")),
            baseline_ticks=int(baseline) if isinstance(baseline, int) else DEFAULT_BASELINE_TICKS,
        )
        super().__init__(self._declaration, 0)

    def _own(self) -> _Tier:
        tier = self._declaration.tiers[0]
        if tier.name is not None:
            message = f"{self._declaration.id} has tiers: declare to one of them"
            raise RuntimeError(message)
        return tier

    def tier(self, name: str) -> Tier:
        """Declare a tier: a world of its own, stepped in declaration order in one atlas.

        Raises:
            RuntimeError: When the model is already declared as one world.
            ValueError: For a name already used.

        """
        declaration = self._declaration
        _check_name("a tier", name, _IDENTIFIER)
        if any(tier.name == name for tier in declaration.tiers):
            message = f"{declaration.id} already has a tier {name}"
            raise ValueError(message)
        first = declaration.tiers[0]
        if first.name is None:
            if (
                first.space is not None
                or first.setup is not None
                or first.rules
                or declaration.kinds
            ):
                message = f"{declaration.id} is declared as one world: declare every tier with tier"
                raise RuntimeError(message)
            first.name = name
            return Tier(declaration, 0)
        declaration.tiers.append(_Tier(name))
        return Tier(declaration, len(declaration.tiers) - 1)

    def coupling(
        self,
        name: str,
        *,
        parent: Tier,
        child: Tier,
        period: int,
        ledgers: Sequence[tuple[FieldRef, FieldRef]],
    ) -> None:
        """Declare a coupling between two tiers.

        Each run of it, its `down` hook runs before the child steps and its `up` hook after, and the
        ledgers keep each pair of conserved fields' total across the two tiers.

        Raises:
            ValueError: For a tier of another model, a name already used, or a ledger whose fields
                are not of the parent and the child.

        """
        declaration = self._declaration
        _check_name("a coupling", name, _MODEL_ID)
        if any(found.name == name for found in declaration.couplings):
            message = f"{declaration.id} already has a coupling {name}"
            raise ValueError(message)
        indices = {tier.name: index for index, tier in enumerate(declaration.tiers)}
        high = indices.get(parent.name)
        low = indices.get(child.name)
        if high is None or low is None or high == low:
            message = f"the coupling {name} joins two different tiers of {declaration.id}"
            raise ValueError(message)
        for upper, lower in ledgers:
            if (
                _kind_of(declaration, upper.kind).tier != high
                or _kind_of(declaration, lower.kind).tier != low
            ):
                message = (
                    f"a ledger of {name} joins {upper.kind}.{upper.field} of the parent "
                    f"to {lower.kind}.{lower.field} of the child"
                )
                raise ValueError(message)
        declaration.couplings.append(_Coupling(name, high, low, period, list(ledgers)))

    def projection(self, *, ring: Tier, **options: Unpack[ProjectionOptions]) -> None:
        """Declare how the model's topopolis ring and the star system around it are drawn.

        Its reporters read the world as metrics do, change nothing and are evaluated only when
        something is drawn.

        A model with a topopolis that declares none is drawn with the ring of its first layer's
        kind, every segment from its own cells.

        Raises:
            RuntimeError: When the model already has a projection.
            ValueError: For a tier, a kind or a parameter of another model, a tier that is not a
                topopolis, a window without `segment`, or a field that is not of a patch kind of
                the tier it is read from.

        """
        declaration = self._declaration
        if declaration.projection is not None:
            message = f"{declaration.id} already has a projection"
            raise RuntimeError(message)
        declaration.projection = _projection_declared(declaration, ring, options)

    def _hook(self, name: str, hook: Literal["down", "up"]) -> Callable[[SetupT], SetupT]:
        def decorate(function: SetupT) -> SetupT:
            found = next((c for c in self._declaration.couplings if c.name == name), None)
            if found is None:
                message = f"{self._declaration.id} has no coupling {name}"
                raise RuntimeError(message)
            if getattr(found, hook) is not None:
                message = f"the coupling {name} already has its {hook} hook"
                raise RuntimeError(message)
            setattr(found, hook, function)
            return function

        return decorate

    def down(self, name: str) -> Callable[[SetupT], SetupT]:
        """Declare what a coupling does before the child steps; use it as a decorator."""
        return self._hook(name, "down")

    def up(self, name: str) -> Callable[[SetupT], SetupT]:
        """Declare what a coupling does after the child steps; use it as a decorator."""
        return self._hook(name, "up")

    @property
    def id(self) -> str:
        """The model's id."""
        return self._declaration.id

    def _parameter(self, name: str, spec: ParameterSpec, initial: ParameterValue) -> None:
        declaration = self._declaration
        _check_name("a parameter", name, _CAMEL_NAME)
        self._check_unused(name)
        _check_value(declaration, name, spec, initial)
        declaration.parameters[name] = spec
        declaration.defaults[name] = initial

    def _check_unused(self, name: str) -> None:
        """Check that no parameter or constant has a name yet, as a model reads both by name."""
        for what, names in (
            ("parameter", self._declaration.parameters),
            ("constant", self._declaration.constants),
        ):
            if name in names:
                message = f"{self._declaration.id} already has a {what} {name}"
                raise ValueError(message)

    def constant(self, name: str, value: SpaceSize) -> Constant:
        """Declare a constant: a number a model uses under one name.

        It serves in the spaces, the layers' ranges and the callbacks. It is not a parameter, so
        neither the model's definition nor its values list it.

        Args:
            name: Letters, digits and underscores, starting with a letter, as in `SIDE`,
                `sideLength` or `side_length`.
            value: The number, a parameter, another constant, or a function of no arguments that
                reads them and nothing else and gives a number. It is worked out for the world whose
                callback reads it.

        Raises:
            ValueError: For a name a parameter or another constant has.
            TypeError: For a value that can be no number.

        """
        _check_name("a constant", name, _CONSTANT_NAME)
        self._check_unused(name)
        _check_given(f"the value of the constant {name}", value)
        self._declaration.constants.add(name)
        return Constant(name, value)

    def integer(self, name: str, **options: Unpack[IntegerOptions]) -> NumberParameter:
        """Declare an integer parameter with `initial`, `minimum`, `maximum` and an optional `unit`.

        Raises:
            ValueError: For a default outside the range or a name already used.

        """
        spec: ParameterSpec = {
            "kind": "integer",
            "min": options["minimum"],
            "max": options["maximum"],
        }
        if "unit" in options:
            spec["unit"] = options["unit"]
        self._parameter(name, spec, options["initial"])
        return NumberParameter(name)

    def real(self, name: str, **options: Unpack[RealOptions]) -> NumberParameter:
        """Declare a real parameter: as `integer`, with an optional `scale`.

        Raises:
            ValueError: For a default outside the range or a name already used.

        """
        spec: ParameterSpec = {"kind": "real", "min": options["minimum"], "max": options["maximum"]}
        if "scale" in options:
            spec["scale"] = options["scale"]
        if "unit" in options:
            spec["unit"] = options["unit"]
        self._parameter(name, spec, options["initial"])
        return NumberParameter(name)

    def choice(self, name: str, **options: Unpack[ChoiceOptions]) -> Parameter:
        """Declare a parameter that is one of a list of `choices`, with an `initial` one of them.

        Raises:
            ValueError: For a default that is not a choice or a name already used.

        """
        self._parameter(
            name,
            {"kind": "choice", "choices": list(options["choices"])},
            options["initial"],
        )
        return Parameter(name)

    @overload
    def metric(self, name: str, run: Callable[[], float]) -> None: ...

    @overload
    def metric(self, name: str, run: None = None) -> Callable[[MetricT], MetricT]: ...

    def metric(
        self,
        name: str,
        run: Callable[[], float] | None = None,
    ) -> Callable[[MetricT], MetricT] | None:
        """Declare a named number summarising the state.

        It reads the world with `count`, `total`, `tick`, `all`, `by_cell`, lists, locals and loops.

        It never writes or draws.

        Given `run` it declares the metric and returns None.

        Without `run` it returns a decorator, for a metric with a body: `@m.metric("name")`.
        """
        _check_name("a metric", name, _CAMEL_NAME)
        if name in self._declaration.metrics:
            message = f"{self._declaration.id} already has a metric {name}"
            raise ValueError(message)
        if run is not None:
            self._declaration.metrics[name] = run
            return None

        def decorate(function: MetricT) -> MetricT:
            self._declaration.metrics[name] = function
            return function

        return decorate

    def layer(
        self,
        field_ref: FieldRef,
        label: str,
        palette: _Palette,
        bounds: tuple[LayerBound, LayerBound] | None = None,
    ) -> None:
        """Declare a drawable layer of a field.

        A patches kind is drawn over every patch, a free kind over every living mote in slot order.

        `bounds` are the values mapped to the ends of the palette, each a number, a parameter or a
        function of the parameters that is evaluated for each world built. They are fitted to what
        is shown when absent.

        Raises:
            ValueError: When a world is built whose low end is not below its high end.

        """
        _check_bounds(bounds)
        self._declaration.layers.append(
            _DeclaredLayer(field_ref.kind, field_ref.field, label, palette, bounds),
        )

    def agent_layer(
        self,
        kind: AgentKind,
        label: str,
        **options: Unpack[AgentLayerOptions],
    ) -> None:
        """Declare a drawable layer of free motes.

        Raises:
            ValueError: Unless exactly one of `class_` and `colour_by` is given, or for a field the
                kind lacks.

        """
        declared = _kind_of(self._declaration, kind.name)
        if declared.anchored:
            message = f"{kind.name} is a patch kind: draw it with layer"
            raise ValueError(message)
        class_ = options.get("class_")
        colour_by = options.get("colour_by")
        if (class_ is None) == (colour_by is None):
            message = "an agent layer needs exactly one of class_ and colour_by"
            raise ValueError(message)
        named = [colour_by, options.get("size_by"), *options.get("heading", [])]
        for field_name in named:
            if field_name is not None and field_name not in declared.fields:
                message = f"{kind.name} has no field {field_name}"
                raise ValueError(message)
        colour: AgentFieldColour | AgentClassColour
        if colour_by is not None:
            colour = {
                "by": "field",
                "field": colour_by,
                "palette": options.get("palette", "sequential"),
                "range": "auto",
            }
        elif class_ is not None:
            colour = {"by": "class", "class": class_}
        else:
            message = "an agent layer needs exactly one of class_ and colour_by"
            raise ValueError(message)
        layer: AgentLayerSpec = {"kind": kind.name, "label": label, "colour": colour}
        size_by = options.get("size_by")
        if size_by is not None:
            layer["size"] = {
                "field": size_by,
                "range": "auto",
            }
        if "heading" in options:
            layer["heading"] = list(options["heading"])
        _check_bounds(options.get("colour_range"))
        _check_bounds(options.get("size_range"))
        self._declaration.agent_layers.append(
            _DeclaredAgentLayer(layer, options.get("colour_range"), options.get("size_range")),
        )

    def definition(self) -> ModelDefinition:
        """Return the model as plain data, as a registered model carries it."""
        declaration = self._declaration
        definition: ModelDefinition = {
            "id": declaration.id,
            "title": declaration.title,
            "summary": declaration.summary,
            "category": declaration.category,
            "parameters": dict(declaration.parameters),
            "defaults": dict(declaration.defaults),
            "baselineTicks": declaration.baseline_ticks,
            "layers": _resolved_layers(declaration.layers, declaration.defaults),
            "agentLayers": _resolved_agent_layers(declaration, declaration.defaults),
        }
        if len(declaration.tiers) > 1:
            definition["multiTier"] = True
        return definition

    def build(self, seed: int, values: Mapping[str, ParameterValue] | None = None) -> Simulation:
        """Build the model's world at tick 0.

        The seed is converted to 32 bits, and `values` are chosen over the defaults.

        Raises:
            ValueError: For a value outside its parameter's range, a name that is no parameter or a
                declaration that does not build.

        """
        return Simulation(self._declaration, seed, values or {})


def model(
    model_id: str,
    *,
    title: str | None = None,
    summary: str = "",
    category: str = "showcase",
    baseline_ticks: int = DEFAULT_BASELINE_TICKS,
) -> Model:
    """Declare a model: its id is lower-case words joined by hyphens or underscores.

    The title (the id when absent), summary, category and baseline ticks are optional.
    """
    return Model(
        model_id,
        title=title if title is not None else model_id,
        summary=summary,
        category=category,
        baseline_ticks=baseline_ticks,
    )
