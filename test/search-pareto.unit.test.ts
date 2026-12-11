import { describe, expect, it } from "vitest";
import {
  crowdingDistance,
  dominates,
  hypervolume2d,
  nonDominatedSort,
  paretoFront,
} from "../src/search/pareto.ts";

const points: number[][] = [
  [1, 5],
  [2, 3],
  [4, 1],
  [3, 4],
  [5, 2],
  [4, 5],
  [6, 6],
];

describe("dominates", () => {
  it("needs no worse everywhere and better somewhere", () => {
    expect(dominates([1, 2], [2, 3])).toBe(true);
    expect(dominates([1, 3], [2, 3])).toBe(true);
    expect(dominates([2, 3], [2, 3])).toBe(false);
    expect(dominates([1, 4], [2, 3])).toBe(false);
    expect(dominates([2, 3], [1, 2])).toBe(false);
  });
});

describe("nonDominatedSort", () => {
  it("ranks a hand-built set", () => {
    expect(nonDominatedSort(points)).toEqual([[0, 1, 2], [3, 4], [5], [6]]);
  });

  it("keeps equal vectors on one front", () => {
    expect(
      nonDominatedSort([
        [1, 1],
        [1, 1],
        [2, 2],
      ]),
    ).toEqual([[0, 1], [2]]);
  });

  it("handles one objective as a total order with ties", () => {
    expect(nonDominatedSort([[3], [1], [2], [1]])).toEqual([[1, 3], [2], [0]]);
  });

  it("returns no fronts for no points", () => {
    expect(nonDominatedSort([])).toEqual([]);
  });
});

describe("crowdingDistance", () => {
  it("gives the extremes infinity and sums normalised neighbour gaps", () => {
    expect(crowdingDistance(points, [0, 1, 2])).toEqual([
      Number.POSITIVE_INFINITY,
      2,
      Number.POSITIVE_INFINITY,
    ]);
    const front = [
      [0, 4],
      [1, 2],
      [3, 1],
      [4, 0],
    ];
    expect(crowdingDistance(front, [0, 1, 2, 3])).toEqual([
      Number.POSITIVE_INFINITY,
      1.5,
      1.25,
      Number.POSITIVE_INFINITY,
    ]);
  });

  it("follows the order of the front given, not index order", () => {
    const front = [
      [0, 4],
      [1, 2],
      [3, 1],
      [4, 0],
    ];
    expect(crowdingDistance(front, [2, 0, 3, 1])).toEqual([
      1.25,
      Number.POSITIVE_INFINITY,
      Number.POSITIVE_INFINITY,
      1.5,
    ]);
  });

  it("is infinite for one or two members", () => {
    expect(crowdingDistance(points, [4])).toEqual([Number.POSITIVE_INFINITY]);
  });
});

describe("paretoFront", () => {
  it("returns the first front in input order", () => {
    const evaluations = points.map((objectives, id) => ({
      candidate: { id, values: {} },
      objectives,
    }));
    expect(paretoFront(evaluations).map((e) => e.candidate.id)).toEqual([0, 1, 2]);
  });
});

describe("hypervolume2d", () => {
  it("measures the dominated area below the reference", () => {
    expect(hypervolume2d([[1, 1]], [3, 3])).toBe(4);
    expect(
      hypervolume2d(
        [
          [1, 2],
          [2, 1],
        ],
        [3, 3],
      ),
    ).toBe(3);
    expect(
      hypervolume2d(
        [
          [1, 2],
          [2, 1],
          [2.5, 2.5],
        ],
        [3, 3],
      ),
    ).toBe(3);
    expect(hypervolume2d([[4, 1]], [3, 3])).toBe(0);
  });
});
