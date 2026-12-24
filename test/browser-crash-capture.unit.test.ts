import { describe, expect, it } from "vitest";
import {
  ARM_CRASHES,
  COLLECT_CRASHES,
  WHEN_NOT_PASSED,
  crashCaptureGaps,
  jobs,
} from "./support/workflow.ts";

describe("the crash reports of the browser jobs", () => {
  it("keeps the stack of a browser process that crashes in every job that runs Playwright", () => {
    expect(crashCaptureGaps(jobs())).toEqual([]);
  });

  describe("finds a job that would lose it", () => {
    const ARM = { run: ARM_CRASHES };
    const CHECK = { run: "pnpm e2e --project=webkit" };
    const COLLECT = { if: WHEN_NOT_PASSED, run: COLLECT_CRASHES };
    const UPLOAD = {
      if: WHEN_NOT_PASSED,
      uses: "actions/upload-artifact@v4",
      with: { path: "test-results\nplaywright-report\n" },
    };
    const gapsOf = (
      steps: readonly Record<string, unknown>[],
      container?: Readonly<Record<string, unknown>>,
    ): readonly string[] =>
      crashCaptureGaps(
        new Map([["browser", container === undefined ? { steps } : { container, steps }]]),
      );

    it("accepts a job that arms, collects and uploads, and one that runs no Playwright", () => {
      expect(gapsOf([ARM, CHECK, COLLECT, UPLOAD])).toEqual([]);
      expect(gapsOf([ARM, CHECK, COLLECT, UPLOAD], { options: "--init --privileged" })).toEqual([]);
      expect(gapsOf([{ run: "pnpm test" }])).toEqual([]);
    });

    it.each([
      ["never armed", [CHECK, COLLECT, UPLOAD]],
      ["armed after the checks", [CHECK, ARM, COLLECT, UPLOAD]],
      ["armed under a condition", [{ ...ARM, if: "always()" }, CHECK, COLLECT, UPLOAD]],
      ["never collected", [ARM, CHECK, UPLOAD]],
      ["collected only when it passed", [ARM, CHECK, { run: COLLECT_CRASHES }, UPLOAD]],
      ["collected after the upload", [ARM, CHECK, UPLOAD, COLLECT]],
      ["never uploaded", [ARM, CHECK, COLLECT]],
    ])("%s", (_name, steps) => {
      expect(gapsOf(steps)).toHaveLength(1);
    });

    it("in a container that cannot set the core pattern", () => {
      expect(gapsOf([ARM, CHECK, COLLECT, UPLOAD], { options: "--init" })).toHaveLength(1);
    });
  });
});
