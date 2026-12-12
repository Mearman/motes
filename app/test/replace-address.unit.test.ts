// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { replaceAddress } from "../src/hooks/replace-address.ts";

const ORIGIN = `${window.location.origin}/`;

describe("rewriting the address in place", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", `${ORIGIN}#/model/life`);
  });

  it("writes the fragment when the address has not moved", async () => {
    expect(await replaceAddress(async () => Promise.resolve("#/run/state"))).toBe(true);
    expect(window.location.hash).toBe("#/run/state");
  });

  it("leaves the address alone when the user navigated while the fragment was being worked out", async () => {
    let finish: (hash: string) => void = () => undefined;
    const slow = new Promise<string>((resolve) => {
      finish = resolve;
    });
    const written = replaceAddress(async () => slow);
    window.location.hash = "#/experiments";
    finish("#/run/state");

    expect(await written).toBe(false);
    expect(window.location.hash).toBe("#/experiments");
  });
});
