import { readdirSync, readFileSync } from "node:fs";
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

  it("wait for the world's and the source's ready markers on every model page, which the app sets once each has drawn", () => {
    const source = readFileSync(join(ROOT, "app", "src", "components", "model-source.tsx"), "utf8");
    const stage = readFileSync(join(ROOT, "app", "src", "components", "stage.tsx"), "utf8");
    expect(source).toContain("data-source-ready=");
    expect(stage).toContain("data-world-ready=");
    expect(SPEC).toContain('[data-world-ready="true"]');
    expect(SPEC).toContain('[data-source-ready="true"]');
    expect(SPEC).toContain('[data-source-ready="false"]');
  });

  it("wait for the blocks to be whole on every model page, which the source's ready marker does not say", () => {
    expect(SPEC).toContain("waitForBlocksWhole");
    const view = readFileSync(
      join(ROOT, "app", "src", "blocks", "document-blocks-view.tsx"),
      "utf8",
    );
    expect(view).toContain("data-drawing");
  });

  it("are the only e2e files that read the source's ready marker, and then only before the blocks check", () => {
    const readers = readdirSync(join(ROOT, "e2e"))
      .filter((name) => name.endsWith(".ts"))
      .filter((name) =>
        readFileSync(join(ROOT, "e2e", name), "utf8").includes("data-source-ready"),
      );
    expect(readers).toEqual(["screenshots.e2e.spec.ts"]);
    expect(SPEC.indexOf("await waitForBlocksWhole(")).toBeGreaterThan(
      SPEC.indexOf("data-source-ready"),
    );
  });

  it("photograph the source panel in its code views and its split view, and the hypercube with its fourth axis control, as pages of their own", () => {
    for (const name of ["model-typescript", "model-python", "model-split", "model-hypercube"]) {
      expect(SPEC, name).toContain(`name: "${name}"`);
    }
    expect(SPEC).toContain("#/model/life-hypercubic");
    expect(SPEC).toMatch(/getByRole\("slider", \{ name: \/Position along w\/u \}\)/u);
  });

  it("photograph the views no address opens and the pages of the user's own, as pages of their own", () => {
    for (const name of [
      "model-hexagons",
      "model-selection",
      "model-selected-block",
      "model-two-views",
      "worked-example-command",
      "model-python-check",
      "model-rule-trace",
      "model-stage-error",
      "model-stage-error-source",
      "my-models",
      "new-model",
    ]) {
      expect(SPEC, name).toContain(`name: "${name}"`);
    }
  });

  it("choose the source panel's views through the shared helpers, so a capture shows the views it is named for and waits for them to draw", () => {
    expect(SPEC).toContain('from "./support/views.ts"');
    expect(SPEC).toContain("showOnly(");
    expect(SPEC).toContain("showView(");
  });
});
