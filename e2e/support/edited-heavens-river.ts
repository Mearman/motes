import type { MotesDocument } from "../../src/document/index.ts";
import { diskTemplates } from "../../test/support/documents.ts";

const MODEL = "heavens-river";
/** The salt of heavens-river's setup in its template, and the one the edit gives it, which seeds the world differently. */
const SALT = { from: 0x48_52_00_01, to: 0x48_52_00_02 };

/**
 * The template document of heavens-river with its setup's salt changed, as an edit in the editor makes it, so a page builds its world from the document and not from the library's model.
 * @returns The edited document.
 * @throws Error when the template is missing or its salt is not the one edited.
 */
export async function editedHeavensRiver(): Promise<MotesDocument> {
  const template = await diskTemplates(MODEL);
  if (template === undefined) {
    throw new Error(`${MODEL} has no template document`);
  }
  if (template.setup.salt !== SALT.from) {
    throw new Error(`the template's salt is ${String(template.setup.salt)}, not the one edited`);
  }

  return { ...template, setup: { ...template.setup, salt: SALT.to } };
}
