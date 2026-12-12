import { describe, expect, it } from "vitest";
import {
  experimentHash,
  experimentsHash,
  modelHash,
  newExperimentHash,
  parseRoute,
  presetHash,
  runHash,
} from "../src/route.ts";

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

  it("reads the experiments, an experiment link, a new experiment on a model and a worked example", () => {
    expect(parseRoute(experimentsHash())).toEqual({ kind: "experiments" });
    expect(parseRoute(experimentHash("1.abc"))).toEqual({ kind: "experiment", state: "1.abc" });
    expect(parseRoute(newExperimentHash("predator-prey"))).toEqual({
      kind: "new-experiment",
      model: "predator-prey",
    });
    expect(parseRoute(presetHash("sandpile-threshold"))).toEqual({
      id: "sandpile-threshold",
      kind: "preset",
    });
  });

  it("names anything else unknown, keeping the fragment for the message", () => {
    for (const hash of [
      "#/model/",
      "#/run/",
      "#/experiment/",
      "#/experiments/model/",
      "#/elsewhere",
      "#x",
    ]) {
      expect(parseRoute(hash)).toEqual({ hash, kind: "unknown" });
    }
  });
});
