import { readdirSync } from "node:fs";
import { join } from "node:path";

const WHEELS = join(import.meta.dirname, "..", "..", "crates", "motes-py", "dist-pyodide");

/**
 * The one motes wheel built for Pyodide, which `pnpm build:pyodide` makes.
 * @returns Its path.
 * @throws Error when there is none or more than one.
 */
export function pyodideWheel(): string {
  const [name, ...others] = readdirSync(WHEELS).filter((file) => file.endsWith(".whl"));
  if (name === undefined || others.length > 0) {
    throw new Error(`expected one wheel in ${WHEELS}: run pnpm build:pyodide`);
  }

  return join(WHEELS, name);
}
