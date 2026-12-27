import { describe, expect, it } from "vitest";
import type { Grow, MakeRoom } from "../src/document-editor/grow.ts";
import { PANE_MIN_PX, roomFor, viewsFor } from "../src/document-editor/panes.ts";

/** The least width the blocks and one code view fit side by side in. */
const SIDE_BY_SIDE_PX = PANE_MIN_PX.blocks + PANE_MIN_PX.typescript;
/** Pixels short of the width two views need. */
const SHORT_PX = 100;

describe("the views a command that lays the source out asks for", () => {
  it("asks for the blocks alone, whatever was chosen", () => {
    expect(viewsFor("blocks", ["python", "typescript", "blocks"])).toEqual(["blocks"]);
  });

  it("asks for the code view chosen most recently, the TypeScript before any was chosen", () => {
    expect(viewsFor("code", ["typescript", "python", "blocks"])).toEqual(["python"]);
    expect(viewsFor("code", ["blocks", "python"])).toEqual(["python"]);
    expect(viewsFor("code", ["blocks"])).toEqual(["typescript"]);
  });

  it("asks for the blocks beside that code view, the blocks chosen last so a narrow editor keeps them", () => {
    expect(viewsFor("split", ["typescript", "python", "blocks"])).toEqual(["python", "blocks"]);
    expect(viewsFor("split", ["blocks"])).toEqual(["typescript", "blocks"]);
  });
});

/** A place whose changes cannot be taken back, which the checks here do not ask of it. */
function undoable(change: () => void): () => void {
  change();

  return () => undefined;
}

/** A place whose width is fixed. */
const FIXED: Grow = {
  changes: [],
  measured: true,
  undoable,
  widest: undefined,
  room: 0,
  widen: () => {
    throw new Error("the place cannot be widened");
  },
};

/**
 * A change to the page that widens the editor's place.
 * @param label - What the change is called.
 * @param room - How many pixels wider the editor can be with it.
 * @returns The change.
 */
function change(label: string, room: number): MakeRoom {
  return {
    effect: label,
    label,
    make: () => {
      throw new Error("asking what it takes makes no change");
    },
    room,
  };
}

describe("the room views side by side need", () => {
  it("takes none where the editor is wide enough", () => {
    expect(roomFor(["typescript", "blocks"], SIDE_BY_SIDE_PX, undefined)).toEqual({ kind: "fits" });
  });

  it("asks for no room for a view alone, which is shown at any width", () => {
    expect(roomFor(["blocks"], 1, undefined)).toEqual({ kind: "fits" });
  });

  it("widens the editor's place by what it lacks when the place can grow that far", () => {
    const grow = { ...FIXED, changes: [change("hide", SHORT_PX)], room: SHORT_PX };
    expect(roomFor(["typescript", "blocks"], SIDE_BY_SIDE_PX - SHORT_PX, grow)).toEqual({
      kind: "widen",
      pixels: SHORT_PX,
    });
  });

  it("makes room by the first change that reaches when the place cannot grow far enough on its own", () => {
    const reaches = change("move", SHORT_PX);
    const grow = {
      ...FIXED,
      changes: [change("hide", SHORT_PX - 1), reaches, change("both", SHORT_PX + 1)],
      room: SHORT_PX - 1,
    };
    expect(roomFor(["typescript", "blocks"], SIDE_BY_SIDE_PX - SHORT_PX, grow)).toEqual({
      change: reaches,
      kind: "make",
      pixels: SHORT_PX,
    });
  });

  it("says no room can be made when no change reaches, or the place's width is fixed", () => {
    const grow = { ...FIXED, changes: [change("hide", SHORT_PX - 1)], room: SHORT_PX - 1 };
    const narrow = { kind: "narrow" };
    expect(roomFor(["typescript", "blocks"], SIDE_BY_SIDE_PX - SHORT_PX, grow)).toEqual(narrow);
    expect(roomFor(["typescript", "blocks"], SIDE_BY_SIDE_PX - SHORT_PX, undefined)).toEqual(
      narrow,
    );
  });
});
