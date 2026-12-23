import type { RuleId } from "../../src/document/index.ts";
import type { Step } from "./documents.ts";

/** One edit to the Game of Life fixture. */
interface Edit {
  readonly path: readonly Step[];
  readonly value: unknown;
}

/** A way to break one rule: edits that make the Game of Life document violate it, and where the finding must point. */
interface Rejection {
  readonly edits: readonly Edit[];
  readonly path: readonly Step[];
}

/** The path of the Game of Life's rule's body. */
const RULE_BODY = ["rules", 0, "body"] as const;

/** A second tier, the sea, of one patches kind, after the Game of Life's own tier, named the land. */
const SEA_TIER: readonly Edit[] = [
  { path: ["tier"], value: "land" },
  {
    path: ["tiers"],
    value: [
      {
        id: "sea",
        kinds: [
          { fields: [{ exp: -4, id: "depth", init: 0, t: "conserved" }], id: "water", patch: true },
        ],
        rules: [],
        space: { edge: "torus", nbr: "moore", sizes: [2, 2] },
      },
    ],
  },
];
/** A coupling of the land to the sea with no ledger and the given steps before the sea steps. */
const COUPLING = (down: readonly unknown[], ledgers: readonly unknown[] = []): Edit => ({
  path: ["couplings"],
  value: [{ child: "sea", down, every: 1, ledgers, name: "tide", parent: "land", up: [] }],
});
/** A ring of segments and a window of three of them after the Game of Life's own tier, with the reporter of the segment each of the window's is and a projection of the given members beside them. */
const RING_TIERS = (projection: Readonly<Record<string, unknown>>): readonly Edit[] => [
  { path: ["tier"], value: "land" },
  {
    path: ["tiers"],
    value: ["ring", "window"].map((id) => ({
      id,
      kinds: [
        {
          fields: [{ id: `${id}_heat`, init: 0, t: "f64" }],
          id: `${id}_patch`,
          patch: true,
        },
      ],
      rules: [],
      space: { axial: 1, circ: 1, segments: 12, shape: "topopolis", shells: 1 },
    })),
  },
  {
    path: ["routines"],
    value: [
      {
        body: [],
        e: { k: "local", name: "seg" },
        gives: "number",
        id: "same",
        params: [{ name: "seg", t: "number" }],
        t: "reporter",
      },
    ],
  },
  { path: ["projection"], value: { ring: "ring", ...projection } },
];
/** A side of the Game of Life's grid past which it has more cells than a tick may visit. */
const VAST_SIDE = 1001;

/** The rejections of the rules of tiers, couplings and signals. */
export const TIER_REJECTIONS: Readonly<
  Record<
    Extract<
      RuleId,
      | "coupling-effect"
      | "dense-visit"
      | "focus-place"
      | "ledger-field"
      | "projection-field"
      | "projection-reporter"
      | "projection-window"
      | "signal-place"
      | "space-block"
      | "tier-kind"
      | "tier-structure"
      | "watermark-place"
      | "woken-place"
    >,
    Rejection
  >
> = {
  "coupling-effect": {
    edits: [...SEA_TIER, COUPLING([{ k: "let", name: "draw", value: { k: "random" } }])],
    path: ["couplings", 0, "down", 0, "value"],
  },
  "dense-visit": {
    edits: [{ path: ["space", "sizes"], value: [VAST_SIDE, VAST_SIDE] }],
    path: ["rules", 0, "on"],
  },
  "focus-place": {
    edits: [{ path: [...RULE_BODY, 2], value: { at: 0, id: 0, k: "focus", radius: 1 } }],
    path: [...RULE_BODY, 2],
  },
  "ledger-field": {
    edits: [
      ...SEA_TIER,
      COUPLING(
        [],
        [{ from: { field: "alive", kind: "cell" }, to: { field: "depth", kind: "water" } }],
      ),
    ],
    path: ["couplings", 0, "ledgers", 0],
  },
  "projection-field": {
    edits: RING_TIERS({ temperature: { field: "ring_heat", kind: "ring_patch" } }),
    path: ["projection", "temperature", "kind"],
  },
  "projection-reporter": {
    edits: RING_TIERS({
      elsewhere: [{ field: { field: "window_heat", kind: "window_patch" }, reporter: "same" }],
      segment: "same",
      window: "window",
    }),
    path: ["projection", "elsewhere", 0, "reporter"],
  },
  "projection-window": {
    edits: RING_TIERS({ window: "window" }),
    path: ["projection", "window"],
  },
  "signal-place": {
    edits: [{ path: ["metrics", 0, "e"], value: { channel: 5, k: "received" } }],
    path: ["metrics", 0, "e"],
  },
  "space-block": {
    edits: [{ path: ["metrics", 0, "e"], value: { from: 0, k: "lightDelay", to: 1 } }],
    path: ["metrics", 0, "e"],
  },
  "tier-kind": {
    edits: [
      ...SEA_TIER,
      {
        path: ["setup", "body", 1],
        value: { k: "let", name: "water_cells", value: { k: "count", kind: "water" } },
      },
    ],
    path: ["setup", "body", 1, "value", "kind"],
  },
  "tier-structure": {
    edits: [{ path: ["tier"], value: "land" }],
    path: ["tier"],
  },
  "watermark-place": {
    edits: [
      { path: ["setup", "body", 1], value: { cell: 0, k: "watermark", kind: "cell", tick: 0 } },
    ],
    path: ["setup", "body", 1],
  },
  "woken-place": {
    edits: [
      {
        path: ["setup", "body", 1],
        value: { k: "let", name: "awake", value: { k: "woken", kind: "cell" } },
      },
    ],
    path: ["setup", "body", 1, "value"],
  },
};
