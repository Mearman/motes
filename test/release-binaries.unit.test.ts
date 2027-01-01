import { describe, expect, it } from "vitest";
import { jobs, stepsOf } from "./support/workflow.ts";

const JOB = "publish-cli-binaries";

/**
 * The shell text of the job's steps, one entry for each step that runs a command.
 * @returns The commands, in order.
 */
function commands(): readonly string[] {
  return stepsOf(JOB).flatMap((step) => (typeof step.run === "string" ? [step.run] : []));
}

describe("the command line binaries attached to a release", () => {
  it("takes its turn per tag, so two runs on one tag never replace each other's checksums", () => {
    expect(jobs().get(JOB)?.concurrency).toEqual({
      group: "cli-binaries-${{ needs.version.outputs.tag }}",
      "cancel-in-progress": false,
    });
  });

  it("stops when the release cannot be read, and never takes that for a release without checksums", () => {
    const lookups = commands()
      .flatMap((command) => command.split("\n"))
      .filter((line) => line.includes("gh release view"));

    expect(lookups).toHaveLength(1);
    // A lookup in a condition or a pipeline, or followed by anything that keeps it from failing, has its failure read as an answer, so only a bare assignment, which the shell's `-e` stops on, is one.
    expect(lookups[0]?.trim()).toMatch(/^[a-z]+="\$\(gh release view [^|;&]*\)"$/u);
    const step = commands().find((command) => command.includes("gh release view")) ?? "";
    expect(step).not.toMatch(/\|\||set \+e/u);
  });

  it("puts the checksums back last, after every archive", () => {
    const uploads = commands().filter((command) => command.includes("gh release upload"));

    expect(uploads).toHaveLength(2);
    expect(uploads[0]).toContain("--clobber");
    expect(uploads[1]).toContain("SHA256SUMS");
  });
});
