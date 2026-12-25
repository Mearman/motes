/**
 * Runs every program the documentation shows as a reader would: saved under the name the page gives, in a project the packages are installed in, by the command the page gives. Exits with 1 when one fails or prints anything but what the page shows.
 *
 * Usage: node scripts/run-doc-examples.ts <node-project> <python-project> <cargo-project>
 */
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, delimiter, dirname, join } from "node:path";
import { examplesOf } from "./doc-examples.ts";

const ROOT = join(import.meta.dirname, "..");
const [node, python, cargo] = process.argv.slice(2);
if (node === undefined || python === undefined || cargo === undefined) {
  throw new Error(
    "usage: node scripts/run-doc-examples.ts <node-project> <python-project> <cargo-project>",
  );
}
const PROJECTS: Readonly<Record<string, string>> = { js: node, python, rust: cargo, ts: node };

const pages = execFileSync("git", ["ls-files", "-z", "*.md"], { cwd: ROOT, encoding: "utf8" })
  .split("\0")
  .filter((path) => path !== "");
let failed = false;
for (const page of pages) {
  for (const example of examplesOf(readFileSync(join(ROOT, page), "utf8")).examples) {
    const project = PROJECTS[example.language];
    if (project === undefined) {
      throw new Error(`no project runs ${example.language}`);
    }
    const saved = join(project, example.file);
    mkdirSync(dirname(saved), { recursive: true });
    writeFileSync(saved, example.code);
    if (example.input !== undefined) {
      const input = join(ROOT, dirname(page), example.input);
      copyFileSync(input, join(project, basename(input)));
    }
    const [program, ...words] = example.command.split(" ");
    if (program === undefined) {
      throw new Error(`${page}:${String(example.line)} names no command`);
    }
    const run = spawnSync(program, words, {
      cwd: project,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: [join(python, ".venv", "bin"), process.env.PATH].join(delimiter),
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
    const printed = run.stdout.replaceAll("\r", "");
    if (run.status === 0 && printed === example.output) {
      console.log(`${page}:${String(example.line)} prints what the page shows`);
    } else {
      failed = true;
      console.error(
        `${page}:${String(example.line)} ended with ${String(run.status)}.\nThe page shows:\n${example.output}It printed:\n${printed}`,
      );
    }
  }
}
process.exitCode = failed ? 1 : 0;
