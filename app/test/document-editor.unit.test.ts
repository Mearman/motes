import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkDocument, documentHash, printPython, printTypeScript } from "@mearman/motes/document";
import type { MotesDocument } from "@mearman/motes/document";
import { describe, expect, it } from "vitest";
import { editable, editBlocks, editCode, editorState } from "../src/document-editor/controller.ts";
import { linkLetters } from "../src/document-editor/pane-choice.ts";
import {
  fitsMultiplePanes,
  MIN_TWO_PANES_PX,
  PANE_MIN_PX,
  paneLetters,
  panesOfLetters,
  pickPane,
  replacedByToggle,
  shownPanes,
  togglePane,
  withoutBlocks,
  toggleShownPane,
  turningOn,
} from "../src/document-editor/panes.ts";

function readDocument(name: string): MotesDocument {
  const raw: unknown = JSON.parse(
    readFileSync(
      join(import.meta.dirname, "..", "..", "src", "models", "documents", `${name}.json`),
      "utf8",
    ),
  );
  const result = checkDocument(raw);
  if (!result.ok) {
    throw new Error(`${name} is not a valid document`);
  }

  return result.document;
}

const LIFE = readDocument("life");
/** Where the layout test puts the setup hat, in workspace units. */
const MOVED = { setup: { x: 300, y: 40 } } as const;

describe("the editor's one document", () => {
  it("prints both code views from the document", () => {
    const state = editorState(LIFE);
    expect(state.code.typescript.text).toBe(printTypeScript(LIFE).text);
    expect(state.code.python.text).toBe(printPython(LIFE).text);
  });

  it("updates the code views from an edit in the blocks", () => {
    const edited = { ...LIFE, name: "edited" };
    const state = editBlocks(editorState(LIFE), { document: edited, ok: true });
    expect(state.document).toBe(edited);
    expect(state.code.typescript.text).toBe(printTypeScript(edited).text);
    expect(state.code.python.text).toBe(printPython(edited).text);
  });

  it("updates the document and the other code view from an edit in TypeScript, keeping the text as typed", () => {
    const text = printTypeScript(LIFE).text.replace('model("life")', 'model("changed")');
    const state = editCode(editorState(LIFE), "typescript", text);
    expect(state.document.name).toBe("changed");
    expect(state.code.typescript.text).toBe(text);
    expect(state.code.python.text).toBe(printPython(state.document).text);
    expect(state.refused).toBeUndefined();
  });

  it("updates the document and the TypeScript from an edit in Python", () => {
    const text = printPython(LIFE).text.replace('model("life")', 'model("changed")');
    const state = editCode(editorState(LIFE), "python", text);
    expect(state.document.name).toBe("changed");
    expect(state.code.typescript.text).toBe(printTypeScript(state.document).text);
  });

  it("leaves the document and the other views alone for text outside the dialect, and locks them until it is fixed", () => {
    const start = editorState(LIFE);
    const state = editCode(start, "typescript", `${start.code.typescript.text}\nwhile (true) {}\n`);
    expect(state.document).toBe(LIFE);
    expect(state.code.python).toBe(start.code.python);
    expect(state.code.typescript.diagnostics.length).toBeGreaterThan(0);
    expect(editable(state, "typescript")).toBe(true);
    expect(editable(state, "python")).toBe(false);
    expect(editable(state, "blocks")).toBe(false);
    const fixed = editCode(state, "typescript", start.code.typescript.text);
    expect(fixed.refused).toBeUndefined();
    expect(documentHash(fixed.document)).toBe(documentHash(LIFE));
  });

  it("does not reprint the other views for an edit that changes only spacing", () => {
    const start = editorState(LIFE);
    const spaced = start.code.typescript.text.replace("\n\n", "\n\n\n");
    const state = editCode(start, "typescript", spaced);
    expect(state.code.typescript.text).toBe(spaced);
    expect(state.code.python).toBe(start.code.python);
  });

  it("keeps the blocks where they were put through an edit in the code", () => {
    const moved = { ...LIFE, ui: MOVED };
    const text = printTypeScript(moved).text.replace('model("life")', 'model("changed")');
    const state = editCode(editorState(moved), "typescript", text);
    expect(state.document.ui).toEqual(MOVED);
  });

  it("locks the code views while the blocks hold a refused edit, and frees them when it is undone", () => {
    const refused = editBlocks(editorState(LIFE), {
      diagnostics: [{ message: "a broken edit", path: ["name"], rule: "schema" }],
      ok: false,
    });
    expect(refused.document).toBe(LIFE);
    expect(editable(refused, "typescript")).toBe(false);
    expect(editable(refused, "blocks")).toBe(true);
    expect(editBlocks(refused, { document: LIFE, ok: true }).refused).toBeUndefined();
  });
});

describe("the views shown", () => {
  it("turns views on last, and never turns off the last one", () => {
    expect(togglePane(["blocks"], "python")).toEqual(["blocks", "python"]);
    expect(togglePane(["blocks", "python"], "blocks")).toEqual(["python"]);
    expect(togglePane(["python"], "python")).toEqual(["python"]);
  });

  it("shows as many chosen views as fit at their least widths, dropping the least recently chosen, in the fixed order", () => {
    const chosen = ["python", "typescript", "blocks"] as const;
    const all = PANE_MIN_PX.blocks + PANE_MIN_PX.typescript + PANE_MIN_PX.python;
    expect(shownPanes(chosen, all)).toEqual(["blocks", "typescript", "python"]);
    expect(shownPanes(chosen, all - 1)).toEqual(["blocks", "typescript"]);
    expect(shownPanes(chosen, PANE_MIN_PX.blocks + PANE_MIN_PX.typescript - 1)).toEqual(["blocks"]);
    expect(shownPanes(chosen, PANE_MIN_PX.blocks / 2)).toEqual(["blocks"]);
    expect(shownPanes(["blocks", "python"], PANE_MIN_PX.python)).toEqual(["python"]);
    expect(shownPanes(["python", "blocks", "typescript"], MIN_TWO_PANES_PX)).toEqual([
      "typescript",
      "python",
    ]);
  });

  it("shows the code in place of blocks there is no height for: the other views shown, else the code chosen most recently, else the TypeScript", () => {
    expect(withoutBlocks(["blocks", "typescript"], ["blocks", "typescript"])).toEqual([
      "typescript",
    ]);
    expect(withoutBlocks(["blocks"], ["python", "blocks"])).toEqual(["python"]);
    expect(withoutBlocks(["blocks"], ["python", "typescript", "blocks"])).toEqual(["typescript"]);
    expect(withoutBlocks(["blocks"], ["blocks"])).toEqual(["typescript"]);
    expect(withoutBlocks(["typescript", "python"], ["blocks", "typescript", "python"])).toEqual([
      "typescript",
      "python",
    ]);
  });

  it("knows when at least the two narrowest views fit side by side", () => {
    const extra = 100;
    expect(fitsMultiplePanes(0)).toBe(false);
    expect(fitsMultiplePanes(MIN_TWO_PANES_PX - 1)).toBe(false);
    expect(fitsMultiplePanes(MIN_TWO_PANES_PX)).toBe(true);
    expect(fitsMultiplePanes(MIN_TWO_PANES_PX + extra)).toBe(true);
  });

  it("brings a picked view to the front while keeping earlier choices behind it", () => {
    expect(pickPane(["python", "typescript", "blocks"], "typescript")).toEqual([
      "python",
      "blocks",
      "typescript",
    ]);
    expect(pickPane(["typescript"], "blocks")).toEqual(["typescript", "blocks"]);
  });

  it("toggles against the views actually shown without resurrecting hidden views", () => {
    expect(
      toggleShownPane(["python", "typescript", "blocks"], ["blocks", "typescript"], "typescript"),
    ).toEqual(["blocks"]);
    expect(
      toggleShownPane(["python", "typescript", "blocks"], ["blocks", "typescript"], "blocks"),
    ).toEqual(["typescript"]);
    expect(toggleShownPane(["python", "typescript", "blocks"], ["blocks"], "blocks")).toEqual([
      "python",
      "typescript",
      "blocks",
    ]);
    expect(toggleShownPane(["python", "typescript", "blocks"], ["blocks"], "typescript")).toEqual([
      "blocks",
      "typescript",
    ]);
    expect(
      toggleShownPane(["python", "typescript", "blocks"], ["blocks", "typescript"], "python"),
    ).toEqual(["typescript", "blocks", "python"]);
  });

  it("turns a view on beside the others where it fits, widens the editor where its place has the room, and otherwise asks before any view makes way", () => {
    const chosen = ["python", "typescript", "blocks"] as const;
    const shown = ["blocks", "typescript"] as const;
    const all = PANE_MIN_PX.blocks + PANE_MIN_PX.typescript + PANE_MIN_PX.python;
    const twoViewWidth = PANE_MIN_PX.blocks + PANE_MIN_PX.typescript;
    const lacking = all - twoViewWidth;
    expect(turningOn({ chosen, room: 0, shown, width: all }, "python")).toEqual({ kind: "fits" });
    expect(turningOn({ chosen, room: lacking, shown, width: twoViewWidth }, "python")).toEqual({
      kind: "widen",
      pixels: lacking,
    });
    expect(turningOn({ chosen, room: lacking - 1, shown, width: twoViewWidth }, "python")).toEqual({
      kind: "choose",
      lacking,
      replaced: ["typescript"],
    });
    expect(turningOn({ chosen, room: 0, shown, width: twoViewWidth }, "python")).toMatchObject({
      kind: "choose",
    });
  });

  it("reports which shown views turning on another view would displace for want of width", () => {
    const midWidth = 800;
    const twoViewWidth = 892;
    expect(
      replacedByToggle(["typescript", "python"], ["typescript", "python"], "blocks", midWidth),
    ).toEqual(["typescript", "python"]);
    expect(
      replacedByToggle(
        ["python", "typescript", "blocks"],
        ["blocks", "typescript"],
        "python",
        twoViewWidth,
      ),
    ).toEqual(["typescript"]);
    expect(
      replacedByToggle(
        ["python", "typescript", "blocks"],
        ["blocks", "typescript"],
        "blocks",
        twoViewWidth,
      ),
    ).toEqual([]);
    expect(
      replacedByToggle(
        ["python", "typescript", "blocks"],
        ["blocks", "typescript"],
        "python",
        PANE_MIN_PX.blocks + PANE_MIN_PX.typescript + PANE_MIN_PX.python,
      ),
    ).toEqual([]);
  });

  it("writes and reads the views as the link's letters", () => {
    expect(paneLetters(["python", "blocks"])).toBe("bp");
    expect(panesOfLetters("btp")).toEqual(["blocks", "typescript", "python"]);
    expect(panesOfLetters(paneLetters(["typescript"]))).toEqual(["typescript"]);
  });
});

describe("the views in a link", () => {
  it("names the views shown only when they are not what the first visit shows at that width, and reads back what it names", () => {
    expect(linkLetters({ byDefault: ["blocks"], shown: ["blocks"] })).toBeUndefined();
    expect(linkLetters({ byDefault: ["blocks"], shown: ["python"] })).toBe("p");
    expect(
      linkLetters({ byDefault: ["blocks", "typescript"], shown: ["typescript", "blocks"] }),
    ).toBeUndefined();
    expect(
      panesOfLetters(linkLetters({ byDefault: ["blocks"], shown: ["python", "blocks"] }) ?? ""),
    ).toEqual(["blocks", "python"]);
  });
});
