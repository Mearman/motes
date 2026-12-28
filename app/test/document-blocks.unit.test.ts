import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as Blockly from "blockly/core";
import {
  BLOCK_CATALOGUE,
  BLOCK_KINDS,
  canonicalJson,
  checkDocument,
  declarationSchemas,
  documentSchema,
  migrateDocument,
} from "@mearman/motes/document";
import type { MotesDocument } from "@mearman/motes/document";
import { describe, expect, it } from "vitest";
import { kindCases } from "../../test/support/print-cases.ts";
import { randomDocument } from "../../test/support/random-documents.ts";
import { models } from "../src/catalogue.ts";
import { blockMenu, registerDocumentBlocks } from "../src/blocks/definitions.ts";
import { rangeNames } from "../src/blocks/plan.ts";
import { BLOCKS_THEMES } from "../src/theme/blockly-theme.ts";
import { BLOCK_SPECS, messageParts } from "../src/blocks/specs.ts";
import { EditGate } from "../src/blocks/edit-gate.ts";
import { HAT_ORDER } from "../src/blocks/hat-order.ts";
import { markedBlock } from "../src/blocks/marks.ts";
import { NameField } from "../src/blocks/names.ts";
import { SteppedDrawing } from "../src/blocks/stepped-drawing.ts";
import { toolboxBlocks } from "../src/blocks/toolbox.ts";
import { loadDocument, readWorkspace, updateDocument } from "../src/blocks/workspace.ts";
import { budgetFor } from "../../test/support/test-budget.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const TEMPLATES = join(ROOT, "src", "models", "documents");
const CORPUS = join(ROOT, "test", "fixtures", "document", "corpus");
/** How many seeded random documents go through the round trip: each is a different mix of every kind of block. */
const RANDOM_DOCUMENTS = 60;
/** What drawing a typical document and reading it back costs on an idle host in milliseconds, taken as the slowest of repeated runs there over the random documents and every template and corpus case together, averaged over the documents. */
const MS_PER_DOCUMENT = 80;
/** What drawing the dearest document and reading it back costs on an idle host in milliseconds, taken as the slowest of repeated runs there: the template of Heaven's River. */
const MS_PER_HEAVIEST_DOCUMENT = 2500;
/** The time a test that draws one document may take. */
const DOCUMENT_BUDGET_MS = budgetFor(1, MS_PER_HEAVIEST_DOCUMENT);
/** How far the layout test drags the setup hat, in workspace units. */
const MOVE = { x: 100, y: 50 } as const;
/** The members of a node that no block member shows: its tag and its trivia, which the block keeps as a whole. */
const UNSHOWN = new Set(["k", "trivia"]);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function memberOf(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined;
}

function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

/** The options of a union schema, read from its definition. */
function optionsOf(schema: unknown): readonly unknown[] {
  return listOf(memberOf(memberOf(schema, "def"), "options"));
}

/** The members of an object schema besides its tag and trivia, sorted. */
function shapeKeys(schema: unknown): readonly string[] {
  return Object.keys(memberOf(schema, "shape") ?? {})
    .filter((key) => !UNSHOWN.has(key))
    .toSorted();
}

/** The tag of a node schema. */
function tagOf(schema: unknown): unknown {
  const tag = memberOf(memberOf(schema, "shape"), "k");

  return listOf(memberOf(memberOf(tag, "def"), "values"))[0];
}

/** The node schemas of the expressions and the statements, by tag. */
function nodeSchemas(): ReadonlyMap<unknown, unknown> {
  const setup = memberOf(memberOf(documentSchema, "shape"), "setup");
  const body = memberOf(memberOf(setup, "shape"), "body");
  const statement = memberOf(memberOf(body, "def"), "element");
  const metric = memberOf(memberOf(memberOf(documentSchema, "shape"), "metrics"), "def");
  const expression = memberOf(memberOf(memberOf(metric, "element"), "shape"), "e");
  const nodes = [...optionsOf(statement), ...optionsOf(optionsOf(expression)[1])];

  return new Map(nodes.map((node) => [tagOf(node), node]));
}

function readJson(path: string): unknown {
  const value: unknown = JSON.parse(readFileSync(path, "utf8"));

  return value;
}

/** A document the schema accepts, migrated from the version it was written in, whether or not the validator accepts it. */
function schemaDocument(raw: unknown): MotesDocument {
  const parsed = documentSchema.safeParse(migrateDocument(raw));
  if (!parsed.success) {
    throw new Error(JSON.stringify(parsed.error.issues));
  }

  return parsed.data;
}

function drawn(document: MotesDocument): Blockly.Workspace {
  const workspace = new Blockly.Workspace();
  loadDocument(workspace, document);

  return workspace;
}

/** Draws a document, saves the workspace, loads that into a second workspace (running every field's validation) and reads the second back. */
function roundTrip(document: MotesDocument): MotesDocument {
  const first = drawn(document);
  const second = new Blockly.Workspace();
  Blockly.serialization.workspaces.load(Blockly.serialization.workspaces.save(first), second);

  return schemaDocument(readWorkspace(second).draft);
}

function expectLossless(document: MotesDocument): void {
  const once = roundTrip(document);
  expect(canonicalJson(once)).toBe(canonicalJson(document));
  expect(canonicalJson(roundTrip(once))).toBe(canonicalJson(document));
}

function emptySockets(workspace: Blockly.Workspace): readonly string[] {
  return workspace
    .getAllBlocks(false)
    .flatMap((block) =>
      block.inputList
        .filter(
          (input) =>
            input.type === Blockly.inputs.inputTypes.VALUE &&
            input.connection?.targetBlock() === null,
        )
        .map((input) => `${block.type}.${input.name}`),
    );
}

const TEMPLATE_DOCUMENTS = readdirSync(TEMPLATES)
  .filter((file) => file.endsWith(".json"))
  .map((file) => [file, schemaDocument(readJson(join(TEMPLATES, file)))] as const);
const CORPUS_DOCUMENTS = readdirSync(CORPUS)
  .filter((file) => file.endsWith(".json"))
  .map((file) => [file, schemaDocument(readJson(join(CORPUS, file)))] as const);
const LIFE = schemaDocument(readJson(join(TEMPLATES, "life.json")));

registerDocumentBlocks();

describe("the block language", () => {
  it("has a block for every kind of the document and for no other", () => {
    expect(Object.keys(BLOCK_SPECS).toSorted()).toEqual(
      BLOCK_KINDS.map((entry) => entry.kind).toSorted(),
    );
  });

  it("shows every member of every expression and statement node, and nothing else", () => {
    const schemas = nodeSchemas();
    const mismatched = BLOCK_KINDS.filter(
      ({ form, kind }) => form !== "declaration" && kind !== "number",
    ).flatMap(({ kind }) => {
      const [spec] = BLOCK_SPECS[kind];
      const schemaKeys = shapeKeys(schemas.get(kind));
      const blockKeys = Object.keys(spec?.members ?? {}).toSorted();

      return JSON.stringify(schemaKeys) === JSON.stringify(blockKeys)
        ? []
        : [`${kind}: ${schemaKeys.join()} / ${blockKeys.join()}`];
    });
    expect(mismatched).toEqual([]);
  });

  it("has a block for each form of every declaration, showing every member of that form", () => {
    const mismatched = Object.entries(declarationSchemas).flatMap(([kind, schema]) => {
      const forms = optionsOf(schema).length > 0 ? optionsOf(schema) : [schema];
      const formKeys = forms.map((form) => JSON.stringify(shapeKeys(form))).toSorted();
      const specs = Object.entries(BLOCK_SPECS).find(([name]) => name === kind)?.[1] ?? [];
      const blockKeys = specs
        .map((spec) => JSON.stringify(Object.keys(spec.members).toSorted()))
        .toSorted();

      return JSON.stringify(formKeys) === JSON.stringify(blockKeys) ? [] : [kind];
    });
    expect(mismatched).toEqual([]);
  });

  it("names in each block's text every member it shows, once, and only those", () => {
    const wrong = Object.values(BLOCK_SPECS)
      .flat()
      .flatMap((spec) => {
        const shown = messageParts(spec.message).flatMap((part) =>
          "member" in part ? [part.member] : [],
        );
        const expected = Object.entries(spec.members)
          .filter(([, member]) => member.m !== "const")
          .map(([key]) => key);

        return JSON.stringify(shown.toSorted()) === JSON.stringify(expected.toSorted())
          ? []
          : [spec.type];
      });
    expect(wrong).toEqual([]);
  });

  describe("draws each kind and reads it back exactly", () => {
    for (const [kind, { document }] of Object.entries(kindCases())) {
      it(kind, () => {
        expectLossless(document);
      });
    }
  });

  it.each(TEMPLATE_DOCUMENTS)(
    "draws the model %s and reads it back exactly",
    { timeout: DOCUMENT_BUDGET_MS },
    (_, document) => {
      expectLossless(document);
    },
  );

  it.each(CORPUS_DOCUMENTS)(
    "draws the corpus case %s and reads it back exactly",
    { timeout: DOCUMENT_BUDGET_MS },
    (_, document) => {
      expectLossless(document);
    },
  );

  it(
    "draws seeded random documents and reads them back exactly",
    { timeout: budgetFor(RANDOM_DOCUMENTS, MS_PER_DOCUMENT) },
    () => {
      for (let seed = 1; seed <= RANDOM_DOCUMENTS; seed++) {
        expectLossless(randomDocument(seed));
      }
    },
  );

  it("reads back a document the validator refuses exactly, so a broken edit is never lost", () => {
    const broken = schemaDocument({
      ...LIFE,
      rules: LIFE.rules.map((rule) => ({ ...rule, on: "nothing", every: 1 })),
      title: "",
    });
    expect(checkDocument(broken).ok).toBe(false);
    expectLossless(broken);
  });

  it(
    "leaves no socket empty in any document",
    { timeout: budgetFor(TEMPLATE_DOCUMENTS.length + CORPUS_DOCUMENTS.length, MS_PER_DOCUMENT) },
    () => {
      const empty = [...TEMPLATE_DOCUMENTS, ...CORPUS_DOCUMENTS].flatMap(([name, document]) =>
        emptySockets(drawn(document)).map((socket) => `${name}: ${socket}`),
      );
      expect(empty).toEqual([]);
    },
  );

  it("offers each category's declarations in the order of the design's block table, but a constant with the parameters it is worked out from", () => {
    const kindOf = new Map(
      BLOCK_KINDS.flatMap(({ form, kind }) =>
        form === "declaration" ? BLOCK_SPECS[kind].map((spec) => [spec.type, kind] as const) : [],
      ),
    );
    const disordered = [...toolboxBlocks()].flatMap(([category, blocks]) => {
      const rows = blocks.flatMap((block) => {
        const kind = kindOf.get(block.type);

        return kind === undefined || kind === "constant" ? [] : [BLOCK_CATALOGUE[kind].row];
      });

      return rows.some((row, index) => rows.slice(0, index).some((earlier) => earlier > row))
        ? [`${category}: ${rows.join(" ")}`]
        : [];
    });
    expect(disordered).toEqual([]);
  });

  it("offers every block in the toolbox with no empty socket", () => {
    const workspace = new Blockly.Workspace();
    const blocks = [...toolboxBlocks().values()].flat();
    for (const block of blocks) {
      Blockly.serialization.blocks.append(block, workspace);
    }
    expect(emptySockets(workspace)).toEqual([]);
    const offered = new Set(blocks.map((block) => block.type));
    const missing = Object.values(BLOCK_SPECS)
      .flat()
      .map((spec) => spec.type)
      .filter((type) => !offered.has(type) && type !== "motes_model" && type !== "motes_setup");
    expect(missing).toEqual([]);
  });
});

describe("no socket is left empty where a block does not fit", () => {
  /** The model ids that have a document, from the document files the app offers a block form for. */
  const DOCUMENT_IDS = readdirSync(TEMPLATES)
    .filter((file) => file.endsWith(".json"))
    .map((file) => file.slice(0, -".json".length));

  it("has a document for no model the engine does not register, so no model is left out of the checks below", () => {
    const registered = new Set(models.map((model) => model.id));
    expect(DOCUMENT_IDS.filter((id) => !registered.has(id))).toEqual([]);
    expect(DOCUMENT_IDS.length).toBeGreaterThan(0);
  });

  it.each(DOCUMENT_IDS)("draws the registered model %s with every socket filled", (id) => {
    const document = TEMPLATE_DOCUMENTS.find(([file]) => file === `${id}.json`)?.[1];
    if (document === undefined) {
      throw new Error(`no document for ${id}`);
    }
    const workspace = drawn(document);
    // A drawing with no blocks has no empty socket either, so the drawing must hold sockets for the check to mean anything.
    expect(
      workspace
        .getAllBlocks(false)
        .some((block) =>
          block.inputList.some((input) => input.type === Blockly.inputs.inputTypes.VALUE),
        ),
    ).toBe(true);
    expect(emptySockets(workspace)).toEqual([]);
  });

  it.each(Object.entries(kindCases()))(
    "draws the document that holds a block of the kind %s with every socket filled",
    (_, { document }) => {
      expect(emptySockets(drawn(document))).toEqual([]);
    },
  );

  it("shows a layer's range ends as sockets that hold what the document gives, a parameter or arithmetic, and reads them back", () => {
    const [layer] = LIFE.layers;
    if (layer === undefined) {
      throw new Error("the Game of Life has no layer");
    }
    const document = schemaDocument({
      ...LIFE,
      layers: [
        {
          ...layer,
          range: [
            { k: "param", name: "density" },
            { a: { k: "param", name: "size" }, b: 2, k: "arith", op: "*" },
          ],
        },
      ],
    });
    const workspace = drawn(document);
    const block = workspace
      .getAllBlocks(false)
      .find((candidate) => candidate.type === "motes_layer");
    if (block === undefined) {
      throw new Error("no layer block is drawn");
    }
    const ends = rangeNames("range");
    const held = [ends.min, ends.max].map((name) => {
      const input = block.getInput(name);

      return {
        name,
        socket: input?.type === Blockly.inputs.inputTypes.VALUE,
        type: input?.connection?.targetBlock()?.type,
      };
    });
    expect(held).toEqual([
      { name: ends.min, socket: true, type: "motes_param" },
      { name: ends.max, socket: true, type: "motes_arith" },
    ]);
    expectLossless(document);
  });
});

describe("the empty sockets of each block kind", () => {
  const SPEC_TYPES = Object.values(BLOCK_SPECS)
    .flat()
    .map((spec) => spec.type)
    .filter((type) => type !== "motes_model" && type !== "motes_setup");

  it("finds the empty socket of a block with nothing plugged in, so a clean result means something", () => {
    const probe = new Blockly.Workspace();
    const withSocket = SPEC_TYPES.find((type) =>
      probe
        .newBlock(type)
        .inputList.some((input) => input.type === Blockly.inputs.inputTypes.VALUE),
    );
    if (withSocket === undefined) {
      throw new Error("no block kind has a value socket");
    }
    const workspace = new Blockly.Workspace();
    workspace.newBlock(withSocket);

    expect(emptySockets(workspace)).not.toEqual([]);
  });

  it.each(SPEC_TYPES)("offers %s from the toolbox with every socket filled", (type) => {
    const offered = [...toolboxBlocks().values()].flat().filter((block) => block.type === type);
    expect(offered.length).toBeGreaterThan(0);
    const workspace = new Blockly.Workspace();
    for (const block of offered) {
      Blockly.serialization.blocks.append(block, workspace);
    }
    expect(emptySockets(workspace)).toEqual([]);
  });
});

describe("the look of the blocks", () => {
  it("puts each slot of a block that holds steps on its own row, and keeps every other block on one line", () => {
    const workspace = drawn(LIFE);
    const wrong = workspace.getAllBlocks(false).flatMap((block) => {
      const holdsSteps = block.inputList.some(
        (input) => input.type === Blockly.inputs.inputTypes.STATEMENT,
      );

      return block.getInputsInline() === holdsSteps ? [block.type] : [];
    });
    expect([...new Set(wrong)]).toEqual([]);
  });

  it("heads every slot of steps with its words on a row above it, never beside its mouth", () => {
    const beside = drawn(LIFE)
      .getAllBlocks(false)
      .flatMap((block) =>
        block.inputList
          .filter(
            (input) =>
              input.type === Blockly.inputs.inputTypes.STATEMENT && input.fieldRow.length > 0,
          )
          .map((input) => `${block.type}.${input.name}`),
      );
    expect(beside).toEqual([]);
  });

  it("caps every hat, in either scheme", () => {
    const workspace = drawn(LIFE);
    const hats = workspace.getTopBlocks(false).filter((block) => block.previousConnection === null);
    const styles = hats.map((block) => block.getStyleName());
    expect(styles.filter((style) => !style.endsWith("-hat"))).toEqual([]);
    for (const scheme of ["light", "dark"] as const) {
      expect(styles.map((style) => BLOCKS_THEMES[scheme].blockStyles[style]?.hat)).toEqual(
        styles.map(() => "cap"),
      );
    }
  });

  it("puts each field a spawn sets on a row of its own", () => {
    const [spawn] = drawn(
      schemaDocument(readJson(join(TEMPLATES, "flocking.json"))),
    ).getBlocksByType("motes_spawn", false);
    const ends =
      spawn?.inputList.filter((input) => input.type === Blockly.inputs.inputTypes.END_ROW) ?? [];
    expect(ends.length).toBe(
      (spawn?.inputList.filter((input) => /^value\d+$/u.test(input.name)).length ?? 0) + 1,
    );
  });

  it("shows a number as the number alone, with no label beside it", () => {
    const [number] = drawn(LIFE).getBlocksByType("motes_number", false);
    const fields = number?.inputList.flatMap((input) => input.fieldRow) ?? [];
    expect(fields.map((field) => field.name)).toEqual(["value"]);
  });
});

/** The hats of a workspace by their ids, in the order they were drawn. */
function hatIds(workspace: Blockly.Workspace): readonly string[] {
  return workspace.getTopBlocks(false).map((hat) => hat.id);
}

describe("drawing a document in steps", () => {
  it.each(TEMPLATE_DOCUMENTS)(
    "draws %s one hat a step, ending with every hat of the document",
    { timeout: DOCUMENT_BUDGET_MS },
    (_, document) => {
      const workspace = new Blockly.Workspace();
      Blockly.serialization.blocks.append({ type: "motes_true" }, workspace);
      const drawing = new SteppedDrawing(workspace, document);
      for (let hats = 1; hats <= drawing.total; hats++) {
        expect(drawing.whole).toBe(false);
        drawing.step();
        expect(drawing.done).toBe(hats);
        expect(hatIds(workspace)).toHaveLength(hats);
      }
      expect(drawing.whole).toBe(true);
      expect(hatIds(workspace).toSorted()).toEqual(hatIds(drawn(document)).toSorted());
      // The positions are the view's, which records them once it has laid the hats out.
      const read = schemaDocument(readWorkspace(workspace).draft);
      expect({ ...read, ui: undefined }).toEqual({ ...document, ui: undefined });
      expect(workspace.getUndoStack()).toEqual([]);
    },
  );

  it("draws the hats down the column the view lays them out in, so each is drawn where it stays", () => {
    const workspace = new Blockly.Workspace();
    const drawing = new SteppedDrawing(workspace, LIFE);
    while (!drawing.whole) {
      drawing.step();
    }
    const rows = workspace
      .getTopBlocks(false)
      .map((hat) => HAT_ORDER.findIndex((types) => types.includes(hat.type)));
    expect(rows).toEqual(rows.toSorted((left, right) => left - right));
    const tops = workspace.getTopBlocks(false).map((hat) => hat.getRelativeToSurfaceXY().y);
    expect(tops).toEqual(tops.toSorted((left, right) => left - right));
    expect(new Set(tops).size).toBe(tops.length);
  });

  it("keeps the order of the rules when the document places only the last of them, which is then drawn first", () => {
    const document = TEMPLATE_DOCUMENTS.map(([, template]) => template).find(
      ({ rules }) => rules.length > 1,
    );
    const last = document?.rules.at(-1);
    if (document === undefined || last === undefined) {
      throw new Error("no template has two rules");
    }
    const placed = { ...document, ui: { [`rule:${last.name}`]: { x: 900, y: 40 } } };
    const workspace = new Blockly.Workspace();
    const drawing = new SteppedDrawing(workspace, placed);
    drawing.step();
    expect(workspace.getTopBlocks(false).map((hat) => String(hat.getFieldValue("name")))).toEqual([
      last.name,
    ]);
    while (!drawing.whole) {
      drawing.step();
    }
    const read = schemaDocument(readWorkspace(workspace).draft);
    expect({ ...read, ui: undefined }).toEqual({ ...document, ui: undefined });
  });

  it("reaches the foot of the first screen once a hat of the column starts below it, and not before the hats the document places are drawn", () => {
    const placed = { ...LIFE, ui: { outputs: { x: 900, y: -400 } } };
    const drawing = new SteppedDrawing(new Blockly.Workspace(), placed);
    drawing.step();
    // The one hat drawn is the placed one: where the column starts may still be left of it.
    expect(drawing.reaches(0)).toBe(false);
    drawing.step();
    expect(drawing.reaches(0)).toBe(true);
    expect(drawing.reaches(Number.MAX_SAFE_INTEGER)).toBe(false);
    while (!drawing.whole) {
      drawing.step();
    }
    expect(drawing.reaches(Number.MAX_SAFE_INTEGER)).toBe(true);
  });
});

describe("the layout of the hats", () => {
  it("writes no positions for a document that had none and whose hats stay put", () => {
    expect(LIFE.ui).toBeUndefined();
    expect(memberOf(readWorkspace(drawn(LIFE)).draft, "ui")).toBeUndefined();
  });

  it("keeps the rules in the document's order wherever the hats sit", () => {
    const [rule] = LIFE.rules;
    if (rule === undefined) {
      throw new Error("life has a rule");
    }
    const two = schemaDocument({
      ...LIFE,
      rules: [rule, { ...rule, name: "second" }],
      ui: { "rule:life": { x: 0, y: 900 }, "rule:second": { x: 0, y: 0 } },
    });
    expectLossless(two);
  });

  it("records where a hat is moved to", () => {
    const workspace = drawn(LIFE);
    const [setup] = workspace.getBlocksByType("motes_setup", false);
    setup?.moveBy(MOVE.x, MOVE.y);
    const draft = readWorkspace(workspace).draft;
    expect(Object.keys(memberOf(draft, "ui") ?? {})).toEqual(["setup"]);
    expect(canonicalJson(schemaDocument({ ...schemaDocument(draft), ui: undefined }))).toBe(
      canonicalJson(LIFE),
    );
  });
});

describe("edits in the blocks", () => {
  it("reads an edited field into the document", () => {
    const workspace = drawn(LIFE);
    const [rule] = workspace.getBlocksByType("motes_rule", false);
    rule?.setFieldValue("seq", "mode");
    const document = schemaDocument(readWorkspace(workspace).draft);
    expect(document.rules[0]?.mode).toBe("seq");
  });

  it("adds a list item from the block's menu with its shadow, and undo takes it away", async () => {
    const workspace = drawn(LIFE);
    const [space] = workspace.getBlocksByType("motes_space_grid", false);
    if (space === undefined) {
      throw new Error("life is on a grid");
    }
    const sizes = (): number =>
      listOf(memberOf(memberOf(readWorkspace(workspace).draft, "space"), "sizes")).length;
    const before = sizes();
    const add = blockMenu(space).find((option) => option.text === "Add an item to sizes");
    if (add === undefined) {
      throw new Error("the grid offers to add a size");
    }
    add.run();
    expect(sizes()).toBe(before + 1);
    expect(emptySockets(workspace)).toEqual([]);
    // Blockly records an event for undo once the events queued in this turn have fired.
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    workspace.undo(false);
    expect(sizes()).toBe(before);
  });

  it("has a place in the context menu for every action of every block", () => {
    const { registry } = Blockly.ContextMenuRegistry;
    const workspace = new Blockly.Workspace();
    const missing = Object.values(BLOCK_SPECS)
      .flat()
      .flatMap((spec) => {
        const block = workspace.newBlock(spec.type);

        return blockMenu(block).flatMap(({ text }, place) =>
          registry.getItem(`motes-block-action-${String(place)}`) === null
            ? [`${spec.type}: ${text}`]
            : [],
        );
      });
    expect(missing).toEqual([]);
  });

  it("writes a comment edited on a block into its trivia", () => {
    const workspace = drawn(LIFE);
    const [rule] = workspace.getBlocksByType("motes_rule", false);
    rule?.setCommentText("counts the neighbours");
    const document = schemaDocument(readWorkspace(workspace).draft);
    expect(document.rules[0]?.trivia?.c).toEqual(["counts the neighbours"]);
  });
});

describe("what the blocks report", () => {
  it("reports the valid document an undo returns to after an invalid edit, so its findings are cleared", () => {
    const gate = new EditGate(LIFE);
    const broken = checkDocument({ ...LIFE, name: "Not a slug" });
    expect(broken.ok).toBe(false);
    expect(gate.report(broken)).toBe(true);
    expect(gate.report(checkDocument(LIFE))).toBe(true);
    expect(gate.report(checkDocument(LIFE))).toBe(false);
  });

  it("marks every finding of a refused document on a block that shows it, never on a shadow", () => {
    const broken = schemaDocument({
      ...LIFE,
      rules: LIFE.rules.map((rule) => ({ ...rule, on: "nothing" })),
      setup: { ...LIFE.setup, body: [{ k: "set", field: "nothing", mote: 0, value: 1 }] },
    });
    const result = checkDocument(broken);
    if (result.ok) {
      throw new Error("the document is refused");
    }
    const workspace = drawn(broken);
    const { paths } = readWorkspace(workspace);
    const unmarked = result.diagnostics.filter((diagnostic) => {
      const block = markedBlock(workspace, paths, diagnostic.path);

      return block === undefined || block.isShadow() || block.type === "motes_model";
    });
    expect(unmarked.map((diagnostic) => diagnostic.path.join("."))).toEqual([]);
  });
});

describe("names chosen from the declared ones", () => {
  it("offers the declared kinds and keeps a kind nothing declares", () => {
    const broken = schemaDocument({
      ...LIFE,
      rules: LIFE.rules.map((rule) => ({ ...rule, on: "nothing" })),
    });
    const workspace = drawn(broken);
    const [rule] = workspace.getBlocksByType("motes_rule", false);
    const field = rule?.getField("on");
    if (!(field instanceof NameField)) {
      throw new Error("a rule's kind is chosen from the declared kinds");
    }
    expect(field.getValue()).toBe("nothing");
    expect(field.getOptions().map(([, value]) => value)).toEqual(["cell", "nothing"]);
    field.setValue("cell");
    expect(field.getOptions().map(([, value]) => value)).toEqual(["cell"]);
  });

  it("offers nothing where a member may be left out, and leaves it out when nothing is chosen", () => {
    const ring = schemaDocument(readJson(join(CORPUS, "ring-view.json")));
    const workspace = drawn(ring);
    const [projection] = workspace.getBlocksByType("motes_projection", false);
    const day = projection?.getField("day");
    if (!(day instanceof NameField)) {
      throw new Error("a projection's reporters are chosen from the declared routines");
    }
    expect(day.getOptions()).toEqual([
      ["nothing", ""],
      ["day_of", "day_of"],
      ["segment_of", "segment_of"],
      ["water_far", "water_far"],
    ]);
    day.setValue("");
    projection?.setFieldValue("", "alert_kind");
    projection?.setFieldValue("", "alert_field");
    const edited = schemaDocument(readWorkspace(workspace).draft);
    expect(edited.projection).toEqual({
      ...ring.projection,
      alert: undefined,
      day: undefined,
    });
    expect(checkDocument(edited).ok).toBe(true);
  });

  it("adds and removes what is elsewhere from the block's menu, which leaves no list behind when it is empty", () => {
    const ring = schemaDocument(readJson(join(CORPUS, "ring-view.json")));
    const workspace = drawn(ring);
    const [projection] = workspace.getBlocksByType("motes_projection", false);
    if (projection === undefined) {
      throw new Error("the document has a projection");
    }
    const remove = blockMenu(projection).find(
      (option) => option.text === "Remove the last field elsewhere",
    );
    remove?.run();
    const edited = schemaDocument(readWorkspace(workspace).draft);
    expect(edited.projection).not.toHaveProperty("elsewhere");
    expect(blockMenu(projection).map((option) => option.text)).toContain("Add a field elsewhere");
  });
});

describe("a document changed from outside", () => {
  it("redraws only the hats that changed, so an edit in the blocks can still be undone", async () => {
    const workspace = drawn(LIFE);
    const [rule] = workspace.getBlocksByType("motes_rule", false);
    rule?.setFieldValue("seq", "mode");
    // Blockly records an event for undo once the events queued in this turn have fired.
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    const edited = schemaDocument(readWorkspace(workspace).draft);
    const fromCode = { ...edited, setup: { ...edited.setup, salt: edited.setup.salt + 1 } };
    updateDocument(workspace, edited, fromCode);
    expect(canonicalJson(schemaDocument(readWorkspace(workspace).draft))).toBe(
      canonicalJson(fromCode),
    );
    expect(workspace.getBlocksByType("motes_rule", false)[0]).toBe(rule);
    workspace.undo(false);
    const undone = schemaDocument(readWorkspace(workspace).draft);
    expect(undone.rules[0]?.mode).toBe(LIFE.rules[0]?.mode);
    expect(undone.setup.salt).toBe(fromCode.setup.salt);
  });

  it("draws hats added and removes hats deleted, reading back as the new document", () => {
    const [rule] = LIFE.rules;
    if (rule === undefined) {
      throw new Error("life has a rule");
    }
    const workspace = drawn(LIFE);
    const two = { ...LIFE, rules: [rule, { ...rule, name: "second" }] };
    updateDocument(workspace, LIFE, two);
    expect(canonicalJson(schemaDocument(readWorkspace(workspace).draft))).toBe(canonicalJson(two));
    updateDocument(workspace, two, LIFE);
    expect(canonicalJson(schemaDocument(readWorkspace(workspace).draft))).toBe(canonicalJson(LIFE));
    expect(emptySockets(workspace)).toEqual([]);
  });
});

describe("the order the rules run in", () => {
  it("moves a rule later from its menu, reading back in the new order, and undo puts it back", async () => {
    const [rule] = LIFE.rules;
    if (rule === undefined) {
      throw new Error("life has a rule");
    }
    const two = schemaDocument({ ...LIFE, rules: [rule, { ...rule, name: "second" }] });
    const workspace = drawn(two);
    const first = workspace
      .getBlocksByType("motes_rule", false)
      .find((block) => block.getFieldValue("name") === "life");
    const later =
      first === undefined
        ? undefined
        : blockMenu(first).find((action) => action.text === "Run later");
    if (later === undefined) {
      throw new Error("a rule offers to run later");
    }
    expect(later.enabled).toBe(true);
    later.run();
    expect(schemaDocument(readWorkspace(workspace).draft).rules.map((each) => each.name)).toEqual([
      "second",
      "life",
    ]);
    // Blockly records an event for undo once the events queued in this turn have fired.
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    workspace.undo(false);
    expect(schemaDocument(readWorkspace(workspace).draft).rules.map((each) => each.name)).toEqual([
      "life",
      "second",
    ]);
  });

  it("offers no earlier place to the first rule and no later one to the last", () => {
    const workspace = drawn(LIFE);
    const [only] = workspace.getBlocksByType("motes_rule", false);
    const actions =
      only === undefined ? [] : blockMenu(only).filter((action) => action.text.startsWith("Run "));
    expect(actions.map((action) => action.enabled)).toEqual([false, false]);
  });
});

/** The classes of the categorical palette two agent layers are coloured by. */
const FIRST_CLASS = 3;
const SECOND_CLASS = 5;

/** A choice that is a number with a fraction, which its text must spell exactly. */
const FRACTION = 2.5;

describe("fields in place of JSON text", () => {
  it("keeps a choice that is a number apart from one that is the same digits as text, in either order", () => {
    const choices = schemaDocument({
      ...LIFE,
      params: [
        ...LIFE.params,
        { choices: [1, "1", "two", FRACTION], def: "1", id: "mode", t: "choice" },
      ],
    });
    expectLossless(choices);
    const [block] = drawn(choices).getBlocksByType("motes_parameter_choice", false);
    expect(block?.getFieldValue("choices0_type")).toBe("number");
    expect(block?.getFieldValue("choices1_type")).toBe("text");
    expect(block?.getFieldValue("def_type")).toBe("text");
  });

  it("shows a routine's parameters as fields, a mote's kind among them, and reads an edit of one", () => {
    const routines = CORPUS_DOCUMENTS.find(([name]) => name === "routines.json")?.[1];
    if (routines === undefined) {
      throw new Error("the corpus has a case of routines");
    }
    const workspace = drawn(routines);
    const hat = workspace
      .getTopBlocks(false)
      .find(
        (block) =>
          block.type.startsWith("motes_routine_") && block.getField("params0_name") !== null,
      );
    if (hat === undefined) {
      throw new Error("a routine of the case takes a parameter");
    }
    expect(hat.getField("params")).toBeNull();
    hat.setFieldValue("renamed", "params0_name");
    const read = schemaDocument(readWorkspace(workspace).draft);
    expect(read.routines.flatMap((routine) => routine.params.map((param) => param.name))).toContain(
      "renamed",
    );
  });

  it("shows an agent layer's colour, heading and size as fields, and reads an edit of each", () => {
    const layered = schemaDocument({
      ...LIFE,
      agentLayers: [
        {
          colour: { by: "field", field: "alive", palette: "diverging", range: [-1, FRACTION] },
          heading: ["alive", "alive"],
          kind: "cell",
          label: "Marks",
          size: { field: "alive", range: [0, { k: "param", name: "size" }] },
        },
        { colour: { by: "class", class: FIRST_CLASS }, kind: "cell", label: "Plain" },
      ],
    });
    expectLossless(layered);
    const workspace = drawn(layered);
    const [marks, plain] = workspace.getBlocksByType("motes_agentLayer", false);
    if (marks === undefined || plain === undefined) {
      throw new Error("both agent layers are drawn");
    }
    for (const name of ["colour", "heading", "size"]) {
      expect(marks.getField(name)).toBeNull();
    }
    expect(marks.getFieldValue("colour_by")).toBe("field");
    expect(marks.getFieldValue("colour_palette")).toBe("diverging");
    expect(marks.getInputTargetBlock("colour_range_min")?.getFieldValue("value")).toBe(-1);
    expect(marks.getInputTargetBlock("size_range_max")?.type).toBe("motes_param");
    expect(marks.getFieldValue("heading1")).toBe("alive");
    expect(marks.getFieldValue("size_by")).toBe("field");
    expect(plain.getFieldValue("colour_class")).toBe(FIRST_CLASS);
    expect(plain.getFieldValue("size_by")).toBe("");
    marks.setFieldValue("sequential", "colour_palette");
    marks.setFieldValue("", "size_by");
    plain.setFieldValue(SECOND_CLASS, "colour_class");
    plain.setFieldValue("field", "size_by");
    plain.setFieldValue("alive", "size_field");
    const read = schemaDocument(readWorkspace(workspace).draft).agentLayers;
    expect(read[0]?.colour).toEqual({
      by: "field",
      field: "alive",
      palette: "sequential",
      range: [-1, FRACTION],
    });
    expect(read[0]?.size).toBeUndefined();
    expect(read[1]?.colour).toEqual({ by: "class", class: SECOND_CLASS });
    expect(read[1]?.size).toEqual({ field: "alive", range: "auto" });
  });
});
