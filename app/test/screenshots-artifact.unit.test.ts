import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SCREENSHOT_DIRECTORY } from "../../e2e/support/screenshots.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const WORKFLOW = readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
const SPEC = readFileSync(join(ROOT, "e2e", "screenshots.e2e.spec.ts"), "utf8");
const IGNORE = readFileSync(join(ROOT, ".gitignore"), "utf8");

/** The workflow's text from the browser-engine job to the job that follows it. */
function engineJob(): string {
  const start = WORKFLOW.indexOf("  engine:\n");
  const end = WORKFLOW.indexOf("\n  engines:\n", start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);

  return WORKFLOW.slice(start, end);
}

describe("the screenshots CI keeps", () => {
  it("are uploaded by the browser-engine job on every run, whatever the checks' result, from the directory the spec writes", () => {
    const job = engineJob();
    const upload = job.slice(job.indexOf("ux-screenshots-"));
    expect(job).toContain("name: ux-screenshots-");
    expect(upload).toContain(`path: ${SCREENSHOT_DIRECTORY}\n`);
    const step = job.slice(job.lastIndexOf("- if:", job.indexOf("name: ux-screenshots-")));
    expect(step).toContain("always()");
  });

  it("are written by a spec that writes to that directory", () => {
    expect(SPEC).toContain("SCREENSHOT_DIRECTORY");
    expect(SPEC).toContain("page.screenshot");
  });

  it("cover a phone and a desktop width in both colour schemes", () => {
    for (const fragment of ["width: 375", "width: 1440", '"light"', '"dark"']) {
      expect(SPEC).toContain(fragment);
    }
  });

  it("are never committed: the directory is ignored", () => {
    expect(IGNORE.split("\n")).toContain(`${SCREENSHOT_DIRECTORY}/`);
  });

  it("wait for the world to have drawn on every model page, not only for its heading", () => {
    const modelPages = [...SPEC.matchAll(/\{[^{}]*hash: "#\/model\/[^{}]*\}/gu)].map(
      (match) => match[0],
    );
    expect(modelPages.length).toBeGreaterThan(0);
    for (const page of modelPages) {
      expect(page).toContain("world: true");
    }
    expect(SPEC).toMatch(/getByTestId\("world-canvas"\)[\s\S]*?"data-frames"/u);
  });

  it("wait for the editor's ready marker on every model page, which the editor sets once it has mounted", () => {
    const editor = readFileSync(join(ROOT, "app", "src", "editor", "editor.tsx"), "utf8");
    expect(editor).toContain("data-editor-ready=");
    expect(SPEC).toMatch(/data-editor-ready="true"/u);
    expect(SPEC).toMatch(/data-editor-ready="false"/u);
  });
});
