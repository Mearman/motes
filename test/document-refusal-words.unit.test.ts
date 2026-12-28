import { describe, expect, it } from "vitest";
import {
  DOCUMENT_VERSION,
  checkDocument,
  documentHash,
  parsePython,
  parseTypeScript,
  printPython,
  printTypeScript,
} from "../src/document/index.ts";
import { DECLARATION_RECOGNISERS } from "../src/document/parse-recognisers.ts";
import { fixture, withValue } from "./support/documents.ts";
import type { Step } from "./support/documents.ts";
import type { MotesDocument, ParseDiagnostic } from "../src/document/index.ts";

type Language = "python" | "typescript";

/** Where the Game of Life's program declares its space, which a constant's declaration goes above. */
const SPACE = { python: "life.torus(", typescript: "life.torus(" } as const;

function life(...edits: readonly (readonly [path: readonly Step[], value: unknown])[]): unknown {
  return edits.reduce(
    (document, [path, value]) => withValue(document, path, value),
    fixture("life", DOCUMENT_VERSION),
  );
}

function valid(document: unknown): MotesDocument {
  const result = checkDocument(document);
  if (!result.ok) {
    throw new Error(JSON.stringify(result.diagnostics));
  }

  return result.document;
}

/** The first refusal of the Game of Life's program with lines written above its space. */
function refusal(language: Language, ...lines: readonly string[]): ParseDiagnostic {
  const { text } = (language === "python" ? printPython : printTypeScript)(valid(life()));
  const read = (language === "python" ? parsePython : parseTypeScript)(
    text.replace(SPACE[language], `${lines.join("\n")}\n${SPACE[language]}`),
  );
  const [first] = read.ok ? [] : read.diagnostics;
  if (first === undefined) {
    throw new Error("the program was accepted");
  }

  return first;
}

describe("a constant's name", () => {
  it.each(["SIDE", "sideLength", "SIDE_LENGTH", "side", "itemAt", "INFINITY", "SIDE_"])(
    "may be %s, and comes back from both languages",
    (id) => {
      const document = valid(
        life(
          [["constants"], [{ e: 40, id }]],
          [["space", "sizes", 0], { k: "const", name: id }],
          [["metrics", 0, "e"], { k: "const", name: id }],
        ),
      );
      for (const read of [
        parseTypeScript(printTypeScript(document).text),
        parsePython(printPython(document).text),
      ]) {
        expect(read.ok ? documentHash(read.document) : read.diagnostics).toBe(
          documentHash(document),
        );
      }
    },
  );

  it.each(["None", "True", "False", "NaN", "Infinity", "ReturnType"])(
    "is not %s, a word of one of the languages",
    (id) => {
      const result = checkDocument(life([["constants"], [{ e: 40, id }]]));
      expect(result.ok ? [] : result.diagnostics.map(({ rule }) => rule)).toEqual([
        "reserved-identifier",
      ]);
    },
  );
});

describe("a name that is not allowed", () => {
  it.each([
    [["kinds", 0, "id"], "Cell", "cell"],
    [["params", 0, "id"], "Size", "size"],
    [["metrics", 0, "id"], "On count", "on_count"],
    [["rules", 0, "name"], "Next Step", "next-step"],
    [["name"], "Game of life", "game-of-life"],
    [["constants"], [{ e: 1, id: "side-length" }], "side_length"],
  ] as const)("at %j says what is, with one that would do", (path, value, instead) => {
    const result = checkDocument(life([path, value]));
    const messages = result.ok ? [] : result.diagnostics.map(({ message }) => message);
    expect(messages.join("\n")).toContain("starting with");
    expect(messages.join("\n")).toContain(`such as ${instead}`);
  });
});

/** A count of ticks that is no whole number. */
const HALF_TICK = 0.5;

/** What a refusal must not hold: a pattern, the schema library's own words, or the document's rule and path. */
const INTERNALS = [
  /must match/u,
  /\/\^/u,
  /\(the rule /u,
  /Invalid (?:input|string)/u,
  /expected /u,
];

describe("a refusal of the document's shape", () => {
  it.each<readonly [readonly Step[], unknown]>([
    [["kinds", 0, "id"], "Cell"],
    [["title"], "two\nlines"],
    [["params", 0, "min"], "low"],
    [["params", 0, "t"], "whole"],
    [["space", "sizes"], []],
    [["space", "edge"], "round"],
    [["rules", 0, "mode"], "both"],
    [["rules", 0, "every"], -1],
    [["rules", 0, "every"], HALF_TICK],
    [["setup", "salt"], -1],
    [["setup", "body"], [{ k: "sing" }]],
    [["setup", "body"], [{ body: [], k: "attempts", limit: 0, times: 1, while: true }]],
    [["layers", 0, "palette"], "tartan"],
    [["metrics", 0, "e"], "three"],
    [["metrics", 0, "colour"], "red"],
    [["metrics"], undefined],
  ])("at %j is in plain words", (path, value) => {
    const result = checkDocument(life([path, value]));
    const messages = result.ok ? [] : result.diagnostics.map(({ message }) => message);
    expect(messages).not.toEqual([]);
    for (const message of messages) {
      for (const internal of INTERNALS) {
        expect(message).not.toMatch(internal);
      }
    }
  });

  it("names neither a rule nor a path beside the program", () => {
    const twice = refusal(
      "typescript",
      'const side = life.constant("side", 4);',
      'const side = life.constant("side", 5);',
    );
    expect(twice.reason).toBe("side is declared twice.");
    expect(twice.rule).toBe("duplicate-name");
  });
});

describe("a number written at the top of a program", () => {
  it.each([
    ["typescript", "const side = 40;", 'const side = life.constant("side", 40);'],
    ["typescript", "let side = -4;", 'const side = life.constant("side", -4);'],
    ["typescript", "const SIDE = 40;", 'const SIDE = life.constant("SIDE", 40);'],
    [
      "typescript",
      "const side = size + 2;",
      'const side = life.constant("side", () => size.value + 2);',
    ],
    ["python", "side = 40", 'side = life.constant("side", 40)'],
    ["python", "side = size", 'side = life.constant("side", size)'],
    ["python", "side = maximum(size, 3)", "lambda: maximum(size.value, 3)"],
    ["python", "side: int = 40", 'side = life.constant("side", 40)'],
    [
      "python",
      "side = size.value * (size + 2)",
      'side = life.constant("side", lambda: size.value * (size.value + 2))',
    ],
  ] as const)("in %s, %s, is offered as a constant", (language, line, instead) => {
    const { reason } = refusal(language, line);
    expect(reason).toContain(instead);
  });

  it.each(["python", "typescript"] as const)(
    "is offered in %s in words the parser then takes",
    (language) => {
      const written = language === "python" ? "side = size + 2" : "const side = size + 2;";
      const offered = /(?:const )?side = life\.constant\(.*\);?$/u.exec(
        refusal(language, written).reason,
      )?.[0];
      const { text } = (language === "python" ? printPython : printTypeScript)(valid(life()));
      const read = (language === "python" ? parsePython : parseTypeScript)(
        text.replace(SPACE[language], `${offered ?? ""}\n${SPACE[language]}`),
      );
      expect(read.ok && read.document.constants?.map(({ id }) => id)).toEqual(["side"]);
    },
  );
});

describe("the declarations a refusal lists", () => {
  it.each([
    'const other = model("other");',
    "const cells = life.patches;",
    'const words = "moore";',
    "const side = nothing + 2;",
  ])("follow anything that is no number, never an offer of a constant: %s", (line) => {
    expect(refusal("typescript", line).reason).not.toContain(".constant(");
  });

  it("give the nearest one for a misspelt name", () => {
    expect(refusal("typescript", 'const side = life.constnat("side", 4);').reason).toContain(
      "the nearest is constant",
    );
  });

  it.each(["python", "typescript"] as const)("are all of them in %s", (language) => {
    const { reason } = refusal(language, language === "python" ? "import os" : "f();;");
    for (const kind of Object.keys(DECLARATION_RECOGNISERS)) {
      expect(reason.toLowerCase()).toContain(
        kind === "agentLayer" ? "agent layer" : kind.toLowerCase(),
      );
    }
  });
});

describe("a value that is worked out", () => {
  it.each([
    ["typescript", 'const side = life.constant("side", size.value + 2);', "() => size.value + 2"],
    ["typescript", 'const side = life.constant("side", size + 2);', "() => size.value + 2"],
    ["python", 'side = life.constant("side", size.value + 2)', "lambda: size.value + 2"],
    ["python", 'side = life.constant("side", -size)', "lambda: -size.value"],
    ["python", 'side = life.constant("side", maximum(size, 3))', "lambda: maximum(size.value, 3)"],
    ["typescript", 'life.torus([size + 2, size], "moore");', "() => size.value + 2"],
    ["python", 'side = life.constant("side", size.value)', "write size"],
  ] as const)("in %s, %s, is offered as a function", (language, line, instead) => {
    const { reason } = refusal(language, line);
    expect(reason).toContain(instead);
    expect(reason).not.toContain("a declaration takes a number written out");
  });

  it("is said to be of the wrong kind when it is no number at all", () => {
    expect(refusal("python", 'side = life.constant("side", "4")').reason).toContain(
      "a constant's value is a number",
    );
  });
});

describe("a name read above its declaration", () => {
  it.each([
    [
      "typescript",
      'const side = life.constant("side", () => border.value + 2);',
      'const border = life.constant("border", 2);',
    ],
    [
      "typescript",
      'const side = life.constant("side", border);',
      'const border = life.constant("border", 2);',
    ],
    [
      "python",
      'side = life.constant("side", lambda: border.value + 2)',
      'border = life.constant("border", 2)',
    ],
  ] as const)("in %s is said to be declared below: %s", (language, above, below) => {
    const { line, reason } = refusal(language, above, below);
    expect(reason).toContain(`border is declared on line ${String(line + 1)}`);
    expect(reason).toContain("above");
    expect(reason).not.toContain("is not declared");
  });

  it("is said to be declared below in a document too, and one that is not is said to be missing", () => {
    const messages = (constants: unknown): readonly string[] => {
      const result = checkDocument(life([["constants"], constants]));

      return result.ok ? [] : result.diagnostics.map(({ message }) => message);
    };
    const side = { e: { k: "const", name: "border" }, id: "side" };
    expect(messages([side, { e: 2, id: "border" }])).toEqual([
      "The constant border is declared below side, which reads it; move it above.",
    ]);
    expect(messages([side])).toEqual(["No constant is named border."]);
  });
});
