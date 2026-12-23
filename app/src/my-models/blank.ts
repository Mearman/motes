import type { MotesDocument } from "@mearman/motes/document";
import { DOCUMENT_VERSION } from "@mearman/motes/document";

/** The least, first and greatest side of the blank model's grid, in cells. */
const SIDE = { def: 48, max: 256, min: 8 } as const;

/** The document a new block model starts from: one parameter, the side of a square torus, one kind of patch with a field the stage draws, and an empty setup and rule to drag blocks into. */
export const BLANK_DOCUMENT: MotesDocument = {
  agentLayers: [],
  kinds: [{ fields: [{ id: "on", init: 0, t: "u8" }], id: "cell", patch: true }],
  layers: [{ field: "on", kind: "cell", label: "On", palette: "binary", range: [0, 1] }],
  metrics: [],
  name: "my-model",
  params: [{ ...SIDE, id: "size", t: "int" }],
  routines: [],
  rules: [{ body: [], mode: "sync", name: "step", on: "cell" }],
  setup: { body: [], salt: 1 },
  space: {
    edge: "torus",
    nbr: "moore",
    sizes: [
      { k: "param", name: "size" },
      { k: "param", name: "size" },
    ],
  },
  title: "My model",
  v: DOCUMENT_VERSION,
};
