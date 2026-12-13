# The motes document

> `@mearman/motes/document` holds the format a block model is saved and shared in: one versioned JSON document, the schema that defines it, the validator that checks it and the canonical form that hashes it. This page is for contributors who build on the format and for anyone who wants to read or write a document by hand.

A block model is a document, and nothing else is stored. The block editor and the TypeScript and Python views are all projections of it, so everything that decides whether a model is well formed lives here once. The design is in [issue 110](https://github.com/Mearman/motes/issues/110), sections A and B.

```ts
import { checkDocument, documentHash } from "@mearman/motes/document";

const result = checkDocument(JSON.parse(text));
if (result.ok) {
  console.log(documentHash(result.document));
} else {
  for (const finding of result.diagnostics) {
    console.log(finding.path.join("."), finding.rule, finding.message);
  }
}
```

## What a document holds

A name the user writes is lower case words joined by underscores (`IDENTIFIER_PATTERN`), except a parameter's and a metric's, which may be camel case (`NAME_PATTERN`), as the model API allows. A document is a JSON object with a version `v` and these members: the model's `name` and optional `title`, its `params` (the sliders), the `space`, the `kinds` with their fields, the `setup` block, the `rules`, the `metrics`, the patch `layers` and the `agentLayers`. An optional `ui` object holds where each hat block sits on the workspace.

A statement or an expression is an object tagged by `k`. A number is its own expression. Every statement and declaration may carry `trivia`: the comment lines above it (`c`), the count of blank lines before it (`b`) and a comment after it on the same line (`t`). That is what lets a comment survive every direction between blocks, TypeScript and Python.

The two fixtures under `test/fixtures/document/v1` are the Game of Life and the forest fire, written out in full.

Nodes are objects tagged by `k` rather than tuples, because `discriminatedUnion` takes objects only, and that is what lets a finding name the one member of one node that is wrong. `MotesDocument`, the validator and the JSON Schema come from the one schema. The recursive types of statements and expressions are written out beside it, because a schema that refers to itself cannot be printed into a declaration file, and the build fails when a node's schema and its written type differ in either direction. Objects cost size in a link: the Game of Life is 727 characters as a payload.

## The kinds of block

The kinds are read from the schema, in one place, as `BLOCK_KINDS`, each with its form (declaration, statement or expression). `BLOCK_CATALOGUE` gives each kind its toolbox category and its row in the block table of the design, and it is typed over the schema's kinds, so a kind without an entry does not compile. Tests that need one case per kind iterate `BLOCK_KINDS`.

| Category           | Kinds                                                                                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------- |
| Model              | `model`, `parameter`, `space`, `kind`, `field`, `setup`, `rule`                                           |
| Metrics            | `metric`, `layer`, `agentLayer`, `tick`, `count`, `total`                                                 |
| Control            | `if`, `repeat`, `each`, `let`, `assign`, `bump`, `comment`                                                |
| Agents and patches | `set`, `change`, `me`, `of`, `die`, `spawn`, `move`, `cell`, `at`, `pos`, `transfer`                      |
| Neighbours         | `neighbours`, `sum`, `countWhere`, `occupants`, `occupantCount`, `firstOccupant`, `within`, `all`, `best` |
| Random             | `random`, `chance`, `below`, `pick`                                                                       |
| Operators          | `arith`, `rem`, `cmp`, `and`, `or`, `not`, `cond`, `math`, `number`, `true`, `false`, `param`, `local`    |

Writing to another mote is the `set` or `change` block with a mote that is not the visited one, so the design's row for it has no kind of its own.

## What the validator checks

The schema checks shape: the members, their types and the tag of every node. `checkDocument` runs the schema and then the validator, which checks what needs the document's own names and types. Every finding has a `path` into the document, the `rule` it breaks and a `message` that names the values involved. `VALIDATION_RULES` gives each rule's statement, and every rule has a rejection test.

| Rule                  | What it demands                                                                                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `version`             | The version is one the library reads (older ones migrate, newer ones are refused).                                                                                       |
| `schema`              | The document has the shape its version defines.                                                                                                                          |
| `reserved-identifier` | A name is not a keyword or API name in either language.                                                                                                                  |
| `duplicate-name`      | A name is declared once in its namespace.                                                                                                                                |
| `parameter-range`     | A default lies within the range or the choices.                                                                                                                          |
| `space-neighbourhood` | A neighbourhood given by a parameter names a choice of moore or von-neumann only.                                                                                        |
| `space-size`          | A size given by a parameter names an integer parameter that is at least 1.                                                                                               |
| `field-init`          | An initial value fits its field type.                                                                                                                                    |
| `patch-kind-count`    | At most one kind has patches.                                                                                                                                            |
| `unknown-kind`        | A kind named is declared.                                                                                                                                                |
| `unknown-field`       | A field named is declared on the kind.                                                                                                                                   |
| `unknown-parameter`   | A parameter named is declared.                                                                                                                                           |
| `unknown-local`       | A local is declared in the same or an enclosing block, never used outside its block.                                                                                     |
| `redeclared-local`    | A local is declared once, and never under the name of a parameter or kind.                                                                                               |
| `immutable-local`     | A loop variable is never assigned.                                                                                                                                       |
| `type-mismatch`       | Every input has the type its block takes.                                                                                                                                |
| `kind-mismatch`       | A list or mote has the kind the block names.                                                                                                                             |
| `wrong-kind-class`    | A block that needs patches or agents gets the one it needs.                                                                                                              |
| `no-patches`          | A block that needs the patches is used only when a patches kind is declared.                                                                                             |
| `no-visited-mote`     | The visited mote exists only inside a rule.                                                                                                                              |
| `sequential-only`     | A rule that runs all motes at once writes and removes only the visited mote.                                                                                             |
| `change-form`         | A write of a field to the same field of the same mote plus an amount is a change block, never a set block, since both print as the same text.                            |
| `comment-form`        | A comment block carries only blank lines before it and is not directly followed by a block that is not a comment, since it would read back as that block's comment line. |
| `conserved-write`     | A conserved field changes only through a transfer.                                                                                                                       |
| `transfer-field`      | A transfer moves a conserved field.                                                                                                                                      |
| `metric-reporter`     | A metric reads only constants, parameters, the tick, counts, totals and arithmetic.                                                                                      |
| `math-arity`          | A maths function gets the arguments it takes.                                                                                                                            |
| `position-arity`      | A position and a heading have one component per axis.                                                                                                                    |
| `repeat-count`        | A constant repeat count is a non-negative integer.                                                                                                                       |
| `layer-range`         | A fixed range has its low end below its high end.                                                                                                                        |
| `colour-class`        | A colour class is one of the categorical palette's.                                                                                                                      |

Booleans are never stored, which `type-mismatch` enforces: a condition is the type of a comparison, `and`, `or`, `not`, `chance`, `true` and `false`, and no local, field or parameter holds one. A field is set from a `cond` with a number on each side.

## Equality and the hash

`canonicalJson` writes a document with its members sorted by key (UTF-16 code unit order), no whitespace, and numbers and strings as ECMAScript prints them, so two documents with the same content give the same text in every engine. `-0` prints as `0`.

`identityJson` is the canonical text without `ui`, and `documentHash` is the FNV-1a 64-bit hash of its UTF-8 bytes as 16 hex digits. Moving a block never changes the hash, and a comment or a blank line does, because every printer prints them. The code views compare by it to decide whether their text is still current.

## In a link

`encodeDocumentPayload` writes the canonical JSON deflated and as base64url, the segment of a link that carries a document. `decodeDocumentPayload` reads it back through `checkDocument`. A link carries data, never code: the reader validates the document and prints the code itself.

The payload is bounded. `MAX_LINK_PAYLOAD_CHARACTERS` is 8000, the length RFC 9110 section 4.1 recommends every sender and recipient support for a URI, and encoding refuses a document that needs more. Decoding refuses a longer payload before reading it, and that cap on the compressed bytes also bounds what inflates, since deflate cannot expand a byte past 1032 bytes. `payloadCharactersBound` gives, for a canonical size, the most characters any document of that size can take, from zlib's own `deflateBound`.

## Versions and migrations

`v` is the format version, `DOCUMENT_VERSION` the one the library writes. Every change to the schema raises it, adds a step to `MIGRATIONS` and adds a fixture of the old version under `test/fixtures/document`, so any older document still opens. `migrateDocument` applies the steps in order, and a document from a newer library is refused with `DocumentVersionError`.

## The JSON Schema

`documentJsonSchema()` derives the JSON Schema (draft 2020-12) from the same definition. The package build writes it to `dist/document/document.schema.json`, which the `@mearman/motes/document/schema.json` export serves. It is a build output and is never committed.

## The printers

`printTypeScript` and `printPython` print a document as a program that calls the model API (`@mearman/motes-wasm/model` and `motes.model`, see [declaring models](model-api.md)): the same code path as a model written by hand. Both give `{ text, spans }`, and the same document gives the same bytes: the output depends on the document and on the `moduleSpecifier` option (where the API is imported from), on nothing else, and not on the order of the document's keys. The input must have passed `checkDocument`; the printers assume its names, types and modes are valid.

The program has a fixed shape: the import of the API names it uses, then the title as a comment, the model, the parameters, the space, the kinds, the setup, the rules, the metrics, the layers, the agent layers, and a last line that exports `build`. Comments and blank lines are the document's trivia, printed in each language's comment syntax: comment lines above, the count of blank lines before, a comment after the statement on its first line.

A document is printed from tables, one entry per kind of block in each language, so a new kind is one entry in each language's table and its tests. `PRECEDENCE` is the one table of how tightly each form binds, which decides every parenthesis in both languages: an operand is parenthesised when it binds looser than its slot, a right operand of a left associative operator when it binds as loosely, and `and` beside `or` always.

Operands print in the document's order, so a draw in a condition keeps the engine's draw order and a short circuit skips the right draw in both languages. A `change` of a mote that draws first holds the mote in a local, so the draw happens once.

`API_SPELLINGS` is the one rename table for API members: the names that would shadow a Python builtin and snake case for camel case (`abs` is `absolute`, `moveTo` is `move_to`), which the model API's own member table must list. `renameIdentifier` renames a user's identifier that is, or is the name of, an API member or a reserved word in either language, by one trailing underscore, one to one, so a parser can undo it.

Python is held to the engine's arithmetic, never to its builtins. Every number is a float, so a whole number prints as `2.0` and no arithmetic is integer arithmetic. Division calls `divide` (a zero divisor gives an infinity or NaN as in TypeScript, where it is the operator `/`), and remainder calls `fmod` (the operator `%` in TypeScript), `abs`, `min`, `max`, `sqrt`, `floor` and `ceil` are the API's functions, and the sign of a zero is kept. The tests run these cases through both languages on the engine.

`spans` holds one range of the text for each declaration, statement, expression and comment, as UTF-16 offsets, each with the path of its node in the document; the imports and the last line have the empty path. Ranges nest and never partly overlap, every character that is not white space is in one, and every node a program prints a form of has one. `pathAt` gives the innermost node at an offset and `spansOf` the ranges of a node.

The corpus checks that a printed program means what its document means. `test/fixtures/document/corpus.json` lists the programs, and both language runs read it: vitest prints each as TypeScript and runs it on the WebAssembly engine, and `scripts/emit-corpus.ts` prints each as Python into a directory beside the TypeScript run's metrics and snapshot digest, which `crates/motes-py/tests` run on the wheel and compare. Nothing printed is committed. Life and forest fire also reproduce the registered models' snapshot digest and every metric they declare. Forest fire's document lacks two of the registered metrics and Life's one, because a count over every cell is not yet a metric reporter, and the test names the gap so an extension that closes it must remove the entry.

## What the package exports

- Reading and checking: `checkDocument` and `CheckResult`, `validateDocument`, `Diagnostic`, `DocumentPath`, `RuleId` and `VALIDATION_RULES`.
- The schema: `documentSchema`, `declarationSchemas`, `triviaSchema`, `documentJsonSchema`, `DOCUMENT_VERSION`, `MAX_SALT`, `PALETTES`, `MATH_FUNCTIONS`, `BINARY_MATH` and the types `MotesDocument`, `Expression`, `Statement`, `Parameter`, `Space`, `Kind`, `Field`, `Setup`, `Rule`, `Metric`, `Layer`, `AgentLayer` and `Trivia`.
- The kinds: `BLOCK_KINDS`, `BLOCK_CATALOGUE`, `DECLARATION_KINDS`, `STATEMENT_KINDS`, `EXPRESSION_KINDS`, `VALIDATED_DECLARATION_KINDS`, `VALIDATED_STATEMENT_KINDS` and `VALIDATED_EXPRESSION_KINDS`, with their types.
- Equality: `canonicalJson`, `identityJson` and `documentHash`.
- Links: `encodeDocumentPayload`, `decodeDocumentPayload`, `LinkPayloadError`, `MAX_LINK_PAYLOAD_CHARACTERS`, `MAX_COMPRESSED_BYTES`, `deflateBound` and `payloadCharactersBound`.
- Versions: `MIGRATIONS`, `migrateDocument` and `DocumentVersionError`.
- Printing: `printTypeScript`, `printPython`, `PrintedProgram`, `PrintOptions`, `Span`, `pathAt`, `spansOf`, `PRECEDENCE`, `API_SPELLINGS` and `renameIdentifier`.
- Names: `IDENTIFIER_PATTERN`, `NAME_PATTERN`, `SLUG_PATTERN`, `SINGLE_LINE_PATTERN`, `RESERVED_IDENTIFIERS` and `RESERVED_FIELD_NAMES`.
