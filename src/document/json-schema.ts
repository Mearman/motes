import * as z from "zod/mini";
import { documentSchema } from "./schema.ts";

/**
 * The JSON Schema (draft 2020-12) of the document, derived from the same definition as the type and the validator. The package build writes it to `dist/document/document.schema.json`; it is never committed.
 * @returns The schema as a plain object.
 */
export function documentJsonSchema(): z.core.JSONSchema.BaseSchema {
  return z.toJSONSchema(documentSchema, { target: "draft-2020-12" });
}
