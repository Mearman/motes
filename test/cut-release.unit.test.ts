import { describe, expect, it } from "vitest";
import { cut, newTags, type Environment, type ReleaseState } from "../scripts/cut-release.ts";

const FAILED = 1;

/** What a fake world does: the tags at HEAD before and after semantic-release, its exit code and the state of each tag's GitHub release. */
interface World {
  readonly before: readonly string[];
  readonly after: readonly string[];
  readonly exitCode: number;
  readonly releases: Readonly<Record<string, ReleaseState>>;
}

/**
 * Builds an environment over a fake world, recording the order of its calls.
 * @param world - The fake world.
 * @returns The environment and the calls made on it.
 */
function environmentOf(world: World): { env: Environment; calls: string[] } {
  const calls: string[] = [];
  let ran = false;
  const env: Environment = {
    tagsAtHead: () => {
      calls.push("tags");

      return ran ? world.after : world.before;
    },
    semanticRelease: () => {
      calls.push("semantic-release");
      ran = true;

      return world.exitCode;
    },
    releaseState: (tag) => {
      calls.push(`release ${tag}`);

      return world.releases[tag] ?? "absent";
    },
  };

  return { env, calls };
}

describe("newTags", () => {
  it("lists the tags after that were not there before, in order", () => {
    expect(newTags(["v1.0.0"], ["v1.0.0", "v1.0.1", "v1.0.2"])).toEqual(["v1.0.1", "v1.0.2"]);
  });

  it("lists nothing when the tags did not change", () => {
    expect(newTags(["v1.0.0"], ["v1.0.0"])).toEqual([]);
  });
});

describe("cutting a release", () => {
  it("hands over the tag semantic-release cut when it succeeds", () => {
    const { env } = environmentOf({
      before: [],
      after: ["v1.0.1"],
      exitCode: 0,
      releases: { "v1.0.1": "published" },
    });
    expect(cut(env)).toMatchObject({ ok: true, tag: "v1.0.1" });
  });

  it("hands over no tag when semantic-release succeeds and cuts nothing", () => {
    const { env, calls } = environmentOf({
      before: ["v1.0.0"],
      after: ["v1.0.0"],
      exitCode: 0,
      releases: {},
    });
    expect(cut(env)).toMatchObject({ ok: true, tag: "" });
    expect(calls).not.toContain("release v1.0.0");
  });

  it("fails when semantic-release succeeds yet cut more than one tag", () => {
    const { env } = environmentOf({
      before: [],
      after: ["v1.0.1", "v1.0.2"],
      exitCode: 0,
      releases: {},
    });
    expect(cut(env)).toMatchObject({ ok: false });
  });

  it("succeeds with the tag when semantic-release failed after the tag and the published release both exist", () => {
    const { env } = environmentOf({
      before: ["v4.0.10"],
      after: ["v4.0.10", "v4.0.11"],
      exitCode: FAILED,
      releases: { "v4.0.11": "published" },
    });
    expect(cut(env)).toMatchObject({ ok: true, tag: "v4.0.11" });
  });

  it("names the recovered tag in its message", () => {
    const { env } = environmentOf({
      before: [],
      after: ["v4.0.11"],
      exitCode: FAILED,
      releases: { "v4.0.11": "published" },
    });
    expect(cut(env).message).toContain("v4.0.11");
  });

  it("fails when semantic-release failed and left no new tag", () => {
    const { env, calls } = environmentOf({
      before: ["v4.0.10"],
      after: ["v4.0.10"],
      exitCode: FAILED,
      releases: { "v4.0.10": "published" },
    });
    expect(cut(env)).toMatchObject({ ok: false, exitCode: FAILED });
    expect(calls).not.toContain("release v4.0.10");
  });

  it("fails when semantic-release failed after the tag and the release is a draft", () => {
    const { env } = environmentOf({
      before: [],
      after: ["v4.0.11"],
      exitCode: FAILED,
      releases: { "v4.0.11": "draft" },
    });
    expect(cut(env)).toMatchObject({ ok: false, exitCode: FAILED });
  });

  it("fails when semantic-release failed after the tag and there is no release", () => {
    const { env } = environmentOf({
      before: [],
      after: ["v4.0.11"],
      exitCode: FAILED,
      releases: {},
    });
    expect(cut(env)).toMatchObject({ ok: false, exitCode: FAILED });
  });

  it("fails when semantic-release failed and more than one new tag exists, though each has a release", () => {
    const { env } = environmentOf({
      before: [],
      after: ["v4.0.11", "v4.0.12"],
      exitCode: FAILED,
      releases: { "v4.0.11": "published", "v4.0.12": "published" },
    });
    expect(cut(env)).toMatchObject({ ok: false, exitCode: FAILED });
  });

  it("keeps semantic-release's own exit code when it fails", () => {
    const code = 7;
    const { env } = environmentOf({ before: [], after: [], exitCode: code, releases: {} });
    expect(cut(env)).toMatchObject({ ok: false, exitCode: code });
  });

  it("reads the tags before it runs semantic-release and again after", () => {
    const { env, calls } = environmentOf({
      before: [],
      after: ["v1.0.1"],
      exitCode: 0,
      releases: {},
    });
    cut(env);
    expect(calls.slice(0, 3)).toEqual(["tags", "semantic-release", "tags"]);
  });
});
