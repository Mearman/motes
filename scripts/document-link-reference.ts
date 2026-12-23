import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  checkDocument,
  DOCUMENT_VERSION,
  documentHash,
  LinkPayloadError,
} from "../src/document/index.ts";
import type { MotesDocument } from "../src/document/index.ts";
import { deflateCodec, ENGINE_MAJOR_VERSION, encodeState } from "../src/web/index.ts";
import type { TemplateSource, ViewerState } from "../src/web/index.ts";
import { diskTemplates, fixture, noTemplates, withValue } from "../test/support/documents.ts";
import { editedTemplate, TEMPLATE_EDITS } from "../test/support/template-edits.ts";

/**
 * Regenerates the links of edited documents the web app's own encoder writes (`test/fixtures/document-link-reference.json`), which every later revision must still open to the same document, but for a link relative to a template the revision changed, which it refuses as another release's and which is regenerated with the template: each edit as a whole document (the form a link of a model with no template takes, and the form every edited link took before links were made relative to a template) and relative to its template. The command line, the WebAssembly package and the Python package link a library model by its id alone, so these links are the web app's only. Run with `node scripts/document-link-reference.ts`.
 */
interface Case {
  readonly name: string;
  readonly model: string;
  readonly document: MotesDocument;
  readonly seed: number;
  readonly tick: number;
  readonly values: ViewerState["values"];
}

/** The forms an edited document is linked in, by the template source that chooses each. */
const FORMS: readonly { readonly form: "edit" | "whole"; readonly templates: TemplateSource }[] = [
  { form: "edit", templates: diskTemplates },
  { form: "whole", templates: noTemplates },
];

/** The setup salt and the added parameter of the edited Game of Life that `test/web-url-state.unit.test.ts` links. */
const EDITED_SALT = 4242;
const ADDED_PARAMETER = { def: 3, id: "gusts", max: 9, min: 1, t: "int" };
const LIFE_PARAMETERS = 2;

function edit(model: string, name: string): MotesDocument {
  const found = TEMPLATE_EDITS.find((entry) => entry.name === name);
  if (found === undefined) {
    throw new Error(`there is no edit called ${name}`);
  }

  return editedTemplate(fixture(model, DOCUMENT_VERSION), found);
}

const lifeResult = checkDocument(
  withValue(
    withValue(fixture("life", DOCUMENT_VERSION), ["setup", "salt"], EDITED_SALT),
    ["params", LIFE_PARAMETERS],
    ADDED_PARAMETER,
  ),
);
if (!lifeResult.ok) {
  throw new Error(JSON.stringify(lifeResult.diagnostics));
}
const life = lifeResult.document;

const cases: readonly Case[] = [
  {
    document: life,
    model: "life",
    name: "life with a new salt and an added parameter",
    seed: 11,
    tick: 25,
    values: { density: 0.25, gusts: 7, size: 32 },
  },
  {
    document: edit("sandpile", "a changed number"),
    model: "sandpile",
    name: "sandpile with a changed number",
    seed: 7,
    tick: 10,
    values: { drive: "centre", size: 16 },
  },
  {
    document: edit("predator-prey", "every edit at once"),
    model: "predator-prey",
    name: "predator-prey with every edit at once",
    seed: 3,
    tick: 0,
    values: {},
  },
  {
    document: edit("heavens-river", "a comment"),
    model: "heavens-river",
    name: "heavens-river with a comment",
    seed: 1,
    tick: 3,
    values: {},
  },
  {
    document: edit("heavens-river", "every edit at once"),
    model: "heavens-river",
    name: "heavens-river with every edit at once",
    seed: 7,
    tick: 20,
    values: {},
  },
];

/**
 * The fragment of a case in a form.
 * @param entry - The case.
 * @param form - The form, by the template source that chooses it.
 * @returns The fragment, or undefined for a whole document too large for a link.
 */
async function fragmentOf(entry: Case, form: (typeof FORMS)[number]): Promise<string | undefined> {
  const state: ViewerState = {
    engine: ENGINE_MAJOR_VERSION,
    model: { document: entry.document, id: entry.model, kind: "document" },
    seed: entry.seed,
    tick: entry.tick,
    values: entry.values,
    view: { axes: [0, 1], cells: true, fixed: [0, 0], hiddenAgents: [], layer: 0 },
  };
  try {
    return await encodeState(state, deflateCodec, form.templates);
  } catch (error) {
    // A whole template as large as heavens-river's does not fit a link, which is why links are relative to a template.
    if (form.form === "whole" && error instanceof LinkPayloadError) {
      return undefined;
    }
    throw error;
  }
}

const rows = (
  await Promise.all(
    cases.flatMap((entry) =>
      FORMS.map(async (form) => {
        const fragment = await fragmentOf(entry, form);

        return fragment === undefined
          ? []
          : [
              {
                document: documentHash(entry.document),
                form: form.form,
                fragment,
                model: entry.model,
                name: `${entry.name}, ${form.form === "edit" ? "relative to its template" : "whole"}`,
                seed: entry.seed,
                tick: entry.tick,
              },
            ];
      }),
    ),
  )
).flat();

writeFileSync(
  join(import.meta.dirname, "..", "test", "fixtures", "document-link-reference.json"),
  `${JSON.stringify(rows, undefined, 2)}\n`,
);
