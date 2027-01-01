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
    const step = commands().find((command) => command.includes("gh release view")) ?? "";
    const lines = step
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.trim().startsWith("#"));

    // A lookup in a condition, a pipeline or a block has its failure read as an answer, and one after `set +e` or an `||` is never looked at, so the lookup is the step's first command, a bare assignment, which the shell's `-e` stops on.
    expect(lines[0]?.trim()).toMatch(/^[a-z]+="\$\(gh release view [^|;&]*\)"$/u);
    // Any other lookup, in this step or another, is one whose failure nothing stops.
    expect(
      commands()
        .join("\n")
        .match(/gh release view/gu),
    ).toHaveLength(1);
    expect(step).not.toMatch(/\|\||set\s+\+|errexit|\bif\b[^\n]*\n?[^\n]*gh release view/u);
  });

  it("puts the checksums back last, after every archive", () => {
    const uploads = commands().filter((command) => command.includes("gh release upload"));

    expect(uploads).toHaveLength(2);
    expect(uploads[0]).toContain("--clobber");
    expect(uploads[1]).toContain("SHA256SUMS");
  });
});
