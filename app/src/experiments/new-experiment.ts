import { deflateCodec, encodeState } from "@mearman/motes/web";
import type { ModelReference } from "@mearman/motes/web";
import { newExperimentHash, newOwnExperimentHash } from "../route.ts";
import { templates } from "../templates.ts";
import { unviewedState } from "../viewer-state.ts";

/**
 * The fragment that opens a new experiment on a model: by its id for one of the library, and with the model in the address for an edited one, a document or code.
 * @param link - The model as a run link carries it.
 * @returns The fragment.
 */
export async function newExperimentOn(link: ModelReference): Promise<string> {
  return link.kind === "id"
    ? newExperimentHash(link.id)
    : newOwnExperimentHash(await encodeState(unviewedState(link), deflateCodec, templates));
}
