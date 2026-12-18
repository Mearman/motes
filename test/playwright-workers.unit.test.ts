import { availableParallelism } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";

/** The configuration as it resolves under the given environment: the module reads `CI` once, on import. */
async function configUnder(ci: string | undefined) {
  vi.resetModules();
  if (ci === undefined) {
    vi.stubEnv("CI", "");
    // An empty string is still defined, so the variable is removed outright.
    Reflect.deleteProperty(process.env, "CI");
  } else {
    vi.stubEnv("CI", ci);
  }
  const { default: config } = await import("../playwright.config.ts");

  return config;
}

/** Playwright's own default worker count: half the logical cores, at least one. */
function playwrightDefaultWorkers(): number {
  return Math.max(1, Math.floor(availableParallelism() / 2));
}

describe("the browser checks' worker count", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is capped on a developer machine, where many browsers loading the app's large lazy chunks from one preview server starve it", async () => {
    const config = await configUnder(undefined);
    expect(config.workers).toBeTypeOf("number");
    expect(config.workers).toBeLessThanOrEqual(playwrightDefaultWorkers());
    expect(config.workers).toBeLessThanOrEqual(2);
  });

  it("is left to Playwright in CI, where each job runs on its own runner", async () => {
    const config = await configUnder("true");
    expect(config.workers).toBeUndefined();
  });
});
