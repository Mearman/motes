import { describe, expect, it } from "vitest";
import { identifierWords } from "../src/components/identifier-words.tsx";

/**
 * The words of an identifier, without their offsets.
 * @param name - The identifier.
 * @returns Its words.
 */
function words(name: string): readonly string[] {
  return identifierWords(name).map(({ word }) => word);
}

describe("identifierWords", () => {
  it("splits camelCase before each word's capital", () => {
    expect(words("separationDistance")).toEqual(["separation", "Distance"]);
    expect(words("meanNearestNeighbour")).toEqual(["mean", "Nearest", "Neighbour"]);
  });

  it("splits after an underscore or a hyphen, keeping it with the word before", () => {
    expect(words("initial_population")).toEqual(["initial_", "population"]);
    expect(words("wolf-reproduction")).toEqual(["wolf-", "reproduction"]);
  });

  it("splits before a capital after a digit, and keeps an acronym whole", () => {
    expect(words("layer2Size")).toEqual(["layer2", "Size"]);
    expect(words("CO2")).toEqual(["CO2"]);
  });

  it("joins back to the identifier, with each word at its offset", () => {
    const name = "aBaB_aB";
    const found = identifierWords(name);
    expect(found.map(({ word }) => word).join("")).toBe(name);
    expect(found.every(({ at, word }) => name.slice(at, at + word.length) === word)).toBe(true);
  });

  it("leaves a single word as it is", () => {
    expect(words("size")).toEqual(["size"]);
  });
});
