import type { DeclarationKind } from "@mearman/motes/document";
import {
  BODY,
  FIELD,
  KIND,
  NAME,
  NUMBER,
  numberFrom,
  optionalName,
  PALETTE,
  single,
  TIER,
} from "./spec-types.ts";
import type { BlockSpec } from "./spec-types.ts";

/** The cells along each axis of a new grid or hexagonal lattice. */
const NEW_SIDE = 32;
/** The frequency of a new geodesic sphere. */
const NEW_FREQUENCY = 8;
/** The motes of a new small-world network and how many of its neighbours either side each is linked to. */
const NEW_NETWORK = { nodes: 100, reach: 2 } as const;
/** The segments of a new topopolis, and the cells along, around and through each. */
const NEW_RING = { axial: 16, circ: 16, segments: 8, shells: 2 } as const;

/** The blocks of every kind of declaration, a block per form of a kind with several, typed over the schema's declaration kinds so a kind without a block fails to compile. */
export const DECLARATION_SPECS: Readonly<Record<DeclarationKind, readonly BlockSpec[]>> = {
  agentLayer: single("agentLayer", {
    members: {
      colour: { m: "agentColour" },
      heading: { m: "agentHeading" },
      kind: KIND,
      label: { m: "text" },
      size: { m: "agentSize" },
    },
    message: "agent layer %label of %kind colour %colour heading %heading size %size",
    shape: { as: "declaration", check: "AgentLayer" },
    tooltip: "Draws the agents of a kind over the patches.",
  }),
  field: [
    {
      members: {
        chunk: { m: "number" },
        e: NUMBER,
        exp: { m: "number", optional: true },
        id: NAME,
        t: { m: "const", value: "generated" },
      },
      message: "field %id made in chunks of %chunk from %e, conserved in steps of 2 to the %exp",
      shape: { as: "declaration", check: "Field" },
      tooltip: "A field computed from its patch's coordinates.",
      type: "motes_field_generated",
    },
    {
      members: {
        id: NAME,
        init: { m: "number" },
        t: {
          m: "option",
          options: [
            ["whole number 0 to 255", "u8"],
            ["whole number", "i32"],
            ["number", "f64"],
          ],
        },
      },
      message: "field %id a %t starting at %init",
      shape: { as: "declaration", check: "Field" },
      tooltip: "A field each mote of the kind holds.",
      type: "motes_field",
    },
    {
      members: {
        exp: { fresh: 0, m: "number" },
        id: NAME,
        init: { m: "number" },
        t: { m: "const", value: "conserved" },
      },
      message: "field %id conserved, starting at %init in steps of 2 to the %exp",
      shape: { as: "declaration", check: "Field" },
      tooltip: "A field that only moves between motes, never made or lost.",
      type: "motes_field_conserved",
    },
  ],
  kind: single("kind", {
    members: {
      fields: { check: "Field", m: "stack" },
      id: NAME,
      patch: { labels: ["agents", "patches"], m: "flag" },
    },
    message: "%patch %id with %fields",
    shape: { as: "declaration", check: "Kind" },
    tooltip: "A kind of mote: patches stay in their cell, agents move.",
  }),
  layer: single("layer", {
    members: {
      field: FIELD,
      kind: KIND,
      label: { m: "text" },
      palette: PALETTE,
      range: { m: "range" },
    },
    message: "layer %label shows %kind %field in %palette over %range",
    shape: { as: "declaration", check: "Layer" },
    tooltip: "Draws a field of the patches.",
  }),
  metric: single("metric", {
    members: { body: BODY, e: NUMBER, id: NAME },
    message: "metric %id %body report %e",
    shape: { as: "declaration", check: "Metric" },
    tooltip: "A number plotted every tick.",
  }),
  constant: single("constant", {
    members: { e: numberFrom(1), id: NAME },
    message: "constant %id is %e",
    shape: { as: "declaration", check: "Constant" },
    tooltip: "A number under a name, worked out from the parameters and the constants above it.",
  }),
  coupling: single("coupling", {
    members: {
      child: TIER,
      down: BODY,
      every: { m: "number" },
      ledgers: { m: "ledgers" },
      name: NAME,
      parent: TIER,
      up: BODY,
    },
    message:
      "coupling %name of %parent to %child every %every ticks, keeping %ledgers; before the child steps %down after it steps %up",
    shape: { as: "hat" },
    tooltip:
      "Joins two tiers: steps run before and after the child tier steps, and ledgers keep each pair of conserved fields' total across them.",
  }),
  model: single("model", {
    members: {
      name: NAME,
      tier: { m: "name", optional: true },
      title: { m: "text", optional: true },
    },
    message: "model %name titled %title, its first tier %tier",
    shape: { as: "hat" },
    tooltip: "The model: its name, title, parameters, constants, space and kinds.",
  }),
  parameter: [
    {
      members: {
        def: { fresh: 10, m: "number" },
        id: NAME,
        max: { fresh: 100, m: "number" },
        min: { fresh: 1, m: "number" },
        t: { m: "const", value: "int" },
        unit: { m: "text", optional: true },
      },
      message: "whole number %id starting at %def from %min to %max unit %unit",
      shape: { as: "declaration", check: "Parameter" },
      tooltip: "A slider of whole numbers.",
      type: "motes_parameter_int",
    },
    {
      members: {
        def: { fresh: 0.5, m: "number" },
        id: NAME,
        max: { fresh: 1, m: "number" },
        min: { fresh: 0, m: "number" },
        scale: {
          m: "option",
          optional: true,
          options: [
            ["even", "linear"],
            ["by powers", "log"],
          ],
        },
        t: { m: "const", value: "real" },
        unit: { m: "text", optional: true },
      },
      message: "number %id starting at %def from %min to %max spaced %scale unit %unit",
      shape: { as: "declaration", check: "Parameter" },
      tooltip: "A slider of numbers.",
      type: "motes_parameter_real",
    },
    {
      members: {
        choices: { m: "choiceValues" },
        def: { m: "choiceValue" },
        id: NAME,
        t: { m: "const", value: "choice" },
      },
      message: "choice %id of %choices starting at %def",
      shape: { as: "declaration", check: "Parameter" },
      tooltip: "A choice between values.",
      type: "motes_parameter_choice",
    },
  ],
  projection: single("projection", {
    members: {
      alert: { m: "fieldRef" },
      climate: optionalName("routine"),
      day: optionalName("routine"),
      elsewhere: { m: "fieldReporters" },
      focus: optionalName("param"),
      population: { m: "fieldRef" },
      ring: TIER,
      segment: optionalName("routine"),
      temperature: { m: "fieldRef" },
      template: optionalName("routine"),
      window: optionalName("tier"),
    },
    message:
      "draw the ring of %ring with its window %window on segments %segment about %focus, each body's temperature %temperature alert %alert population %population and each segment's day %day climate %climate template %template and elsewhere %elsewhere",
    shape: { as: "hat" },
    tooltip:
      "How a topopolis ring and its star system are drawn: the tier that simulates some of its segments in detail, what is known of each body and segment, and what the window's fields are in the segments outside it.",
  }),
  routine: [
    {
      members: {
        body: BODY,
        e: NUMBER,
        gives: { m: "routineResult" },
        id: NAME,
        params: { m: "routineParams" },
        t: { m: "const", value: "reporter" },
      },
      message: "reporter %id taking %params gives a %gives %body report %e",
      shape: { as: "hat" },
      tooltip: "A value worked out from its inputs.",
      type: "motes_routine_reporter",
    },
    {
      members: {
        body: BODY,
        id: NAME,
        params: { m: "routineParams" },
        t: { m: "const", value: "procedure" },
      },
      message: "procedure %id taking %params %body",
      shape: { as: "hat" },
      tooltip: "Steps run by a do block.",
      type: "motes_routine_procedure",
    },
  ],
  rule: single("rule", {
    members: {
      body: BODY,
      every: { absent: 1, m: "number", optional: true },
      halo: { m: "number", optional: true },
      mode: {
        m: "option",
        options: [
          ["all at once", "sync"],
          ["one by one", "seq"],
        ],
      },
      name: NAME,
      on: KIND,
    },
    message:
      "rule %name: every %every ticks ask each %on %mode, near the woken cells by %halo %body",
    shape: { as: "hat" },
    tooltip: "Steps each mote of a kind runs, every tick or every few ticks.",
  }),
  setup: single("setup", {
    members: { body: BODY, salt: { m: "number" } },
    message: "when set up, salt %salt %body",
    shape: { as: "hat" },
    tooltip: "Steps run once when the world is made.",
  }),
  tier: single("tier", {
    members: { id: NAME },
    message: "tier %id",
    shape: { as: "hat" },
    tooltip:
      "A world of its own, stepped with the others: its space and kinds, with its setup and rules in their own hats.",
  }),
  space: [
    {
      members: {
        axial: numberFrom(NEW_RING.axial),
        circ: numberFrom(NEW_RING.circ),
        segments: numberFrom(NEW_RING.segments),
        shape: { m: "const", value: "topopolis" },
        shells: numberFrom(NEW_RING.shells),
      },
      message:
        "a topopolis of %segments segments, each %axial cells along, %circ around and %shells deep",
      shape: { as: "declaration", check: "Space", last: true },
      tooltip: "A ring of cylindrical segments around a star, in the engine's canonical geometry.",
      type: "motes_space_topopolis",
    },
    {
      members: {
        bodies: { m: "bodies" },
        ring: TIER,
        sectors: { m: "number" },
        shape: { m: "const", value: "ringSystem" },
        spin: { m: "number" },
        star: { m: "text" },
      },
      message:
        "the star system of %star with %bodies around the ring of %ring in %sectors sectors turning %spin a tick",
      shape: { as: "declaration", check: "Space", last: true },
      tooltip:
        "The star and its planets, then the sectors and docks of another tier's topopolis, each body on its orbit.",
      type: "motes_space_ring",
    },
    {
      members: {
        nodes: numberFrom(NEW_NETWORK.nodes),
        reach: numberFrom(NEW_NETWORK.reach),
        rewiring: NUMBER,
        salt: { m: "number" },
        shape: { m: "const", value: "smallWorld" },
      },
      message:
        "a small-world network of %nodes nodes, reach %reach, rewiring %rewiring, salt %salt",
      shape: { as: "declaration", check: "Space", last: true },
      tooltip: "A ring of nodes, each linked to its nearest neighbours, with some links rewired.",
      type: "motes_space_network",
    },
    {
      members: {
        frequency: numberFrom(NEW_FREQUENCY),
        shape: { m: "const", value: "sphere" },
      },
      message: "a geodesic sphere of frequency %frequency",
      shape: { as: "declaration", check: "Space", last: true },
      tooltip: "The cells are the vertices of a subdivided icosahedron projected onto a sphere.",
      type: "motes_space_sphere",
    },
    {
      members: {
        bin: numberFrom(1),
        dimensions: numberFrom(2),
        edge: { m: "setting", shadow: "edge" },
        extent: numberFrom(NEW_SIDE),
        shape: { m: "const", value: "continuous" },
      },
      message:
        "a continuous space of %dimensions dimensions, each %extent long with %edge edges, in bins of side %bin",
      shape: { as: "declaration", check: "Space", last: true },
      tooltip:
        "Motes move freely through axes of real coordinates, which are cut into cubic bins that are the cells.",
      type: "motes_space_continuous",
    },
    {
      members: {
        columns: numberFrom(NEW_SIDE),
        edge: { m: "setting", shadow: "edge" },
        rows: numberFrom(NEW_SIDE),
        shape: { m: "const", value: "hex" },
      },
      message: "a hexagonal lattice of %columns columns and %rows rows with %edge edges",
      shape: { as: "declaration", check: "Space", last: true },
      tooltip: "Hexagons in axial columns and rows, each touching the six around it.",
      type: "motes_space_hex",
    },

    {
      members: {
        edge: { m: "setting", shadow: "edge" },
        nbr: { m: "setting", shadow: "neighbourhood" },
        sizes: { fresh: NEW_SIDE, least: 1, m: "values", socket: "number", start: 2 },
      },
      message: "a grid of %sizes with %edge edges and %nbr neighbours",
      shape: { as: "declaration", check: "Space", last: true },
      tooltip: "A grid of patches with any number of axes.",
      type: "motes_space_grid",
    },
  ],
};
