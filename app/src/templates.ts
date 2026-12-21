import { checkDocument } from "@mearman/motes/document";
import type { MotesDocument } from "@mearman/motes/document";
import type { TemplateSource } from "@mearman/motes/web";

/** The template documents of the registered models, by file name, each loaded on first use, so the app's first load holds none of them. */
const DOCUMENTS = import.meta.glob<unknown>("../../src/models/documents/*.json", {
  import: "default",
});

/**
 * What loads a registered model's template document and checks it.
 * @param id - The model's id.
 * @returns The loader, or undefined when the model has no template.
 */
export function templateLoader(id: string): (() => Promise<MotesDocument>) | undefined {
  const load = DOCUMENTS[`../../src/models/documents/${id}.json`];
  if (load === undefined) {
    return undefined;
  }

  return async () => {
    const result = checkDocument(await load());
    if (!result.ok) {
      throw new Error(
        `the template document of ${id} is not valid: ${JSON.stringify(result.diagnostics)}`,
      );
    }

    return result.document;
  };
}

/**
 * The app's templates as a link finds them: a link to an edited template carries only the edit, and is read against the template loaded here.
 * @param id - The model's id.
 * @returns The template, or undefined when the model has none.
 */
export const templates: TemplateSource = async (id) => templateLoader(id)?.();
