import { describe, expect, it } from "vitest";
import { createModelWorld } from "@mearman/motes-wasm";
import {
  buildOrbitalScene,
  buildTopopolisMesh,
  CUTAWAY_MODES,
  fnv1a64,
  orbitalScenePoint,
  projectOrbitalAgents,
  parseRequest,
  parseResponse,
  pickOrbital,
  pickTopopolisCell,
  projectTopopolisAgents,
  topopolisCellCoords,
} from "../src/web/index.ts";
import { budgetFor } from "./support/test-budget.ts";
import { msPerTick } from "./support/model-costs.ts";

const SEED = 7;
const RUN_TICKS = 5;
const FOCUS_SEGMENT = 900_000;
const SEGMENTS = 1_800_000;
const DISTANT_SEGMENT = 123_456;
const PICK_HEIGHT = -0.2;
const PICK_DISTANCE = -2;
const PICK_RAY = { direction: [0, 0, 1], origin: [0, PICK_HEIGHT, PICK_DISTANCE] } as const;

/** A step short enough that the scene is straight along it. */
const STEP_AU = 1e-6;
/** The digits a direction is compared to, which a mark's single precision and the step leave. */
const DIRECTION_DIGITS = 5;
const DIMENSIONS = 3;
/** Places on either side of the radius the outer system is compressed beyond, in astronomical units. */
const PLACES = {
  "the inner system": { x: 0.1, y: 0.2, z: 0.05 },
  "the outer system": { x: -30, y: 12, z: 4 },
};
const HEADING = { x: 0.3, y: -0.8, z: 0.5 };

describe("a heading among the bodies of an orbital view", () => {
  for (const [where, place] of Object.entries(PLACES)) {
    it(`points where the mark is about to move in ${where}`, () => {
      const layer = { colour: { by: "class", class: 1 }, kind: "probe", label: "Probes" } as const;
      const frame = {
        activeSegments: [],
        agents: [
          {
            colour: [],
            heading: Object.values(HEADING),
            positions: Object.values(place),
            size: [],
            slots: [0],
          },
        ],
        bodies: [],
        dockSegments: [],
        knotCenterline: [],
        lightSignals: [],
        tick: 0,
      };
      const [drawn] = projectOrbitalAgents(frame, [{ ...layer, heading: ["a", "b", "c"] }], []);
      const { dx, dy, dz } = drawn?.marks ?? {};
      const [from, to] = [-1, 1].map((sign) =>
        orbitalScenePoint([
          place.x + sign * STEP_AU * HEADING.x,
          place.y + sign * STEP_AU * HEADING.y,
          place.z + sign * STEP_AU * HEADING.z,
        ]),
      );
      if (from === undefined || to === undefined) {
        throw new Error("a step has two ends");
      }
      const moved = [to[0] - from[0], to[1] - from[1], to[2] - from[2]] as const;
      const length = Math.hypot(...moved);
      const shown = [dx?.[0] ?? 0, dy?.[0] ?? 0, dz?.[0] ?? 0] as const;
      const reach = Math.hypot(...shown);
      moved.forEach((step, axis) => {
        expect((shown[axis] ?? 0) / reach).toBeCloseTo(step / length, DIRECTION_DIGITS);
      });
    });
  }

  it("refuses a frame without the layer", () => {
    const layer = { colour: { by: "class", class: 1 }, kind: "probe", label: "Probes" } as const;
    const frame = {
      activeSegments: [],
      agents: [],
      bodies: [],
      dockSegments: [],
      knotCenterline: [],
      lightSignals: [],
      tick: 0,
    };
    expect(() => projectOrbitalAgents(frame, [layer], [])).toThrow(RangeError);
  });
});

describe("Heaven's River deterministic web projection", () => {
  it(
    "projects orbital scene and picks segments/bodies cleanly without mutating the world",
    { timeout: budgetFor(RUN_TICKS, msPerTick("heavens-river")) },
    () => {
      using world = createModelWorld("heavens-river", {}, SEED);
      world.run(RUN_TICKS);
      const digestBefore = fnv1a64(world.serialise());
      const orbital = world.orbitalFrame();
      if (orbital === undefined) {
        throw new Error("heavens-river must provide orbitalFrame");
      }
      const scene = buildOrbitalScene(orbital, "dark");
      expect(scene.bodyPositions.length).toBeGreaterThan(0);
      expect(scene.knotPositions.length).toBeGreaterThan(0);
      expect(scene.orbitPositions.length).toBeGreaterThan(0);

      const starHit = pickOrbital({ direction: [0, 0, -1], origin: [0, 0, 2] }, orbital, SEGMENTS);
      expect(starHit?.kind).toBe("body");

      const samplePt = orbital.knotCenterline[0];
      if (samplePt === undefined) {
        throw new Error("missing knot sample");
      }
      const targetScene = orbitalScenePoint(samplePt);
      const knotHit = pickOrbital(
        { direction: [0, -1, 0], origin: [targetScene[0], targetScene[1] + 2, targetScene[2]] },
        orbital,
        SEGMENTS,
      );
      expect(knotHit).toBeDefined();

      // Every layer has its marks, and those of a layer whose motes fly in the star system stand where they are.
      const drawn = projectOrbitalAgents(orbital, world.agentLayers, []);
      expect(drawn.map(({ index }) => index)).toEqual([...world.agentLayers.keys()]);
      const [patrols] = drawn;
      const { positions } = world.agentData(0);
      const [x = 0, y = 0, z = 0] = positions;
      expect(patrols?.marks.x).toHaveLength(positions.length / DIMENSIONS);
      expect([patrols?.marks.x[0], patrols?.marks.y[0], patrols?.marks.z[0]]).toEqual(
        orbitalScenePoint([x, y, z]).map(Math.fround),
      );
      expect(
        projectOrbitalAgents(orbital, world.agentLayers, [0]).map(({ index }) => index),
      ).toEqual([...world.agentLayers.keys()].slice(1));
      expect(fnv1a64(world.serialise())).toBe(digestBefore);
    },
  );

  it(
    "builds 3D topopolis meshes across all cutaway modes, projects agents, and picks cells cleanly",
    { timeout: budgetFor(RUN_TICKS, msPerTick("heavens-river")) },
    () => {
      using world = createModelWorld("heavens-river", {}, SEED);
      world.run(RUN_TICKS);
      const digestBefore = fnv1a64(world.serialise());
      const focused = world.segmentFrame(FOCUS_SEGMENT, "water");
      const distant = world.segmentFrame(DISTANT_SEGMENT, "elevation");
      if (focused === undefined || distant === undefined) {
        throw new Error("heavens-river must provide segmentFrame");
      }
      expect(focused.isFocused).toBe(true);
      expect(distant.isFocused).toBe(false);

      const counts = CUTAWAY_MODES.map(
        (cutaway) => buildTopopolisMesh(focused, cutaway, "dark").cells.length,
      );
      const [exterior = 0, cutaway = 0, interior = 0] = counts;
      /* Hiding sectors shrinks the shell, but the cutaway and interior also draw the inner baffle, so the cutaway's
       11 visible sectors (and baffle) outnumber the full 16-sector exterior and the interior's 8 sectors with baffle. */
      expect(cutaway).toBeGreaterThan(exterior);
      expect(cutaway).toBeGreaterThan(interior);
      expect(interior).toBeGreaterThan(0);

      const mesh = buildTopopolisMesh(focused, "cutaway", "dark");
      const hitCell = pickTopopolisCell(PICK_RAY, mesh);
      expect(hitCell).toBeDefined();
      if (hitCell !== undefined) {
        const coords = topopolisCellCoords(hitCell, focused);
        expect(coords.axial).toBeGreaterThanOrEqual(0);
        expect(coords.axial).toBeLessThan(focused.axialCells);
      }

      const projected = projectTopopolisAgents(focused, world.agentLayers, [], "cutaway");
      expect(projected.some((layer) => layer.marks.x.length > 0)).toBe(true);
      expect(fnv1a64(world.serialise())).toBe(digestBefore);

      const parsedReq = parseRequest({
        type: "view",
        view: {
          axes: [0, 1],
          cells: true,
          cutaway: "interior",
          fixed: [FOCUS_SEGMENT, 0, 0],
          hiddenAgents: [],
          layer: 0,
          segment: DISTANT_SEGMENT,
        },
      });
      expect(parsedReq.type).toBe("view");

      const parsedReady = parseResponse({
        agentLayers: [],
        layers: [],
        spaces: [
          {
            axisSizes: [SEGMENTS, 1, 1],
            globe: undefined,
            modes: ["orbital", "topopolis", "slice"],
            space: world.space().spaceKind,
            topopolis: { dockSegments: [0], focusSegment: FOCUS_SEGMENT, segments: SEGMENTS },
          },
        ],
        type: "ready",
      });
      expect(parsedReady.type).toBe("ready");
    },
  );
});
