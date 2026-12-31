import {
  base64urlDecode,
  base64urlEncode,
  deflateCodec,
  encodeState,
  ENGINE_MAJOR_VERSION,
  utf8Decode,
  utf8Encode,
} from "../../src/web/index.ts";
import { diskTemplates } from "../../test/support/documents.ts";

/** A template version no release has, so a link that names it reads as made by another release. */
const OTHER_TEMPLATE_VERSION = "0000000000000000";
/** The model whose title is among the longest of the library, so the way on that names it is as long as any. */
const MODEL = "predator-prey";

/**
 * The address of an edited link as another release would have made it: an edit of the model's template at a version this release does not have.
 * @returns The fragment.
 * @throws Error when the library has no such template or the link does not hold an edit.
 */
export async function staleLink(): Promise<string> {
  const template = await diskTemplates(MODEL);
  if (template === undefined) {
    throw new Error(`the library has no template ${MODEL}`);
  }
  const link = await encodeState(
    {
      engine: ENGINE_MAJOR_VERSION,
      model: {
        document: { ...template, title: `${template.title} edited` },
        id: MODEL,
        kind: "document",
      },
      seed: 1,
      tick: 0,
      values: {},
      view: { axes: [0, 1], cells: true, fixed: [], hiddenAgents: [], layer: 0 },
    },
    deflateCodec,
    diskTemplates,
  );
  const [engine, payload, edit] = link.split(".");
  const parsed: unknown = JSON.parse(utf8Decode(base64urlDecode(payload ?? "")));
  if (typeof parsed !== "object" || parsed === null || edit === undefined) {
    throw new Error("the link holds no edit of a template");
  }
  const older = base64urlEncode(
    utf8Encode(JSON.stringify({ ...parsed, b: OTHER_TEMPLATE_VERSION })),
  );

  return `#/run/${[engine, older, edit].join(".")}`;
}
