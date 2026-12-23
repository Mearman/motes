import { deflateCodec, encodeState } from "@mearman/motes/web";
import type { ViewerState } from "@mearman/motes/web";
import type { MotesDocument } from "@mearman/motes/document";
import { myModelHash } from "../route.ts";
import { templates } from "../templates.ts";
import { go } from "../workbench/commands.tsx";
import { announce } from "../workbench/output-log.ts";
import type { MyModels } from "./store.ts";

/**
 * Keeps a document in My models and opens it there, or says why the browser refused to keep it.
 * @param models - My models.
 * @param document - The document.
 * @param state - The state to open it at; its defaults without one.
 */
export async function openMyModel(
  models: MyModels,
  document: MotesDocument,
  state?: ViewerState,
): Promise<void> {
  const result = models.add(document);
  if (!result.ok) {
    announce("problem", `The model was not saved: ${result.reason}`);

    return;
  }
  const { id } = result;
  go(
    myModelHash(
      id,
      state === undefined
        ? undefined
        : await encodeState({ ...state, model: { id, kind: "id" } }, deflateCodec, templates),
    ),
  );
}
