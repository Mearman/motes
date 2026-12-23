import { LinkPayloadError } from "@mearman/motes/document";
import { deflateCodec, encodeState } from "@mearman/motes/web";
import { openCode } from "../open.ts";
import { runHash } from "../route.ts";
import { templates } from "../templates.ts";
import { unviewedState } from "../viewer-state.ts";
import type { MotesDocument } from "@mearman/motes/document";

/** What importing a model's code gives: a document to keep in My models, for code of the block dialect; the address that opens it, for a model written as code outside it; or why it is no model. */
export type Imported =
  | { readonly kind: "address"; readonly hash: string }
  | { readonly kind: "document"; readonly document: MotesDocument }
  | { readonly kind: "problem"; readonly message: string };

/**
 * Reads a model's code, pasted or from a file, in either language.
 * @param text - The code.
 * @returns What to open.
 */
export async function importCode(text: string): Promise<Imported> {
  const state = unviewedState({ kind: "source", source: text });
  const opened = await openCode(text, state);
  if (opened.kind === "document") {
    return { document: opened.document, kind: "document" };
  }
  if (opened.kind !== "code") {
    return {
      kind: "problem",
      message:
        "This code is no model: it imports neither the TypeScript engine (@mearman/motes-wasm) nor the Python engine (motes).",
    };
  }
  try {
    return { hash: runHash(await encodeState(state, deflateCodec, templates)), kind: "address" };
  } catch (error) {
    if (error instanceof LinkPayloadError) {
      return {
        kind: "problem",
        message: `Code outside the block dialect is kept in its address alone, and this is too long for one. ${error.message}`,
      };
    }
    throw error;
  }
}
