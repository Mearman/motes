import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as Blockly from "blockly/core";
import { checkDocument, printPython, printTypeScript } from "@mearman/motes/document";
import type { DocumentPath, MotesDocument } from "@mearman/motes/document";
import { describe, expect, it } from "vitest";
import { registerDocumentBlocks } from "../src/blocks/definitions.ts";
import { blockAt } from "../src/blocks/marks.ts";
import { loadDocument, readWorkspace } from "../src/blocks/workspace.ts";
import { editBlocks, editCode, editorState } from "../src/document-editor/controller.ts";
import type { CodeText } from "../src/document-editor/controller.ts";
import { pathAtCaret, spansOfPath } from "../src/document-editor/selection.ts";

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
const STATE = editorState(LIFE);
const { python: PYTHON, typescript: TYPESCRIPT } = STATE.code;
/** The statement that sets each cell, as each language writes its start. */
const SET = "me.set(cell.alive";
const SET_PATH = ["rules", 0, "body", 1] as const;

registerDocumentBlocks();

/** The offset of the first place a text holds a needle, which it must. */
function offsetOf(code: CodeText, needle: string): number {
  const offset = code.text.indexOf(needle);
  if (offset === -1) {
    throw new Error(`the text holds no "${needle}"`);
  }

  return offset;
}

/** The lines a path marks in a code view, trimmed, once each and in order. */
function linesOf(code: CodeText, path: DocumentPath): readonly string[] {
  const lines = code.text.split("\n");
  const lineOf = (offset: number): number => code.text.slice(0, offset).split("\n").length - 1;
  const marked = new Set(
    spansOfPath(code, path).flatMap(({ end, start }) => {
      const first = lineOf(start);

      return Array.from({ length: lineOf(end - 1) - first + 1 }, (_, index) => first + index);
    }),
  );

  return [...marked].toSorted((a, b) => a - b).map((line) => (lines[line] ?? "").trim());
}

describe("the node a caret in a code view is on", () => {
  it("is the innermost node holding the character after the caret, in either language", () => {
    for (const code of [TYPESCRIPT, PYTHON]) {
      expect(pathAtCaret(code, offsetOf(code, SET))).toEqual([...SET_PATH, "mote"]);
      const value = ["rules", 0, "body", 0, "value"];
      const path = pathAtCaret(code, offsetOf(code, "me.neighbours()"));
      expect(path?.slice(0, value.length)).toEqual(value);
    }
  });

  it("is the line's first node for a caret in its indentation and its last for one at its end", () => {
    for (const code of [TYPESCRIPT, PYTHON]) {
      const start = offsetOf(code, SET);
      const lineStart = code.text.lastIndexOf("\n", start) + 1;
      expect(lineStart).toBeLessThan(start);
      expect(pathAtCaret(code, lineStart)).toEqual([...SET_PATH, "mote"]);
      expect(pathAtCaret(code, code.text.indexOf("\n", start))?.slice(0, SET_PATH.length)).toEqual(
        SET_PATH,
      );
    }
  });

  it("is none on a blank line", () => {
    for (const code of [TYPESCRIPT, PYTHON]) {
      expect(pathAtCaret(code, code.text.indexOf("\n\n") + 1)).toBeUndefined();
    }
  });

  it("is found in text the user typed, wherever it was put", () => {
    const text = TYPESCRIPT.text.replaceAll("\n", "\n\n").replace(SET, `  ${SET}`);
    const typed = editCode(STATE, "typescript", text).code.typescript;
    expect(typed.text).toBe(text);
    expect(pathAtCaret(typed, offsetOf(typed, SET))).toEqual([...SET_PATH, "mote"]);
    const opened = editorState(LIFE, { language: "typescript", text }).code.typescript;
    expect(pathAtCaret(opened, offsetOf(opened, SET))).toEqual([...SET_PATH, "mote"]);
  });

  it("is none in text that is refused, whose nodes are not known", () => {
    const refused = editCode(STATE, "typescript", `${TYPESCRIPT.text}\nwhile (true) {}\n`);
    const code = refused.code.typescript;
    expect(pathAtCaret(code, offsetOf(code, SET))).toBeUndefined();
    expect(spansOfPath(code, SET_PATH)).toEqual([]);
  });
});

describe("the lines a node marks in a code view", () => {
  it("are the lines of the same statement in each language", () => {
    for (const code of [TYPESCRIPT, PYTHON]) {
      const lines = linesOf(code, SET_PATH);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(SET);
    }
  });

  it("are a whole rule for the rule", () => {
    expect(linesOf(TYPESCRIPT, ["rules", 0])[0]).toContain('life.rule("life"');
    expect(linesOf(TYPESCRIPT, ["rules", 0]).at(-1)).toBe("});");
    expect(linesOf(PYTHON, ["rules", 0])[0]).toContain('@life.rule("life"');
    expect(linesOf(PYTHON, ["rules", 0]).at(-1)).toContain(SET);
  });

  it("are the model's own lines for the model, not the whole program", () => {
    for (const code of [TYPESCRIPT, PYTHON]) {
      const lines = linesOf(code, []);
      expect(lines.some((line) => line.includes('model("life")'))).toBe(true);
      expect(lines.some((line) => line.includes("life.rule"))).toBe(false);
    }
  });

  it("are the nearest node holding one a language does not print", () => {
    expect(linesOf(TYPESCRIPT, [...SET_PATH, "absent"])).toEqual(linesOf(TYPESCRIPT, SET_PATH));
    expect(spansOfPath(TYPESCRIPT, ["absent"])).toEqual([]);
  });

  it("follow an edit in the blocks", () => {
    const document = { ...LIFE, name: "edited" };
    const { python } = editBlocks(STATE, { document, ok: true }).code;
    expect(python.spans).toEqual(printPython(document).spans);
  });

  it("are found for every block of a document, in both languages", () => {
    const workspace = new Blockly.Workspace();
    loadDocument(workspace, LIFE);
    const { paths } = readWorkspace(workspace);
    expect(paths.size).toBeGreaterThan(0);
    for (const path of paths.values()) {
      expect(spansOfPath(TYPESCRIPT, path), JSON.stringify(path)).not.toEqual([]);
      expect(spansOfPath(PYTHON, path), JSON.stringify(path)).not.toEqual([]);
    }
  });
});

describe("the block a caret is on", () => {
  it("is the block of the node at every character of either language that prints one", () => {
    const workspace = new Blockly.Workspace();
    loadDocument(workspace, LIFE);
    const { paths } = readWorkspace(workspace);
    for (const [code, printed] of [
      [TYPESCRIPT, printTypeScript(LIFE)],
      [PYTHON, printPython(LIFE)],
    ] as const) {
      expect(printed.spans.length).toBeGreaterThan(0);
      for (const { start } of printed.spans) {
        const path = pathAtCaret(code, start);
        expect(path).toBeDefined();
        const id = blockAt(paths, path ?? []);
        const block = id === undefined ? undefined : paths.get(id);
        // Only a comment and the model's own names are shown by a block that holds more than the node itself.
        expect(path?.slice(0, block?.length)).toEqual(block);
      }
    }
  });
});
