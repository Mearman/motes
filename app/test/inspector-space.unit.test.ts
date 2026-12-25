// @vitest-environment jsdom
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import type { SpaceKind, Values } from "@mearman/motes-wasm";
import { parseResponse } from "@mearman/motes/web";
import type { DrawnSpace, ReadyResponse, WorkerResponse } from "@mearman/motes/web";
import { findModel } from "../src/catalogue.ts";
import { InspectorPanel } from "../src/components/model-panels.tsx";
import { drawnSpace } from "../src/components/world-view/view-model.ts";
import { createRunner } from "../src/runner.ts";
import { loadPrintedModel } from "../src/runtime/printed-model.ts";
import { LayoutProvider } from "../src/workbench/layout.tsx";
import { mount } from "./support/mount.ts";

const SEED = 1;
/** The registered model whose page the panel is drawn for; the panel takes only its title and summary. */
const SHOWN = "life";

/** The registered model with the parameter that sets its space's size, or a program written with the model API. */
type ExampleWorld =
  { readonly model: string; readonly values: Values } | { readonly source: string };

/** A world whose first layer is drawn on a space of a kind, and the rows about its space the inspector shows. */
interface Example {
  readonly world: ExampleWorld;
  readonly rows: Readonly<Record<string, string>>;
}

/** A program whose first tier is a star system and whose second is the topopolis of three segments the system holds, with a layer of each. */
const ORBITAL_SYSTEM_SOURCE = `import { model, u8 } from "@mearman/motes-wasm/model";
const m = model("system");
const sky = m.tier("sky");
const ring = m.tier("ring");
sky.ringSystem({
  bodies: [{ angle: 0, au: 0, kind: "star", name: "Sun", speed: 0 }],
  ring,
  sectors: 2,
  spin: 0,
  star: "Sun",
});
ring.topopolis(3, 1, 1, 1);
const body = sky.patches("body", { mark: u8(0) });
const segment = ring.patches("segment", { mark: u8(0) });
m.layer(body.mark, "Mark", "sequential", [0, 1]);
m.layer(segment.mark, "Segment", "sequential", [0, 1]);
export const build = m.build;
`;

/** For every kind of space the engine defines, a world whose first layer is drawn on one, and what the inspector says of it. Keyed by the `kind` of `SpaceKind`, so a kind added to the engine's union fails to compile here until it has a name. */
const EXAMPLES: Readonly<Record<SpaceKind["kind"], Example>> = {
  continuous: {
    // Its bins are 1.5 a side, so eight of them span an axis: the row gives the space's own extent.
    rows: { Space: "Continuous space, 12 × 12" },
    world: { model: "particles", values: { radius: 1.5, size: 12 } },
  },
  cubic: {
    rows: { Space: "Lattice, 9 × 9" },
    world: { model: "life", values: { size: 9 } },
  },
  geodesic: {
    rows: { Space: "Geodesic sphere, frequency 3" },
    world: { model: "planet", values: { size: 3 } },
  },
  hex: {
    rows: { Space: "Hexagonal lattice, 7 × 7" },
    world: { model: "hex-trails", values: { size: 7 } },
  },
  network: {
    rows: { Space: "Network, 1,500 nodes" },
    world: { model: "virus", values: { nodes: 1500 } },
  },
  orbitalSystem: {
    // A star system is drawn about the ring it holds, and a layer of its bodies is drawn on the system.
    rows: { Space: "Orbital system" },
    world: { source: ORBITAL_SYSTEM_SOURCE },
  },
  topopolis: {
    rows: { Segments: "1,800,000", Space: "Topopolis" },
    world: { model: "heavens-river", values: {} },
  },
};

/** The rows of the inspector's World table that say what the space is. */
const SPACE_ROWS: ReadonlySet<string> = new Set(["Lattice", "Segments", "Space"]);

/** A row of a table in the panel's markup: its name's cell and its value's. */
const ROW = /<tr[^>]*>\s*<th[^>]*>(.*?)<\/th>\s*<td[^>]*>(.*?)<\/td>/gsu;

/**
 * The text of a piece of markup.
 * @param markup - The markup.
 * @returns The text between its tags.
 */
function textOf(markup: string): string {
  return markup.replaceAll(/<[^>]*>/gu, "");
}

/**
 * What the worker says of a world once it has built it, as the page reads it: checked by the page's parser. It is not cloned on the way, as a message is, since the typed arrays of a clone made under jsdom are of another realm than the parser's.
 * @param world - The registered model or the program.
 * @returns The response.
 * @throws Error when the worker built nothing.
 */
async function readyOf(world: ExampleWorld): Promise<ReadyResponse> {
  const received: WorkerResponse[] = [];
  const handle = createRunner((response) => {
    received.push(response);
  });
  handle({
    model: "model" in world ? world.model : SHOWN,
    seed: SEED,
    ...("source" in world ? { source: world.source } : {}),
    tick: 0,
    type: "init",
    values: "values" in world ? world.values : {},
    view: { axes: [0, 1], cells: true, fixed: [], hiddenAgents: [], layer: 0 },
  });
  if ("source" in world) {
    // The runner builds a program once it has loaded, in a task after the load settles.
    await loadPrintedModel(world.source);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
  const [first] = received;
  if (first === undefined) {
    throw new Error("the worker answered nothing");
  }
  const parsed = parseResponse(first);
  if (parsed.type !== "ready") {
    throw new Error(`the worker answered ${JSON.stringify(parsed)}`);
  }

  return parsed;
}

/**
 * The inspector drawn before its first frame, as markup.
 * @param drawn - What the worker said of the space of the layer shown, or `undefined` before it has answered.
 * @returns The markup.
 * @throws Error when the page has no such model.
 */
function inspectorMarkup(drawn: DrawnSpace | undefined): string {
  const model = findModel(SHOWN);
  if (model === undefined) {
    throw new Error(`no model ${SHOWN}`);
  }

  const page = mount(
    createElement(
      LayoutProvider,
      null,
      createElement(InspectorPanel, {
        trace: async () => Promise.reject(new Error("nothing is traced here")),
        agentLayers: [],
        frame: undefined,
        model,
        onPickCell: () => undefined,
        readout: undefined,
        seed: SEED,
        shownLayer: undefined,
        tier: drawn?.tier,
        space: drawn?.space,
        topopolis: drawn?.topopolis,
      }),
    ),
  );
  const markup = page.container.innerHTML;
  page.unmount();

  return markup;
}

/**
 * The rows about the space in the inspector's World table.
 * @param drawn - What the worker said of the space of the layer shown, or `undefined` before it has answered.
 * @returns Each row's value by its name.
 */
function spaceRows(drawn: DrawnSpace | undefined): Readonly<Record<string, string>> {
  return Object.fromEntries(
    [...inspectorMarkup(drawn).matchAll(ROW)]
      .map(([, name = "", value = ""]): [string, string] => [textOf(name), textOf(value)])
      .filter(([name]) => SPACE_ROWS.has(name)),
  );
}

describe("what the inspector says of a world's space", () => {
  for (const [kind, { rows, world }] of Object.entries(EXAMPLES)) {
    it(`names a ${kind} space`, async () => {
      expect(spaceRows(drawnSpace(await readyOf(world), 0))).toEqual(rows);
    });
  }

  it("names the ring for the layer of a star system's ring", async () => {
    const ready = await readyOf({ source: ORBITAL_SYSTEM_SOURCE });
    expect(spaceRows(drawnSpace(ready, 1))).toEqual({ Segments: "3", Space: "Topopolis" });
  });

  it("claims no kind of space before the world is built", () => {
    expect(spaceRows(undefined)).toEqual({ Space: "Building" });
  });

  it("heads no list of metrics while there is none to list", () => {
    expect(textOf(inspectorMarkup(undefined))).toContain("World");
    expect(textOf(inspectorMarkup(undefined))).not.toContain("Metrics");
  });
});
