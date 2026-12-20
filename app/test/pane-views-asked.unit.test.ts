import { describe, expect, it } from "vitest";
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

describe("the room views side by side need", () => {
  it("takes none where the editor is wide enough", () => {
    expect(roomFor(["typescript", "blocks"], SIDE_BY_SIDE_PX, 0, 0)).toEqual({ kind: "fits" });
  });

  it("asks for no room for a view alone, which is shown at any width", () => {
    expect(roomFor(["blocks"], 1, 0, 0)).toEqual({ kind: "fits" });
  });

  it("widens the editor's place by what it lacks when the place can grow that far", () => {
    expect(roomFor(["typescript", "blocks"], SIDE_BY_SIDE_PX - SHORT_PX, SHORT_PX, 0)).toEqual({
      kind: "widen",
      pixels: SHORT_PX,
    });
  });

  it("makes room by the wider change when the place cannot grow far enough on its own", () => {
    expect(
      roomFor(["typescript", "blocks"], SIDE_BY_SIDE_PX - SHORT_PX, SHORT_PX - 1, SHORT_PX),
    ).toEqual({ kind: "make", pixels: SHORT_PX });
  });

  it("says no room can be made when neither change reaches", () => {
    expect(
      roomFor(["typescript", "blocks"], SIDE_BY_SIDE_PX - SHORT_PX, SHORT_PX - 1, SHORT_PX - 1),
    ).toEqual({ kind: "narrow" });
  });
});
