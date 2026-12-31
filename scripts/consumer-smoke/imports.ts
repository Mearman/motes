/**
 * Imports every subpath the installed `@mearman/motes` exports, from a throwaway project the package is installed in, and writes `declared.ts`, which imports the types of every one, for the compiler to check the package's declarations as a strict project reads them.
 */
import { readFileSync, writeFileSync } from "node:fs";

const manifest: unknown = JSON.parse(
  readFileSync("node_modules/@mearman/motes/package.json", "utf8"),
);
if (
  typeof manifest !== "object" ||
  manifest === null ||
  !("exports" in manifest) ||
  typeof manifest.exports !== "object" ||
  manifest.exports === null
) {
  throw new Error("the installed package declares no exports");
}
writeFileSync(
  "declared.ts",
  Object.keys(manifest.exports)
    .filter((subpath) => !subpath.endsWith(".json"))
    .map(
      (subpath, index) =>
        `import * as entry${String(index)} from "@mearman/motes${subpath.slice(1)}";\nexport { entry${String(index)} };\n`,
    )
    .join(""),
);
await Promise.all(
  Object.keys(manifest.exports).map(async (subpath) => {
    const specifier = `@mearman/motes${subpath.slice(1)}`;
    await import(specifier, specifier.endsWith(".json") ? { with: { type: "json" } } : undefined);
    console.log(`imports ${specifier}`);
  }),
);
