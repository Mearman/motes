import { describe, expect, test } from "vitest";
import { createContinuousSpace, createWorld, restoreWorld } from "@mearman/motes-wasm";
import type { SystemSpec, World, WorldSpec } from "@mearman/motes-wasm";

const ACROSS = 4;
const DOWN = 3;
const START = 0.5;
const STEP = 1.25;
const WIDTH = 0.75;
const COLOUR = 3;
/** The ticks the stepping walkers take: the third step crosses the seam. */
const STEPS = 3;
/** The tick on which the synchronous drawer clears its strokes and raises its pen. */
const CLEAR_TICK = 2;

/**
 * Walkers on a strip wrapped across and bounded down.
 * @param systems - The systems.
 * @returns The specification.
 */
function stripSpec(systems: readonly SystemSpec[]): WorldSpec {
  return {
    kinds: [{ anchored: false, fields: {}, name: "walker" }],
    seed: 1,
    space: createContinuousSpace({
      axes: [
        { extent: ACROSS, wrap: true },
        { extent: DOWN, wrap: false },
      ],
      bin: 1,
    }),
    systems,
  };
}

/**
 * Two walkers on the strip, each stepping across once a tick in a synchronous pass, so the drawing follows mote ids.
 * @returns The world at tick 0.
 */
function stepping(): World {
  const world = createWorld(
    stripSpec([
      {
        kind: "walker",
        mode: "synchronous",
        name: "step",
        run: (mote) => {
          const [x = 0, y = 0] = mote.position;
          mote.moveTo([x + STEP, y]);
        },
      },
    ]),
  );
  world.spawn("walker", { position: [START, 1] });
  world.spawn("walker", { position: [START, 2] });

  return world;
}

describe("pens and the drawing", () => {
  test("a mote starts with its pen up, in colour 0 and of width 1, and the world changes it", () => {
    const world = stepping();
    expect(world.pen("walker", 0)).toStrictEqual({ colour: 0, down: false, width: 1 });
    world.penDown("walker", 0);
    world.setPenColour("walker", 0, COLOUR);
    world.setPenWidth("walker", 0, WIDTH);
    expect(world.pen("walker", 0)).toStrictEqual({ colour: COLOUR, down: true, width: WIDTH });
    world.penUp("walker", 0);
    expect(world.pen("walker", 0).down).toBe(false);
    expect(() => {
      world.setPenWidth("walker", 0, 0);
    }).toThrow(RangeError);
    expect(() => {
      world.setPenWidth("walker", 0, Number.NaN);
    }).toThrow(RangeError);
    expect(() => {
      world.setPenColour("walker", 0, -1);
    }).toThrow(RangeError);
    expect(() => world.pen("walker", 2)).toThrow(RangeError);
    expect(() => world.pen("nothing", 0)).toThrow(RangeError);
    expect(world.strokes()).toStrictEqual([]);
  });

  test("a mote with its pen down draws each move, split at the seam, and clearing removes only its strokes", () => {
    const world = stepping();
    world.penDown("walker", 0);
    world.penDown("walker", 1);
    world.setPenColour("walker", 1, COLOUR);
    world.run(STEPS);
    const strokes = world.strokes();
    // Each walker crosses the seam on its third step, from 3 to 4.25, so that move draws two pieces.
    expect(strokes.map((stroke) => [stroke.mote, stroke.tick])).toStrictEqual([
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
      [0, 2],
      [0, 2],
      [1, 2],
      [1, 2],
    ]);
    expect(strokes[0]).toStrictEqual({
      colour: 0,
      end: [START + STEP, 1],
      mote: 0,
      start: [START, 1],
      tick: 0,
      width: 1,
    });
    expect(strokes[4]?.end).toStrictEqual([ACROSS, 1]);
    expect(strokes[5]?.start).toStrictEqual([0, 1]);
    expect(strokes[6]?.colour).toBe(COLOUR);
    world.clearDrawing("walker", 0);
    expect(world.strokes().map((stroke) => stroke.mote)).toStrictEqual([1, 1, 1, 1]);
  });

  test("a behaviour lowers, colours and widens its own pen and clears its own strokes, and a snapshot keeps the drawing", () => {
    const seen: { readonly colour: number; readonly down: boolean; readonly width: number }[] = [];
    const draw: SystemSpec = {
      kind: "walker",
      mode: "synchronous",
      name: "draw",
      run: (mote, context) => {
        if (context.tick === 0) {
          mote.penDown();
          mote.setPenColour(COLOUR);
          mote.setPenWidth(WIDTH);
        }
        if (context.tick === CLEAR_TICK) {
          mote.clearDrawing();
          mote.penUp();
        }
        seen.push(mote.pen);
        const [x = 0, y = 0] = mote.position;
        mote.moveTo([x + 1, y]);
      },
    };
    const world = createWorld(stripSpec([draw]));
    world.spawn("walker", { position: [START, 1] });
    world.run(CLEAR_TICK);
    expect(world.strokes()).toHaveLength(CLEAR_TICK);
    const restored = restoreWorld(stripSpec([]), world.serialise());
    expect(restored.strokes()).toStrictEqual(world.strokes());
    expect(restored.pen("walker", 0)).toStrictEqual({ colour: COLOUR, down: true, width: WIDTH });
    world.step();
    // The clear lands as the synchronous pass ends, and the move made with the pen up draws nothing.
    expect(world.strokes()).toStrictEqual([]);
    expect(seen).toStrictEqual([
      { colour: COLOUR, down: true, width: WIDTH },
      { colour: COLOUR, down: true, width: WIDTH },
      { colour: COLOUR, down: false, width: WIDTH },
    ]);
  });

  test("a behaviour's pen width that is not finite and positive is refused", () => {
    const world = createWorld(
      stripSpec([
        {
          kind: "walker",
          mode: "sequential",
          name: "bad",
          run: (mote) => {
            mote.setPenWidth(-1);
          },
        },
      ]),
    );
    world.spawn("walker", { position: [START, 1] });
    expect(() => {
      world.step();
    }).toThrow(RangeError);
  });
});
