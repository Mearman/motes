import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { documentJsonSchema } from "../src/document/index.ts";

/**
 * Writes the document's JSON Schema, derived from the same definition as its type and validator, beside the built library (`dist/document/document.schema.json`, the target of the `@mearman/motes/document/schema.json` export). It is a build output and is never committed.
 *
 * Usage: `node scripts/emit-document-schema.ts`, after `tsc -p tsconfig.build.json`.
 */
const target = join(import.meta.dirname, "..", "dist", "document", "document.schema.json");
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, `${JSON.stringify(documentJsonSchema(), null, 2)}\n`);
