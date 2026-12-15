import { describe, expect, it } from "vitest";
import {
  BLOCK_CATALOGUE,
  BLOCK_KINDS,
  DECLARATION_KINDS,
  DOCUMENT_VERSION,
  EXPRESSION_KINDS,
  STATEMENT_KINDS,
  VALIDATED_DECLARATION_KINDS,
  VALIDATED_EXPRESSION_KINDS,
  VALIDATED_STATEMENT_KINDS,
  canonicalJson,
  checkDocument,
  documentJsonSchema,
  documentSchema,
} from "../src/document/index.ts";
import { documentFixtures, fixture, withValue } from "./support/documents.ts";

/** A value that is not text, for a member that must be. */
const NOT_TEXT = 7;
const CURRENT = documentFixtures().filter((entry) => entry.version === DOCUMENT_VERSION);
/** The rows of the design's block table (issue 110, section A): the first and the last, and the one row that is not a kind of its own: row 18 writes to another mote, which is the `set` or `change` block of row 16 with a mote that is not the visited one (the validator's `sequential-only` rule). */
const FIRST_ROW = 1;
const LAST_ROW = 53;
const WRITE_TO_OTHER_ROW = 18;

describe("the schema round trip", () => {
  it("has the first two fixtures", () => {
    expect(CURRENT.map((entry) => entry.name)).toEqual(
      expect.arrayContaining(["forest-fire", "life"]),
    );
  });

  for (const { name, raw } of CURRENT) {
    it(`reads ${name} and writes it back unchanged`, () => {
      const parsed = documentSchema.parse(raw);
      expect(parsed).toEqual(raw);
      expect(documentSchema.parse(JSON.parse(canonicalJson(parsed)))).toEqual(parsed);
    });

    it(`accepts ${name} as a valid document`, () => {
      const result = checkDocument(raw);
      expect(result.ok ? [] : result.diagnostics).toEqual([]);
    });
  }

  it("rejects a member the schema does not define, naming where", () => {
    const result = checkDocument(withValue(fixture("life", DOCUMENT_VERSION), ["extra"], 1));
    expect(result.ok ? [] : result.diagnostics).toEqual([
      expect.objectContaining({ path: [], rule: "schema" }),
    ]);
  });

  it.each(["\n", "\r", "\u2028", "\u2029"])(
    "rejects a comment with the line break %j, which ends a JavaScript comment and would let text out of one",
    (lineBreak) => {
      const result = checkDocument(
        withValue(
          fixture("life", DOCUMENT_VERSION),
          ["params", 0, "trivia", "c"],
          [`a${lineBreak}b`],
        ),
      );
      expect(result.ok ? [] : result.diagnostics).toEqual([
        expect.objectContaining({ path: ["params", 0, "trivia", "c", 0], rule: "schema" }),
      ]);
    },
  );

  it("says which member of a node is wrong rather than that a union failed", () => {
    const result = checkDocument(
      withValue(
        fixture("life", DOCUMENT_VERSION),
        ["rules", 0, "body", 0, "value", "kind"],
        NOT_TEXT,
      ),
    );
    expect(result.ok ? [] : result.diagnostics).toEqual([
      expect.objectContaining({
        path: ["rules", 0, "body", 0, "value", "kind"],
        rule: "schema",
      }),
    ]);
  });

  it("says when a node's kind is not one of the dialect's", () => {
    const result = checkDocument(
      withValue(fixture("life", DOCUMENT_VERSION), ["rules", 0, "body", 0], { k: "while" }),
    );
    expect(result.ok ? [] : result.diagnostics).toEqual([
      expect.objectContaining({ path: ["rules", 0, "body", 0, "k"], rule: "schema" }),
    ]);
  });
});

describe("the kinds of block", () => {
  it("lists every kind once, across declarations, statements and expressions", () => {
    const kinds = BLOCK_KINDS.map((entry) => entry.kind);
    expect(new Set(kinds).size).toBe(kinds.length);
    expect(kinds.length).toBe(
      DECLARATION_KINDS.length + STATEMENT_KINDS.length + EXPRESSION_KINDS.length,
    );
  });

  it("has a catalogue entry for exactly the kinds the schema defines", () => {
    expect(Object.keys(BLOCK_CATALOGUE).toSorted()).toEqual(
      BLOCK_KINDS.map((entry) => entry.kind).toSorted(),
    );
  });

  it("covers every row of the design's block table", () => {
    const rows = new Set(Object.values(BLOCK_CATALOGUE).map((info) => info.row));
    expect([...rows].toSorted((left, right) => left - right)).toEqual(
      Array.from({ length: LAST_ROW - FIRST_ROW + 1 }, (_, index) => FIRST_ROW + index).filter(
        (row) => row !== WRITE_TO_OTHER_ROW,
      ),
    );
  });

  it("is the kinds the validator has a rule for, for declarations, statements and expressions", () => {
    expect([...VALIDATED_DECLARATION_KINDS].toSorted()).toEqual([...DECLARATION_KINDS].toSorted());
    expect([...VALIDATED_EXPRESSION_KINDS].toSorted()).toEqual([...EXPRESSION_KINDS].toSorted());
    expect([...VALIDATED_STATEMENT_KINDS].toSorted()).toEqual([...STATEMENT_KINDS].toSorted());
  });

  it("is the tags the JSON Schema accepts", () => {
    const text = JSON.stringify(documentJsonSchema());
    for (const kind of [...STATEMENT_KINDS, ...EXPRESSION_KINDS].filter(
      (entry) => entry !== "number",
    )) {
      expect(text).toContain(`"const":"${kind}"`);
    }
  });
});

describe("the JSON Schema", () => {
  it("is draft 2020-12 and the same on every derivation", () => {
    const schema = documentJsonSchema();
    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(JSON.stringify(documentJsonSchema())).toBe(JSON.stringify(schema));
  });

  it("requires the members of a document and forbids others", () => {
    const schema = documentJsonSchema();
    expect(schema.required).toEqual(expect.arrayContaining(["v", "name", "setup", "rules"]));
    expect(schema.additionalProperties).toBe(false);
  });
});

describe("the names of parameters and metrics", () => {
  const named = (parameter: string, metric: string): unknown =>
    withValue(
      withValue(fixture("life", DOCUMENT_VERSION), ["params", 1, "id"], parameter),
      ["metrics", 0, "id"],
      metric,
    );

  it("allows camel case, as the model API does", () => {
    expect(documentSchema.safeParse(named("crowdDensity", "aliveCount")).success).toBe(true);
  });

  it.each(["alive-count", "Alive", "1alive", "alive count", ""])(
    "refuses %j, which the model API refuses",
    (id) => {
      expect(documentSchema.safeParse(named("crowdDensity", id)).success).toBe(false);
      expect(documentSchema.safeParse(named(id, "aliveCount")).success).toBe(false);
    },
  );
});

describe("the period of a rule", () => {
  const SLOW = 16;
  const FRACTION = 1.5;
  const every = (value: unknown): unknown =>
    withValue(fixture("life", DOCUMENT_VERSION), ["rules", 0, "every"], value);

  it.each([1, 2, SLOW])("allows %j ticks", (ticks) => {
    expect(documentSchema.safeParse(every(ticks)).success).toBe(true);
  });

  it.each([0, -1, FRACTION, "2"])(
    "refuses %j, which is not a whole number of ticks of at least 1",
    (ticks) => {
      const result = checkDocument(every(ticks));
      expect(result.ok ? [] : result.diagnostics).toEqual([
        expect.objectContaining({ path: ["rules", 0, "every"], rule: "schema" }),
      ]);
    },
  );
});
