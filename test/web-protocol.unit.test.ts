import { describe, expect, it } from "vitest";
import { parseRequest, parseResponse, transferablesOf } from "../src/web/protocol.ts";
import { sampleHistory } from "../src/web/series.ts";
import type { SpaceKind } from "@mearman/motes-wasm";
import type { ReadyResponse, Trace, WorkerRequest, WorkerResponse } from "../src/web/protocol.ts";
import { budgetFor } from "./support/test-budget.ts";

const SIZE = 3;
const HALF = 0.5;
const RED = 0xff_00_00;
const VIEW = {
  axes: [0, 1] as [number, number],
  cells: false,
  fixed: [SIZE, SIZE + 1],
  hiddenAgents: [1],
  layer: 0,
};
/** The typed arrays of one layer of marks. */
const MARK_ARRAYS = 8;
/** The typed arrays of a frame's strokes: both ends in three coordinates, the colours and the widths. */
const STROKE_ARRAYS = 8;
/** A view of the box of a lattice of four axes, every field of the three-dimensional view set. */
const WORLD_VIEW = {
  ...VIEW,
  fixed: [SIZE, SIZE, SIZE, 1],
  world: {
    axes: [0, 2, SIZE] as [number, number, number],
    camera: { distance: 2, pitch: HALF, target: [0, HALF, 0] as [number, number, number], yaw: 1 },
    clip: { axis: 1, position: 2 },
    mode: "volume4d" as const,
  },
};
const INSPECTED = 7;
const SPEED = 30;
const SEED = 9;
const TICK = 12;
const MAX_POINTS = 5;
const HISTORY_LENGTH = 12;
/** What thinning one tick of a history costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_TICK = 0.08;
const SINGLE_POINT_COUNT = 1;
const SERIES_VALUE_SCALE = 2;

const REQUESTS: readonly WorkerRequest[] = [
  {
    model: "life",
    seed: SEED,
    tick: TICK,
    type: "init",
    values: { density: 1 / 2, kind: "x" },
    view: WORLD_VIEW,
  },
  { ticksPerSecond: SPEED, type: "play" },
  { type: "pause" },
  { type: "step" },
  { type: "back" },
  { tick: TICK, type: "seek" },
  { type: "view", view: VIEW },
  { key: INSPECTED, tick: TICK, type: "digest" },
  { entry: INSPECTED, type: "inspect" },
  { key: INSPECTED, program: "export {};", type: "trace" },
];

/** What a trace of a rule that failed found: a visit whose steps are a statement and an expression. */
const TRACE: Trace = {
  failure: "boom",
  omitted: 1,
  outcome: "traced",
  tick: TICK,
  visited: SIZE,
  visits: [{ kind: "cell", slot: SIZE, steps: [{ probe: 0 }, { probe: 1, value: "true" }] }],
};

function frame(): WorkerResponse {
  return {
    agents: [
      {
        index: 0,
        marks: {
          colour: Uint32Array.of(RED, 0),
          dx: Float32Array.of(1, 0),
          dy: Float32Array.of(0, 1),
          dz: new Float32Array(0),
          size: new Float32Array(0),
          total: SIZE,
          x: Float32Array.of(HALF, 1),
          y: Float32Array.of(HALF, 2),
          z: new Float32Array(0),
        },
      },
    ],
    depth: 1,
    digest: "0123456789abcdef",
    height: SIZE,
    metrics: { alive: SIZE },
    mode: "slice",
    playing: true,
    series: { alive: Float64Array.of(1, SIZE) },
    strokes: {
      colour: Uint32Array.of(RED),
      total: 2,
      width: Float32Array.of(HALF),
      x0: Float32Array.of(HALF),
      x1: Float32Array.of(1),
      y0: Float32Array.of(HALF),
      y1: Float32Array.of(2),
      z0: new Float32Array(0),
      z1: new Float32Array(0),
    },
    tick: TICK,
    ticks: Float64Array.of(0, TICK),
    type: "frame",
    values: new Float32Array(SIZE * SIZE),
    view: VIEW,
    width: SIZE,
  };
}

/** A space of every kind. Keyed by the `kind` of `SpaceKind`, so a kind added to the engine's union fails to compile until the protocol is checked with it. */
const SPACES: { readonly [Kind in SpaceKind["kind"]]: Extract<SpaceKind, { kind: Kind }> } = {
  continuous: { axes: [{ extent: SIZE + HALF, wrap: false }], bin: HALF, kind: "continuous" },
  cubic: { axes: [{ size: SIZE, wrap: true }], kind: "cubic" },
  geodesic: { frequency: SIZE, kind: "geodesic" },
  hex: { columns: SIZE, kind: "hex", rows: 2, wrap_q: true, wrap_r: false },
  network: { kind: "network", node_count: SIZE },
  orbitalSystem: {
    bodyCount: SIZE,
    dockCount: 1,
    kind: "orbitalSystem",
    starName: "Sun",
    topopolisSectors: 2,
  },
  topopolis: {
    axialCells: 1,
    braidRadiusAu: HALF,
    circumferentialCells: 2,
    kind: "topopolis",
    orbitRadiusAu: 1,
    radialShells: 1,
    segmentLengthMiles: 1,
    segments: SIZE,
    strands: 1,
    tubeRadiusMiles: 1,
    twists: 1,
  },
};

function responses(): readonly WorkerResponse[] {
  return [
    {
      agentLayers: [
        { colour: { by: "class", class: 1 }, heading: ["vx", "vy"], kind: "boid", label: "Boids" },
        {
          colour: { by: "field", field: "energy", palette: "sequential", range: "auto" },
          kind: "sheep",
          label: "Sheep",
          size: { field: "energy", range: [0, 1] },
        },
      ],
      layers: [
        { label: "Alive", palette: "binary", range: [0, 1], space: 1 },
        { label: "Auto", palette: "water", range: "auto", space: 0 },
      ],
      spaces: [
        {
          axisSizes: [],
          globe: undefined,
          modes: ["orbital", "slice"],
          ringLayer: 0,
          space: SPACES.orbitalSystem,
        },
        {
          axisSizes: [SIZE, 1, 1],
          globe: undefined,
          modes: ["orbital", "topopolis", "slice"],
          space: SPACES.topopolis,
          topopolis: {
            dockSegments: [0],
            focusParameter: "focus",
            focusSegment: 1,
            segments: SIZE,
          },
        },
        ...[0, 1].map(() => ({
          axisSizes: [],
          globe: {
            cells: Uint32Array.of(0, 0, 0),
            centres: Float64Array.of(0, 0, 1),
            positions: Float32Array.of(0, 0, 1, 1, 0, 0, 0, 1, 0),
          },
          modes: ["globe", "slice"] as const,
          space: SPACES.geodesic,
        })),
      ],
      type: "ready",
    },
    frame(),
    {
      cell: SIZE,
      centre: [HALF, 1, 2],
      entry: INSPECTED,
      space: 1,
      type: "inspection",
      values: [{ kind: "cell", label: "Alive", value: 1 }],
    },
    { message: "boom", type: "error" },
    { id: INSPECTED, type: "answered" },
    { digest: "0123456789abcdef", key: INSPECTED, type: "digest" },
    { key: INSPECTED, trace: TRACE, type: "trace" },
  ];
}

/** A world built on a space, as the worker says it. */
function readyOn(space: SpaceKind): ReadyResponse {
  return {
    agentLayers: [],
    layers: [],
    spaces: [{ axisSizes: [], globe: undefined, modes: ["slice"], space }],
    type: "ready",
  };
}

describe("worker protocol", () => {
  for (const [kind, space] of Object.entries(SPACES)) {
    it(`carries a ${kind} space whole, and refuses one with a field missing or an unknown kind`, () => {
      const response = readyOn(space);
      const other = (changed: unknown): unknown => ({
        ...response,
        spaces: response.spaces.map((drawn) => ({ ...drawn, space: changed })),
      });
      expect(parseResponse(structuredClone(response))).toEqual(response);
      for (const field of Object.keys(space)) {
        const partial = Object.fromEntries(
          Object.entries(space).filter(([name]) => name !== field),
        );
        expect(() => parseResponse(other(partial))).toThrow(TypeError);
      }
      expect(() => parseResponse(other({ ...space, kind: "torus" }))).toThrow(TypeError);
    });
  }

  it("carries whether a layer is bare cells, and refuses anything else said of it", () => {
    const [space] = Object.values(SPACES);
    if (space === undefined) {
      throw new Error("the engine has a kind of space");
    }
    const layer = { label: "Cells", palette: "sequential", range: [0, 1], space: 0 } as const;
    const offering = (layers: readonly unknown[]): unknown => ({ ...readyOn(space), layers });
    for (const layers of [[layer], [{ ...layer, bare: true }]]) {
      expect(parseResponse(structuredClone(offering(layers)))).toEqual(offering(layers));
    }
    expect(() => parseResponse(offering([{ ...layer, bare: "yes" }]))).toThrow(TypeError);
  });

  it("round trips every request through structured clone", () => {
    for (const request of REQUESTS) {
      expect(parseRequest(structuredClone(request))).toEqual(request);
    }
  });

  it("round trips every response, moving the typed arrays instead of copying them", () => {
    for (const response of responses()) {
      const moved = structuredClone(response, { transfer: transferablesOf(response) });
      expect(parseResponse(moved)).toEqual(
        responses().find((other) => other.type === response.type),
      );
    }
    const none: WorkerResponse = { digest: undefined, key: INSPECTED, type: "digest" };
    expect(parseResponse(structuredClone(none))).toEqual(none);
    for (const trace of [
      { outcome: "refused", reason: "no cell" },
      { omitted: 0, outcome: "traced", tick: TICK, visited: 0, visits: [] },
    ] as const) {
      const said: WorkerResponse = { key: INSPECTED, trace, type: "trace" };
      expect(parseResponse(structuredClone(said))).toEqual(said);
    }
    const sent = frame();
    const buffers = transferablesOf(sent);
    expect(buffers).toHaveLength(SIZE + MARK_ARRAYS + STROKE_ARRAYS);
    structuredClone(sent, { transfer: buffers });
    expect(sent.type === "frame" && sent.values.byteLength).toBe(0);
  });

  it("deduplicates shared backing ArrayBuffers so structuredClone transfers cleanly", () => {
    const base = frame();
    if (base.type !== "frame" || base.agents[0] === undefined) {
      throw new Error("expected frame with one agent layer");
    }
    const shared = new Float32Array(0);
    const sharedFrame: WorkerResponse = {
      ...base,
      agents: [
        {
          index: 0,
          marks: { ...base.agents[0].marks, dx: shared, dy: shared, dz: shared, z: shared },
        },
      ],
    };
    const buffers = transferablesOf(sharedFrame);
    expect(new Set(buffers).size).toBe(buffers.length);
    expect(buffers).toHaveLength(MARK_ARRAYS + STROKE_ARRAYS);
    structuredClone(sharedFrame, { transfer: buffers });
  });

  it("covers every message type of each union", () => {
    expect(new Set(REQUESTS.map((request) => request.type)).size).toBe(REQUESTS.length);
    expect(new Set(responses().map((response) => response.type)).size).toBe(responses().length);
  });

  it("rejects data that is not a message", () => {
    for (const data of [
      null,
      "play",
      [],
      {},
      { type: "nope" },
      { type: "seek", tick: "1" },
      { type: "digest", key: 1 },
      { type: "digest", key: "1", tick: 1 },
      { type: "init", model: "life" },
      { type: "trace", key: 1 },
      { type: "trace", program: "" },
    ]) {
      expect(() => parseRequest(data)).toThrow(TypeError);
    }
    for (const data of [
      null,
      { type: "frame" },
      ...[
        { layers: [{ label: "x", palette: "mauve", range: "auto", space: 0 }] },
        { layers: [{ label: "x", palette: "binary", range: "auto" }] },
        { agentLayers: [{ colour: { by: "class" }, kind: "boid", label: "Boids" }] },
        { spaces: undefined },
        { spaces: [{}] },
      ].map((part) => ({ ...readyOn(SPACES.cubic), ...part })),
      { ...frame(), agents: [{ index: 0, marks: { x: [1] } }] },
      { ...frame(), strokes: { x0: [1] } },
      { ...frame(), strokes: undefined },
      { type: "error" },
      { type: "answered" },
      { type: "digest", digest: "0" },
      { type: "digest", digest: 0, key: 1 },
      ...[
        undefined,
        { outcome: "refused" },
        { ...TRACE, outcome: "guessed" },
        { ...TRACE, failure: 1 },
        { ...TRACE, tick: "1" },
        { ...TRACE, visits: [{ kind: "cell", slot: 1 }] },
        { ...TRACE, visits: [{ kind: "cell", slot: 1, steps: [{ value: "1" }] }] },
        { ...TRACE, visits: [{ kind: "cell", slot: 1, steps: [{ probe: 1, value: 1 }] }] },
      ].map((trace) => ({ key: 1, trace, type: "trace" })),
      { type: "trace", trace: TRACE },
    ]) {
      expect(() => parseResponse(data)).toThrow(TypeError);
    }
  });
});

describe("metric series", () => {
  const history = Array.from({ length: HISTORY_LENGTH }, (_, tick) => ({
    alive: tick * SERIES_VALUE_SCALE,
  }));

  it("keeps the first and last ticks and at most the points asked for", () => {
    const { series, ticks } = sampleHistory(history, MAX_POINTS);
    expect(ticks).toHaveLength(MAX_POINTS);
    expect(ticks[0]).toBe(0);
    expect(ticks.at(-1)).toBe(HISTORY_LENGTH - 1);
    expect(Array.from(series.alive ?? [])).toEqual(
      Array.from(ticks, (tick) => tick * SERIES_VALUE_SCALE),
    );
  });

  it(
    "keeps everything when the history is short and a single tick when it has one",
    { timeout: budgetFor(HISTORY_LENGTH, MS_PER_TICK) },
    () => {
      expect(sampleHistory(history.slice(0, MAX_POINTS), HISTORY_LENGTH).ticks).toHaveLength(
        MAX_POINTS,
      );
      expect(
        Array.from(sampleHistory(history.slice(0, SINGLE_POINT_COUNT), MAX_POINTS).ticks),
      ).toEqual([0]);
      expect(() => sampleHistory(history, SINGLE_POINT_COUNT)).toThrow(RangeError);
    },
  );
});
