/**
 * Imports every subpath the installed `@mearman/motes` exports, from a throwaway project the package is installed in.
 */
import { readFileSync } from "node:fs";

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
await Promise.all(
  Object.keys(manifest.exports).map(async (subpath) => {
    const specifier = `@mearman/motes${subpath.slice(1)}`;
    await import(specifier, specifier.endsWith(".json") ? { with: { type: "json" } } : undefined);
    console.log(`imports ${specifier}`);
  }),
);
