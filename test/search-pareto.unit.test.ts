import { describe, expect, it } from "vitest";
import {
  crowdingDistance,
  dominates,
  hypervolume2d,
  nonDominatedSort,
  paretoFront,
} from "../src/search/pareto.ts";
import cases from "./fixtures/search-pareto-cases.json" with { type: "json" };

const { points } = cases;

/** The fixture writes an infinite crowding distance as null, which JSON can carry. */
function distances(expected: readonly (number | null)[]): number[] {
  return expected.map((distance) => distance ?? Number.POSITIVE_INFINITY);
}

describe("dominates", () => {
  it("needs no worse everywhere and better somewhere", () => {
    for (const { a, b, expected } of cases.dominates) {
      expect(dominates(a, b)).toBe(expected);
    }
  });
});

describe("nonDominatedSort", () => {
  it("ranks a hand-built set", () => {
    expect(nonDominatedSort(points)).toEqual(cases.sorts["hand-built"].fronts);
  });

  it("keeps equal vectors on one front", () => {
    expect(nonDominatedSort(cases.sorts.equal.points)).toEqual(cases.sorts.equal.fronts);
  });

  it("handles one objective as a total order with ties", () => {
    expect(nonDominatedSort(cases.sorts.oneObjective.points)).toEqual(
      cases.sorts.oneObjective.fronts,
    );
  });

  it("returns no fronts for no points", () => {
    expect(nonDominatedSort([])).toEqual([]);
  });
});

describe("crowdingDistance", () => {
  const { front } = cases.crowding;

  it("gives the extremes infinity and sums normalised neighbour gaps", () => {
    const { ofPoints, ofFront } = cases.crowding;
    expect(crowdingDistance(points, ofPoints.members)).toEqual(distances(ofPoints.distances));
    expect(crowdingDistance(front, ofFront.members)).toEqual(distances(ofFront.distances));
  });

  it("follows the order of the front given, not index order", () => {
    const { reordered } = cases.crowding;
    expect(crowdingDistance(front, reordered.members)).toEqual(distances(reordered.distances));
  });

  it("is infinite for one or two members", () => {
    const { single } = cases.crowding;
    expect(crowdingDistance(points, single.members)).toEqual(distances(single.distances));
  });
});

describe("paretoFront", () => {
  it("returns the first front in input order", () => {
    const evaluations = points.map((objectives, id) => ({
      candidate: { id, values: {} },
      objectives,
    }));
    expect(paretoFront(evaluations).map((e) => e.candidate.id)).toEqual(
      cases.sorts["hand-built"].fronts[0],
    );
  });
});

describe("hypervolume2d", () => {
  it("measures the dominated area below the reference", () => {
    for (const { points: set, reference, area } of cases.hypervolume) {
      expect(hypervolume2d(set, [reference.first, reference.second])).toBe(area);
    }
  });
});
