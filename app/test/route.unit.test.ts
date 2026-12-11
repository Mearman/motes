import { describe, expect, it } from "vitest";
import { modelHash, parseRoute, runHash } from "../src/route.ts";

describe("routes", () => {
  it("opens the gallery for an empty fragment", () => {
    for (const hash of ["", "#", "#/"]) {
      expect(parseRoute(hash)).toEqual({ kind: "gallery" });
    }
  });

  it("reads a model and a stored state from the fragment", () => {
    expect(parseRoute(modelHash("fire-spread"))).toEqual({ id: "fire-spread", kind: "model" });
    expect(parseRoute(runHash("1.abc"))).toEqual({ kind: "run", state: "1.abc" });
  });

  it("names anything else unknown, keeping the fragment for the message", () => {
    for (const hash of ["#/model/", "#/run/", "#/elsewhere", "#x"]) {
      expect(parseRoute(hash)).toEqual({ hash, kind: "unknown" });
    }
  });
});
