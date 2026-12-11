import { execFileSync } from "node:child_process";
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

/**
 * Builds the motes Python package for Pyodide into `crates/motes-py/dist-pyodide`: the same crate as the PyPI wheels, compiled by maturin through pyodide-build to `wasm32-unknown-emscripten` with the Emscripten version of the Pyodide release the app ships. Needs `uv` and `rustup`; pyodide-build fetches its cross-build environment and Emscripten itself. The Rust toolchain is rust-toolchain.toml's.
 */

const root = join(import.meta.dirname, "..");
const crate = join(root, "crates", "motes-py");
const output = join(crate, "dist-pyodide");
/** The pyodide-build release that builds for the app's Pyodide. */
const PYODIDE_BUILD = "0.34.4";
/** The cross-build environment of the Pyodide release line of the app's `pyodide` dependency (314.x, platform ABI 2026_0), whose Python runs pyodide-build. */
const XBUILDENV = "314.0.0";
const XBUILDENV_PYTHON = "3.14";
const TARGET = "wasm32-unknown-emscripten";
/** The platform tag and extension of a wheel Pyodide 314 installs. */
const PLATFORM = "-pyemscripten_2026_0_wasm32.whl";

/**
 * Runs a command, echoing it, with its output shown.
 * @param command - The program.
 * @param args - Its arguments.
 * @param cwd - Where it runs.
 */
function run(command: string, args: readonly string[], cwd: string): void {
  process.stderr.write(`$ ${command} ${args.join(" ")}\n`);
  execFileSync(command, args, { cwd, stdio: "inherit" });
}

const pyodide = [
  "--python",
  XBUILDENV_PYTHON,
  "--from",
  `pyodide-build==${PYODIDE_BUILD}`,
  "--with",
  "pyodide-cli",
  "pyodide",
];
run("rustup", ["target", "add", TARGET], root);
run("uvx", [...pyodide, "xbuildenv", "install", XBUILDENV], crate);
rmSync(output, { force: true, recursive: true });
run("uvx", [...pyodide, "build", "--outdir", output], crate);
const wheels = readdirSync(output).filter((name) => name.endsWith(PLATFORM));
if (wheels.length !== 1) {
  throw new Error(`expected one Pyodide wheel in ${output}, found ${JSON.stringify(wheels)}`);
}
process.stderr.write(`built ${String(wheels[0])}\n`);
