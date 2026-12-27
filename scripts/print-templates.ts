import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DOCUMENT_VERSION, printPython, printTypeScript } from "../src/document/index.ts";
import { documentFixtures, FIXTURES } from "../test/support/documents.ts";
import { validDocument } from "../test/support/print-cases.ts";

/**
 * Writes the golden programs of the template documents (`test/fixtures/document/print`): each template printed as TypeScript and as Python, which `test/document-print.unit.test.ts` compares the printers with. Run it after a deliberate change to a template or a printer, and review the diff: `node scripts/print-templates.ts`.
 */
const PRINTERS = [
  ["ts", printTypeScript],
  ["py", printPython],
] as const;
const templates = documentFixtures().filter((entry) => entry.version === DOCUMENT_VERSION);
for (const { name, raw } of templates) {
  const document = validDocument(raw);
  for (const [extension, print] of PRINTERS) {
    writeFileSync(join(FIXTURES, "print", `${name}.${extension}.txt`), print(document).text);
  }
}
console.log(
  `${String(templates.length)} templates printed in ${String(PRINTERS.length)} languages`,
);
