import * as Blockly from "blockly/core";
import * as English from "blockly/msg/en";
import { describe, expect, it, vi } from "vitest";
import { TEMPLATE_DOCUMENTS } from "./support/template-documents.ts";
import { NameField } from "../src/blocks/names.ts";
import { loadDocument } from "../src/blocks/workspace.ts";
import { budgetFor } from "../../test/support/test-budget.ts";

// Blockly's core carries no messages, and what a field is read out as is one of them where it holds no name.
Blockly.setLocale(
  Object.fromEntries(
    Object.entries(English).flatMap(([key, value]) =>
      typeof value === "string" ? [[key, value] as const] : [],
    ),
  ),
);

/** What drawing the dearest document twice costs on an idle host, in milliseconds, with a margin over the slowest of the templates. */
const MS_PER_DOCUMENT = 2500;

/** The work counted while a document is drawn in a workspace with no page. */
interface Work {
  /** The blocks drawn. */
  readonly blocks: number;
  /** The fields that name a declaration. */
  readonly names: number;
  /** How often a field's element was asked for before it had one, which Blockly answers by throwing. */
  readonly thrown: number;
  /** How often every block of the workspace was read. */
  readonly walks: number;
}

function workOf(document: (typeof TEMPLATE_DOCUMENTS)[number][1]): Work {
  const workspace = new Blockly.Workspace();
  const walk = vi.spyOn(workspace, "getAllBlocks");
  const element = vi.spyOn(Blockly.Field.prototype, "getFocusableElement");
  loadDocument(workspace, document);
  const walks = walk.mock.calls.length;
  const thrown = element.mock.results.filter(({ type }) => type === "throw").length;
  walk.mockRestore();
  element.mockRestore();
  const blocks = workspace.getAllBlocks(false);

  return {
    blocks: blocks.length,
    names: blocks.flatMap((block) => [...block.getFields()]).filter((f) => f instanceof NameField)
      .length,
    thrown,
    walks,
  };
}

describe("the work of drawing a document as blocks", () => {
  it.each(TEMPLATE_DOCUMENTS)(
    "%s is drawn without reading the whole workspace for each name in it, or asking for an element no field has yet",
    { timeout: budgetFor(1, MS_PER_DOCUMENT) },
    (_, document) => {
      const { blocks, names, thrown, walks } = workOf(document);
      expect(blocks).toBeGreaterThan(0);
      expect(names).toBeGreaterThan(0);
      // Either grows the work of drawing past the blocks drawn: a walk for each name is the square of the document's size, and an error's stack costs more than the block.
      expect({ thrown, walks }).toEqual({ thrown: 0, walks: 0 });
    },
  );

  it("still offers every declared name when a field's list is opened, and reads the held name out as Blockly does", () => {
    const [, document] = TEMPLATE_DOCUMENTS.find(([file]) => file === "flocking.json") ?? [];
    if (document === undefined) {
      throw new Error("flocking has a template");
    }
    const workspace = new Blockly.Workspace();
    loadDocument(workspace, document);
    const fields = workspace
      .getAllBlocks(false)
      .flatMap((block) => [...block.getFields()])
      .filter((field) => field instanceof NameField);
    expect(fields).not.toEqual([]);
    const offered = new Set(fields.flatMap((field) => field.getOptions().map(String)));
    for (const { id } of document.params) {
      expect([...offered], id).toContain(`${id},${id}`);
    }
    for (const field of fields) {
      expect(field.getAriaValue()).toBe(Blockly.FieldDropdown.prototype.getAriaValue.call(field));
    }
  });
});
