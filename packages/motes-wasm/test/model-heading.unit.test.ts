import { describe, expect, it } from "vitest";
import * as api from "@mearman/motes-wasm/model";

const SIDE = 4;
const SEED = 1;
const SALT = 7;
const FIRST = { dx: 0, dy: 1 };
const SECOND = { dx: 2, dy: 1 };

describe("the heading of an agent layer", () => {
  it("lists the components of each mote together, the way the engine's readout does", () => {
    const m = api.model("heading");
    m.torus([SIDE, SIDE], "moore");
    const walker = m.agents("walker", { dx: api.f64(0), dy: api.f64(0) });
    m.setup(SALT, () => {
      api.spawn(walker, FIRST, api.position(0, 0));
      api.spawn(walker, SECOND, api.position(0, 0));
    });
    m.agentLayer(walker, "Walkers", { class: 0, heading: ["dx", "dy"] });
    using world = m.build(SEED);
    expect(Array.from(world.agentData(0).heading)).toStrictEqual([
      FIRST.dx,
      FIRST.dy,
      SECOND.dx,
      SECOND.dy,
    ]);
  });
});
