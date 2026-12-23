import { describe, expect, it } from "vitest";
import {
  experimentHash,
  experimentsHash,
  modelHash,
  myModelHash,
  myModelsHash,
  newExperimentHash,
  newModelHash,
  newOwnExperimentHash,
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

  it("reads the models kept in this browser, one of them with and without a state, and a new one", () => {
    expect(parseRoute(myModelsHash())).toEqual({ kind: "my-models" });
    expect(parseRoute(myModelHash("a-1"))).toEqual({
      id: "a-1",
      kind: "my-model",
      state: undefined,
    });
    expect(parseRoute(myModelHash("a-1", "3.abc"))).toEqual({
      id: "a-1",
      kind: "my-model",
      state: "3.abc",
    });
    expect(parseRoute(newModelHash())).toEqual({ kind: "new-model" });
  });

  it("reads the experiments, an experiment link, a new experiment on a model and a worked example", () => {
    expect(parseRoute(experimentsHash())).toEqual({ kind: "experiments" });
    expect(parseRoute(experimentHash("1.abc"))).toEqual({ kind: "experiment", state: "1.abc" });
    expect(parseRoute(newOwnExperimentHash("3.abc"))).toEqual({
      kind: "new-own-experiment",
      state: "3.abc",
    });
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
      "#/mine/",
      "#/mine//3.abc",
      "#/experiment/",
      "#/experiments/model/",
      "#/experiments/run/",
      "#/elsewhere",
      "#x",
    ]) {
      expect(parseRoute(hash)).toEqual({ hash, kind: "unknown" });
    }
  });
});
