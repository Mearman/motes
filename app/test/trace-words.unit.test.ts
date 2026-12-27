import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkDocument, parseTypeScript } from "@mearman/motes/document";
import type { DocumentPath, MotesDocument } from "@mearman/motes/document";
import { describe, expect, it } from "vitest";
import { failingModel } from "../../test/support/failing-models.ts";
import { blockWords } from "../src/blocks/step-words.ts";
import { failureText } from "../src/components/trace-panel.tsx";
import { blocksNote, codeNote } from "../src/document-editor/pane-note.ts";
import { editCode, editorState } from "../src/document-editor/controller.ts";
import { rulesSeenOn } from "../src/runtime/traced-program.ts";

/** What a trace of a tick that did not come to the cell followed holds. */
const TRACED = { omitted: 0, outcome: "traced", tick: 2, visited: 1, visits: [] } as const;
/** The cell a trace follows, and one the rule reaches after it. */
const FOLLOWED = 5;
const LATER = 9;
const FAILURE = "pick needs a non-empty list";

function documentOf(source: string): MotesDocument {
  const read = parseTypeScript(source);
  if (!read.ok) {
    throw new Error(read.diagnostics.map(({ reason }) => reason).join("\n"));
  }

  return read.document;
}

function template(name: string): MotesDocument {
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

const GRAZING = documentOf(failingModel("rule"));

describe("what a trace says of a tick that failed", () => {
  it("names the cell it failed at against the one followed", () => {
    const at = (cell: number): Parameters<typeof failureText>[0] => ({
      ...TRACED,
      failedAt: { kind: "cell", shown: { cell, entry: cell }, slot: cell },
      failure: FAILURE,
    });
    expect(failureText(at(FOLLOWED), FOLLOWED)).toBe(`The tick failed: ${FAILURE}`);
    expect(failureText(at(0), FOLLOWED)).toBe(
      `The tick failed at cell 0, before the rule reached this cell: ${FAILURE}`,
    );
    expect(
      failureText(
        { ...at(LATER), visits: [{ kind: "cell", slot: FOLLOWED, steps: [] }] },
        FOLLOWED,
      ),
    ).toBe(
      `The tick failed at cell ${String(LATER)}, after the rule had been at this cell: ${FAILURE}`,
    );
  });

  it("names a mote the picture does not show, another part of the model, and nothing for a whole tick", () => {
    expect(
      failureText({ ...TRACED, failedAt: { kind: "cow", slot: 3 }, failure: FAILURE }, FOLLOWED),
    ).toBe(
      `The tick failed at cow 3, which the picture does not show, before the rule reached this cell: ${FAILURE}`,
    );
    expect(failureText({ ...TRACED, failure: "The setup failed" }, FOLLOWED)).toBe(
      "The tick failed in another part of the model. The setup failed",
    );
    expect(failureText(TRACED, FOLLOWED)).toBeUndefined();
  });
});

describe("the rules offered to trace at a cell", () => {
  const names = (document: MotesDocument, tier: string | undefined): readonly string[] =>
    rulesSeenOn(document, tier).map(({ name }) => name);

  it("are every rule of a model of one world", () => {
    expect(names(GRAZING, undefined)).toEqual(["grow", "graze"]);
  });

  it("are those of the tier drawn and of the window drawn on it, which a registered model does not name", () => {
    const river = template("heavens-river");
    const seen = names(river, "macro");
    expect(seen).toContain("segment-dynamics");
    expect(seen).toContain("interior-physics");
    expect(names(river, undefined)).toEqual(seen);
    const sky = names(river, river.tier);
    expect(sky).not.toEqual([]);
    expect(sky.some((name) => seen.includes(name))).toBe(false);
  });
});

/** The path of every `if` statement under a node of a document. */
function branching(node: unknown, path: DocumentPath = []): readonly DocumentPath[] {
  if (typeof node !== "object" || node === null) {
    return [];
  }
  const inside = Object.entries(node).flatMap(([key, value]) =>
    branching(value, [...path, Array.isArray(node) ? Number(key) : key]),
  );

  return "clauses" in node ? [path, ...inside] : inside;
}

describe("the words of a traced step while the blocks are shown", () => {
  it("name no branch besides the one its own condition opens, on every step of the library with an else", () => {
    const river = template("heavens-river");
    const paths = branching(river);
    expect(paths).not.toEqual([]);
    for (const words of blockWords(river, paths)) {
      expect(words).toMatch(/^if\b/u);
      expect(words).not.toMatch(/\belse\b/u);
    }
  });

  it("are those drawn on its block", () => {
    const words = blockWords(GRAZING, [
      ["rules", 1, "body", 0],
      ["rules", 1, "body", 0, "clauses", 0, "body", 0],
    ]);
    expect(words).toHaveLength(2);
    for (const each of words) {
      expect(each).toMatch(/\w/u);
      expect(each).not.toMatch(/[{};]/u);
    }
    expect(words[1]).toContain("found");
  });
});

describe("what a view says under itself", () => {
  it("is the first reason its text is refused, with its line, and that the others wait on it", () => {
    const refused = editCode(editorState(GRAZING), "typescript", "while (true) {}");
    const note = codeNote(refused, "typescript", { failures: [] });
    expect(note?.kind).toBe("problem");
    expect(note?.text).toMatch(/^Line 1: ./u);
    expect(codeNote(refused, "python", { failures: [] })).toEqual({
      kind: "locked",
      text: "The TypeScript holds an edit that is not accepted, so this view is the last accepted model and takes no edits until that one is fixed or undone.",
    });
    expect(blocksNote(refused, [])?.kind).toBe("locked");
  });

  it("is where the running model stopped once the text is accepted, and nothing when there is no problem", () => {
    const state = editorState(GRAZING);
    const from = state.code.typescript.text.indexOf("let found");
    const line = state.code.typescript.text.slice(0, from).split("\n").length;
    expect(
      codeNote(state, "typescript", {
        failures: [{ from, message: FAILURE, source: "Stage", to: from + 1 }],
      }),
    ).toEqual({ kind: "problem", text: `Line ${String(line)}: ${FAILURE}` });
    expect(codeNote(state, "typescript", { failures: [] })).toBeUndefined();
    expect(blocksNote(state, [])).toBeUndefined();
    expect(blocksNote(state, [{ message: FAILURE }])).toEqual({
      kind: "problem",
      text: FAILURE,
    });
  });
});
