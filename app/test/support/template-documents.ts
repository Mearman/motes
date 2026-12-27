import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { documentSchema, migrateDocument } from "@mearman/motes/document";
import type { MotesDocument } from "@mearman/motes/document";
import { TEMPLATES } from "../../../test/support/documents.ts";

function readDocument(file: string): MotesDocument {
  const raw: unknown = JSON.parse(readFileSync(join(TEMPLATES, file), "utf8"));

  return documentSchema.parse(migrateDocument(raw));
}

/** The template document of every registered model, by its file's name. */
export const TEMPLATE_DOCUMENTS: readonly (readonly [string, MotesDocument])[] = readdirSync(
  TEMPLATES,
)
  .filter((file) => file.endsWith(".json"))
  .map((file) => [file, readDocument(file)] as const);
