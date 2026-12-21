import { describe, expect, it } from "vitest";
import { createModelWorld } from "@mearman/motes-wasm";
import {
  buildOrbitalScene,
  buildTopopolisMesh,
  CUTAWAY_MODES,
  fnv1a64,
  orbitalScenePoint,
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
/** How many times the engine's own cost of a tick the test costs for each tick it runs, taken as the slowest of repeated runs on an idle host: each test projects the scene after its ticks. */
const PROJECTION_FACTOR = 1;
const FOCUS_SEGMENT = 900_000;
const SEGMENTS = 1_800_000;
const DISTANT_SEGMENT = 123_456;
const PICK_HEIGHT = -0.2;
const PICK_DISTANCE = -2;
const PICK_RAY = { direction: [0, 0, 1], origin: [0, PICK_HEIGHT, PICK_DISTANCE] } as const;

describe("Heaven's River deterministic web projection", () => {
  it(
    "projects orbital scene and picks segments/bodies cleanly without mutating the world",
    { timeout: budgetFor(RUN_TICKS, msPerTick("heavens-river") * PROJECTION_FACTOR) },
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
      expect(fnv1a64(world.serialise())).toBe(digestBefore);
    },
  );

  it(
    "builds 3D topopolis meshes across all cutaway modes, projects agents, and picks cells cleanly",
    { timeout: budgetFor(RUN_TICKS, msPerTick("heavens-river") * PROJECTION_FACTOR) },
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
        axisSizes: [SEGMENTS, 1, 1],
        globe: undefined,
        layers: [],
        modes: ["orbital", "topopolis", "slice"],
        topopolis: { dockSegments: [0], focusSegment: FOCUS_SEGMENT, segments: SEGMENTS },
        type: "ready",
      });
      expect(parsedReady.type).toBe("ready");
    },
  );
});
