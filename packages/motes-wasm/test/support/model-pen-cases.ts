import { expect } from "vitest";
import { createModelWorld } from "@mearman/motes-wasm";
import * as api from "@mearman/motes-wasm/model";
import { declare, HALF, SALT, SEED, SIDE, withWalkers } from "./model-probe.ts";

/** Where the two walkers of the pen probe start, on the probe's four by four torus. */
const STARTS: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 1],
];
/** A colour and a width a pen is given, and values a pen refuses. */
const COLOUR = 2;
const WIDTH = 0.5;
const FRACTION = 1.5;
/** The centre of the last cell along the probe's torus, and the seam half a cell past it. */
const LAST_CENTRE = SIDE - 1;
const SEAM = LAST_CENTRE + HALF;

/** The setup of a probe whose walkers keep the pens they start with. */
const KEEP_PENS = (): void => undefined;

/** A stroke reduced to the parts a case compares. */
interface Drawn {
  readonly start: readonly number[];
  readonly end: readonly number[];
  readonly colour: number;
  readonly width: number;
}

/**
 * The probe with two walkers that each step one cell across every tick in a synchronous rule, after `before` has acted on the visited walker.
 * @param before - What the rule does to the walker before it steps.
 * @param pens - What the setup does to the walkers' pens once it has placed them.
 * @returns The probe.
 */
function stepping(
  before: (me: api.Mote<{ energy: api.FieldSpec }>) => void,
  pens: (walker: ReturnType<typeof declare>["walker"]) => void,
): ReturnType<typeof declare> {
  const probe = declare();
  probe.m.setup(SALT, () => {
    for (const start of STARTS) {
      api.spawn(probe.walker, {}, start);
    }
    pens(probe.walker);
  });
  probe.m.rule("step", probe.walker, "synchronous", (me) => {
    before(me);
    me.moveTo([api.coordinate(me.position, 0) + 1, api.coordinate(me.position, 1)]);
  });

  return probe;
}

/**
 * The parts of a world's strokes a case compares.
 * @param world - A built world.
 * @returns Each stroke's ends, colour and width, in the order drawn.
 */
function drawn(world: ReturnType<api.Model["build"]>): Drawn[] {
  return world.strokes().map(({ colour, end, start, width }) => ({ colour, end, start, width }));
}

/**
 * A stroke one cell across from a cell centre, in the default colour and width unless given.
 * @param from - Where it starts.
 * @param pen - The colour and width it is drawn with.
 * @returns The stroke.
 */
function across(
  from: readonly [number, number],
  pen: Readonly<{ colour: number; width: number }> = { colour: 0, width: 1 },
): Drawn {
  const [x, y] = from;

  return { ...pen, end: [x + 1, y], start: [x, y] };
}

/** The hand-written cases of the model API's pen members, keyed by `scope.typescript`. */
export const PEN_CASES: Readonly<Record<string, () => void>> = {
  "mote.clearDrawing": () => {
    const probe = stepping((me) => {
      me.penDown();
      if (api.tick() === 1 && me.slot === 0) {
        me.clearDrawing();
      }
    }, KEEP_PENS);
    const world = probe.m.build(SEED);
    world.step(2);
    // The clear lands as the synchronous pass ends: the first walker's stroke of the first tick goes, its stroke of the second stays.
    const [first, second] = STARTS.map(([x, y]): [number, number] => [x + 1, y]);
    if (first === undefined || second === undefined) {
      throw new Error("the probe has two walkers");
    }
    expect(drawn(world)).toStrictEqual([across([1, 1]), across(first), across(second)]);
    probe.m.metric("cleared", () => {
      probe.walker.at(0).clearDrawing();

      return 0;
    });
    expect(() => probe.m.build(SEED).metrics()).toThrow(Error);
  },
  "mote.penDown": () => {
    const probe = stepping(
      (me) => {
        if (me.slot === 0) {
          me.penDown();
        }
      },
      (walker) => {
        walker.at(1).penDown();
      },
    );
    const world = probe.m.build(SEED);
    expect(world.strokes()).toStrictEqual([]);
    world.step();
    expect(drawn(world)).toStrictEqual([across([0, 0]), across([1, 1])]);
    const other = withWalkers(STARTS);
    other.m.rule("reach", other.walker, "sequential", () => {
      other.walker.at(1).penDown();
    });
    expect(() => {
      other.m.build(SEED).step();
    }).toThrow(Error);
  },
  "mote.penUp": () => {
    const probe = stepping(
      (me) => {
        if (me.slot === 1) {
          me.penUp();
        }
      },
      (walker) => {
        walker.at(0).penDown();
        walker.at(1).penDown();
      },
    );
    const world = probe.m.build(SEED);
    world.step();
    expect(drawn(world)).toStrictEqual([across([0, 0])]);
  },
  "mote.setPenColour": () => {
    const probe = stepping((me) => {
      me.penDown();
      me.setPenColour(COLOUR + me.slot);
    }, KEEP_PENS);
    const world = probe.m.build(SEED);
    world.step();
    expect(drawn(world)).toStrictEqual([
      across([0, 0], { colour: COLOUR, width: 1 }),
      across([1, 1], { colour: COLOUR + 1, width: 1 }),
    ]);
    const refused = stepping((me) => {
      me.setPenColour(FRACTION);
    }, KEEP_PENS);
    expect(() => {
      refused.m.build(SEED).step();
    }).toThrow(RangeError);
  },
  "mote.setPenWidth": () => {
    const probe = stepping((me) => {
      me.penDown();
      me.setPenWidth(WIDTH + me.slot);
    }, KEEP_PENS);
    const world = probe.m.build(SEED);
    world.step();
    expect(drawn(world)).toStrictEqual([
      across([0, 0], { colour: 0, width: WIDTH }),
      across([1, 1], { colour: 0, width: WIDTH + 1 }),
    ]);
    const refused = stepping((me) => {
      me.setPenWidth(0);
    }, KEEP_PENS);
    expect(() => {
      refused.m.build(SEED).step();
    }).toThrow(RangeError);
  },
  "world.strokes": () => {
    const probe = stepping((me) => {
      me.penDown();
    }, KEEP_PENS);
    const world = probe.m.build(SEED);
    world.step();
    const [stroke] = world.strokes();
    expect(stroke?.tick).toBe(0);
    expect(stroke?.start).toStrictEqual([0, 0]);
    // Across the seam of the torus the stroke is split in two, the shorter way round.
    world.step(2);
    const crossing = world.strokes().filter((each) => each.tick === 2);
    expect(crossing.map((each) => [each.start, each.end])).toStrictEqual([
      [
        [2, 0],
        [LAST_CENTRE, 0],
      ],
      [
        [LAST_CENTRE, 1],
        [SEAM, 1],
      ],
      [
        [SEAM - SIDE, 1],
        [0, 1],
      ],
    ]);
    const restored = probe.m.build(SEED);
    restored.restore(world.serialise());
    expect(restored.strokes()).toStrictEqual(world.strokes());
    using registered = createModelWorld("life", {}, SEED);
    registered.run(1);
    expect(registered.strokes()).toStrictEqual([]);
  },
};
