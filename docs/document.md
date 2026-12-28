# The motes document

> `@mearman/motes/document` holds the format a block model is saved and shared in: one versioned JSON document, the schema that defines it, the validator that checks it and the canonical form that hashes it. This page is for contributors who build on the format and for anyone who wants to read or write a document by hand.

A block model is a document, and nothing else is stored. The block editor and the TypeScript and Python views are all projections of it, so everything that decides whether a model is well formed lives here once. The design is in [issue 110](https://github.com/Mearman/motes/issues/110), sections A and B.

This checks a document and prints its hash, or what is wrong with it. In a folder where `@mearman/motes` is installed, save this as `check.ts` beside a document such as [`life.json`](../src/models/documents/life.json), which is a file of this repository to download, not part of the package, and run `node check.ts life.json`:

```ts
import { readFileSync } from "node:fs";
import { checkDocument, documentHash } from "@mearman/motes/document";

const text = readFileSync(process.argv[2], "utf8");
const result = checkDocument(JSON.parse(text));
if (result.ok) {
  console.log(documentHash(result.document));
} else {
  for (const finding of result.diagnostics) {
    console.log(finding.path.join("."), finding.rule, finding.message);
  }
}
```

It prints:

```text
760c14f9bc6abf31
```

## What a document holds

A name the user writes is lower case words joined by underscores (`IDENTIFIER_PATTERN`), except a parameter's and a metric's, which may be camel case (`NAME_PATTERN`), and a constant's, which may also be in capitals (`CONSTANT_NAME_PATTERN`: `SIDE`, `sideLength`), as the model API allows. A document is a JSON object with a version `v` and these members: the model's `name` and optional `title`, its `params` (the sliders), the `constants` when it has any, the `space`, the `kinds` with their fields, the `routines` (reporters and procedures), the `setup` block, the `rules`, the `metrics`, the patch `layers` and the `agentLayers`. An optional `ui` object holds where each hat block sits on the workspace. A document of tiers also has the first tier's name (`tier`), the tiers after it (`tiers`), the `couplings` between them and optionally how its ring is drawn (`projection`; see [Tiers of one atlas](#tiers-of-one-atlas)).

A statement or an expression is an object tagged by `k`. A number is its own expression. Every statement and declaration may carry `trivia`: the comment lines above it (`c`), the count of blank lines before it (`b`) and a comment after it on the same line (`t`). That is what lets a comment survive every direction between blocks, TypeScript and Python.

The template documents are written out in full under `src/models/documents`, one per registered model (see [The template documents](#the-template-documents)). `test/fixtures/document/v1` holds the Game of Life and the forest fire as the first version wrote them, which the migration opens.

Nodes are objects tagged by `k` rather than tuples, because `discriminatedUnion` takes objects only, and that is what lets a finding name the one member of one node that is wrong. `MotesDocument`, the validator and the JSON Schema come from the one schema. The recursive types of statements and expressions are written out beside it, because a schema that refers to itself cannot be printed into a declaration file, and the build fails when a node's schema and its written type differ in either direction. Objects cost size in a link: the Game of Life is 727 characters as a payload.

## The kinds of block

The kinds are read from the schema, in one place, as `BLOCK_KINDS`, each with its form (declaration, statement or expression). `BLOCK_CATALOGUE` gives each kind its toolbox category and its row in the block table of the design, and it is typed over the schema's kinds, so a kind without an entry does not compile. Tests that need one case per kind iterate `BLOCK_KINDS`.

| Category           | Kinds                                                                                                                                                                                                                                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Model              | `model`, `parameter`, `constant`, `space`, `kind`, `field`, `setup`, `rule`, `routine`, `tier`, `coupling`, `watermark`, `focus`                                                                                                                                                                              |
| Metrics            | `metric`, `layer`, `agentLayer`, `projection`, `tick`, `count`, `total`, `woken`                                                                                                                                                                                                                              |
| Control            | `if`, `repeat`, `repeatUntil`, `each`, `stop`, `break`, `continue`, `let`, `assign`, `bump`, `comment`                                                                                                                                                                                                        |
| Agents and patches | `set`, `change`, `me`, `of`, `die`, `spawn`, `move`, `cell`, `at`, `pos`, `transfer`, `moteAt`, `slot`, `penDown`, `penUp`, `penColour`, `penWidth`, `clearDrawing`                                                                                                                                           |
| Neighbours         | `neighbours`, `sum`, `countWhere`, `occupants`, `occupantCount`, `firstOccupant`, `within`, `all`, `byCell`, `best`, `cellOf`, `centreOf`, `neighboursOf`, `cellsWithin`, `occupantsAt`, `meanNearestNeighbour`, `groupSizes`, `emit`, `received`, `linkTargets`, `linkDelays`, `lightDelay`, `orbitPosition` |
| Lists              | `numbers`, `motes`, `length`, `item`, `ascending`, `take`, `minus`, `contains`, `append`, `setItem`                                                                                                                                                                                                           |
| Routines           | `call`, `invoke`                                                                                                                                                                                                                                                                                              |
| Random             | `random`, `chance`, `below`, `pick`                                                                                                                                                                                                                                                                           |
| Operators          | `arith`, `rem`, `cmp`, `choice`, `and`, `or`, `not`, `cond`, `math`, `number`, `true`, `false`, `param`, `const`, `local`                                                                                                                                                                                     |

Writing to another mote is the `set` or `change` block with a mote that is not the visited one, so the design's row for it has no kind of its own. Rows 48 to 53 are the blocks of tiers and signals, which this guide adds to the design's table: the tier, the coupling and its watermark, the focus region and the woken cells, a signal emitted and received, a channel's links, and the light delay and orbit position of a topopolis or a star system. Row 54 is the blocks of a mote's pen, which this guide adds too: lowering and lifting it, its colour and width, and clearing what the mote has drawn. Row 55 is the projection, how a topopolis ring and the star system around it are drawn. Row 56 is a named constant and the value of one.

## The block editor

The app draws a document as Scratch-style blocks on Blockly (`app/src/blocks`), and reads the workspace back into a document after every edit; the workspace is never saved. One table, `BLOCK_SPECS`, gives every kind its block: the block's text with a placeholder for each member of the node, what each member is (a socket, a list of sockets, a slot of steps, a typed word or number, a dropdown), and how the block connects. It is typed over the schema's kinds, and its tests check that every block shows exactly the members its node's schema has, so a kind or a member added to the schema without a block fails. A kind with several forms (a parameter that is a whole number, a number or a choice; a plain, conserved or generated field; a grid or a network; a reporter or a procedure) has a block per form.

Every socket holds a shadow block of what it takes (zero for a number, `false` for a condition, `me` for a mote, an empty list for a list), so no socket is ever empty and a block dropped in replaces the shadow, which comes back when the block is taken out. A number is the shadow's own value. A socket for a condition is drawn as a hexagon, but takes any expression, so a document the validator refuses still draws and reads back exactly; the validator's findings are marked on the blocks they fall in.

The workspace has a hat for the model (its name, title, parameters, constants, space and kinds), one for each routine, one for the setup, one for each rule, one for the outputs (metrics, patch layers and agent layers), and one for the projection of a document that has one. The order of the routines and the rules is the document's, not the hats' places. A block keeps beside it what its fields cannot show, so a document reads back exactly: its node's trivia (the comment lines show as the block's comment), which optional members were present, and how many items each list has.

`ui` holds the position of a hat that has been moved, keyed `model`, `setup`, `outputs`, `projection`, `rule:<name>` or `routine:<id>`. A hat with no entry is laid out by the editor, and a document read back from a workspace gains an entry only for a hat the user moved, so drawing a document and reading it back never changes it.

## What the validator checks

The schema checks shape: the members, their types and the tag of every node. `checkDocument` runs the schema and then the validator, which checks what needs the document's own names and types. Every finding has a `path` into the document, the `rule` it breaks and a `message` that names the values involved. `VALIDATION_RULES` gives each rule's statement, and every rule has a rejection test.

| Rule                  | What it demands                                                                                                                                                                                                                                                       |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`             | The version is one the library reads (older ones migrate, newer ones are refused).                                                                                                                                                                                    |
| `schema`              | The document has the shape its version defines.                                                                                                                                                                                                                       |
| `reserved-identifier` | A name is not a keyword or API name in either language, except a parameter's, which the printers rename.                                                                                                                                                              |
| `duplicate-name`      | A name is declared once in its namespace.                                                                                                                                                                                                                             |
| `parameter-range`     | A default lies within the range or the choices.                                                                                                                                                                                                                       |
| `loop-control`        | A break or a continue is inside a loop of the same rule, setup, procedure or metric.                                                                                                                                                                                  |
| `stop-position`       | A stop ends a rule, the setup or a procedure, never a metric or a reporter.                                                                                                                                                                                           |
| `choice-literal`      | A test of a choice parameter names a parameter with text choices and one of its choices.                                                                                                                                                                              |
| `space-neighbourhood` | A neighbourhood given by a parameter names a choice of moore or von-neumann only.                                                                                                                                                                                     |
| `space-size`          | A size is a whole number of at least 1, an integer parameter that is at least 1, a constant, or arithmetic and maths over numbers and parameters; a length is finite and positive; a topopolis can have at least 3 segments, and 1 cell around it or a multiple of 4. |
| `field-init`          | An initial value fits its field type.                                                                                                                                                                                                                                 |
| `patch-kind-count`    | At most one kind has patches.                                                                                                                                                                                                                                         |
| `unknown-kind`        | A kind named is declared.                                                                                                                                                                                                                                             |
| `constant-value`      | A constant is worked out from numbers, numeric parameters, the constants before it, arithmetic and maths only.                                                                                                                                                        |
| `unknown-constant`    | A constant named is declared, before the constant that reads it.                                                                                                                                                                                                      |
| `unknown-field`       | A field named is declared on the kind.                                                                                                                                                                                                                                |
| `unknown-parameter`   | A parameter named is declared.                                                                                                                                                                                                                                        |
| `unknown-local`       | A local is declared in the same or an enclosing block, never used outside its block.                                                                                                                                                                                  |
| `redeclared-local`    | A local is declared once, and never under the name of a parameter, constant or kind.                                                                                                                                                                                  |
| `immutable-local`     | A loop variable is never assigned.                                                                                                                                                                                                                                    |
| `type-mismatch`       | Every input has the type its block takes.                                                                                                                                                                                                                             |
| `kind-mismatch`       | A list or mote has the kind the block names.                                                                                                                                                                                                                          |
| `wrong-kind-class`    | A block that needs patches or agents gets the one it needs.                                                                                                                                                                                                           |
| `no-patches`          | A block that needs the patches is used only when a patches kind is declared.                                                                                                                                                                                          |
| `no-visited-mote`     | The visited mote exists only inside a rule.                                                                                                                                                                                                                           |
| `pen-mote`            | A rule changes the pen of the mote it visits only, itself or by a call; the setup changes any mote's, and a metric or reporter none.                                                                                                                                  |
| `read-place`          | A rule never counts a kind, totals a field over one or lists all its agents, and a coupling reads fields and totals only, whether by a block or by a call.                                                                                                            |
| `effect-place`        | An agent is removed and a conserved field transferred only in a rule, by a block or by a call, and the field is of the kind the rule visits.                                                                                                                          |
| `sequential-only`     | A rule that runs all motes at once writes and removes only the visited mote, itself or by a call.                                                                                                                                                                     |
| `change-form`         | A write of a field to the same field of the same mote plus an amount is a change block, never a set block, since both print as the same text.                                                                                                                         |
| `comment-form`        | A comment block carries only blank lines before it and is not directly followed by a block that is not a comment, since it would read back as that block's comment line.                                                                                              |
| `conserved-write`     | A rule changes a conserved field only through a transfer; only the setup writes one, which fixes the total the rules conserve.                                                                                                                                        |
| `transfer-field`      | A transfer moves a conserved field.                                                                                                                                                                                                                                   |
| `metric-reporter`     | A metric reads the world and computes: it never writes and never draws.                                                                                                                                                                                               |
| `reporter-effect`     | A reporter never writes.                                                                                                                                                                                                                                              |
| `routine-recursion`   | A routine never calls itself, directly or through others.                                                                                                                                                                                                             |
| `unknown-routine`     | A reporter or procedure called is declared.                                                                                                                                                                                                                           |
| `call-arity`          | A call gives a routine the arguments it takes, each of its parameter's type.                                                                                                                                                                                          |
| `math-arity`          | A maths function gets the arguments it takes.                                                                                                                                                                                                                         |
| `position-arity`      | A position and a heading have one component per axis, a number a continuous space's dimensions can be when a parameter chooses them.                                                                                                                                  |
| `projection-window`   | A projection's ring and window are topopolis tiers; a window comes with its segments' reporter, and a whole-number focus and what is elsewhere only with a window.                                                                                                    |
| `projection-field`    | A projection's readings are fields of a patch of the star system around its ring, and what is elsewhere fields of a patch of its window, each once.                                                                                                                   |
| `projection-reporter` | A projection names reporters of numbers that never draw or write: of a segment, or of a segment and a cell's three places in it.                                                                                                                                      |
| `repeat-count`        | A constant repeat count is a whole number from 0 to `MAX_LOOP_COUNT`.                                                                                                                                                                                                 |
| `loop-nesting`        | Loops nest at most `MAX_LOOP_DEPTH` deep in one body, and the constant counts and guards of nested loops multiply to at most `MAX_LOOP_PRODUCT`.                                                                                                                      |
| `layer-range`         | A fixed range has its low end below its high end; an end that is not a number reads numbers, numeric parameters, constants, arithmetic and maths only.                                                                                                                |
| `colour-class`        | A colour class is one of the categorical palette's.                                                                                                                                                                                                                   |
| `axis-range`          | A constant axis of a coordinate is a whole number from 0 below the space's axes.                                                                                                                                                                                      |
| `noise-octaves`       | A constant number of octaves of fractal noise is a whole number of at least 1.                                                                                                                                                                                        |
| `generated-field`     | A generated field belongs to a patches kind.                                                                                                                                                                                                                          |
| `generator-purity`    | A generated field is computed from its cell's position, the parameters and the seed alone.                                                                                                                                                                            |

## Pens

`penDown`, `penUp`, `penColour`, `penWidth` and `clearDrawing` change a mote's pen and print as the model API's `penDown()`, `penUp()`, `setPenColour(colour)`, `setPenWidth(width)` and `clearDrawing()` on the mote (`pen_down()` and the rest in Python). Any mote holds a pen, a patch as well as an agent, but only a free mote that moves draws. A rule changes the pen of the mote it visits only, the setup any mote's (`pen-mote`), and a metric or a reporter none, since they are writes. The colour is a class of the renderer's palette counted from 0 and the width is in the units of the space; the engine refuses a colour that is not a whole number below 2^32 and a width that is not finite and positive when the rule runs. See [declaring models](model-api.md) for how a pen draws.

## Metric bodies, lists and routines

These came with version 2 of the format. They let a model written in blocks report what a registered model reports.

A metric is a body and a reporter. The `body` is steps (`let`, `each`, `repeat`, `if`, `bump`, `assign`, `append` and `setItem`), and `e` is the number the metric gives, read after them in the same scope. A metric with no body prints as a single expression, as it always did.

A metric reads the world and never changes it. A write, a spawn, a removal or a transfer is refused, and so is anything that draws from the random stream, since a metric that drew would move the stream the world is stepped from (`metric-reporter`). A metric may loop over `all` of a kind, over `byCell` and over the `neighbours` of a patch, and it may call a reporter that neither writes nor draws.

A fold adds in the order of the list it loops over, left to right, as IEEE doubles, with no pairwise or compensated summing in either language. `all` lists a kind in slot order, which is the order `total` adds in. `byCell` lists the living motes of a free kind by the cell they stand in and then by slot, which is the order a registered model adds in when it visits cell by cell.

A fold starts from a literal `0`, which is positive zero, so a fold over nothing gives `+0`. It never starts from `-0`, because the canonical form writes `-0` as `0` and a sign carried in a literal would not survive a hash or a link. The registered models' own loops start from `+0` too. A registered model that sums an empty list with `Iterator::sum` gives `-0` instead, and its template guards the empty case.

A number list is a local made with `numbers` (its elements, none for an empty list). It is changed by `append` and `setItem` and read by `length`, `item`, `ascending`, `take`, `minus` and `contains`. `each` loops over a list of numbers as it does over motes, and `pick` chooses an element with one draw as it does a mote.

A local that starts as an empty list is annotated with its element type in the printed program, `let seen: number[] = [];` in TypeScript and `seen: list[float] = []` in Python, because neither language can read the type of an element from no elements and TypeScript marks the local as an implicit `any[]`. The parser reads that annotation back and refuses one on any other local, since the type of every other local is its value's. A list of motes starts as `emptyMotes(kind)`, which has its kind in its type.

A list of motes is built the same way. `motes` is an empty list of the motes of a kind, and `append` adds a mote of that kind to a local that holds it, so a rule or the setup can scan cells into a vacancy list and `pick` from it. `setItem` replaces one of its motes with another of the kind. `length`, `item`, `take`, `minus`, `contains` and `pick` take a list of motes as they take a list of numbers, and give a mote or a list of motes where they give a number or a list of numbers. `contains` finds a mote and `minus` leaves out the motes of the second list by identity, the same kind and slot, keeping the first list's order.

A local may hold a list of motes, a mote chosen from it and a list made from it. The printers write them with the same model API functions, which take both kinds of list, and the list is the engine's own list type, so `sum`, `countWhere` and `best` read it as they read a list the engine gave.

`pick` is one draw of `below(length)`, even for a list of one, so a list of one still moves the stream. A pick from an empty list is a runtime error in both languages and takes no draw, since the engine refuses a bound of zero. A model that must draw for an empty list, as the termites do, writes `below(max(length, 1))` and checks the length before it takes the item.

An index is a whole number from 0 below the length, and a negative index never counts from the end. `ascending` returns a copy in the total order that puts `-0` before `+0` and NaN last, with equal numbers in their original order. On numbers `minus` and `contains` compare by IEEE equality, so NaN is never found and `-0` equals `+0`. A list is a value: `append` and `setItem` give the local a new list, and a routine that is passed a list never changes the caller's.

The printers call the model API's functions for lists (`lengthOf`, `itemAt`, `withAppended`, `withItemAt`, `ascending`, `takeFirst`, `without` and `includesValue`) and never a builtin, so the two languages agree where their own would not.

A routine is a reporter or a procedure with typed parameters: a number, a list of numbers, a mote of a kind or a list of the motes of a kind. A reporter has a `body` and an `e` result, and an expression uses it with `call`. Its `gives` says what the result is: `"number"`, `"condition"`, `"numbers"` for a list of numbers, or an object with a `kind` and `t` of `mote` or `motes` for a mote of that kind or a list of them. A call is typed by it, so a field is read from a mote a reporter gives and a loop runs over a list it gives as over any other. A procedure has only a `body`, and a statement runs it with `invoke`.

A routine sees the world of whoever calls it, so there is no `me` in one: a mote the routine needs is a parameter. A routine writes when its body does or a routine it calls does, however deep, and draws likewise. A call graph with a cycle is refused (`routine-recursion`), so every program terminates.

Where a routine may be called follows from that. A reporter never writes (`reporter-effect`). A metric calls only routines that neither write nor draw (`metric-reporter`). A rule that runs all motes at once calls a procedure that writes or removes a mote only for the visited one (`sequential-only`): the mote is a parameter the procedure never assigns, and the call gives it `me`, directly or through the parameter of a procedure between them. A mote the procedure finds itself is another mote, so a sequential rule or the setup calls that one. A call may do no more than the place it is made in: a rule calls no routine that counts, totals or lists a whole kind (`read-place`), nor one that changes the pen of a mote other than the one it visits (`pen-mote`), the setup none that removes an agent or transfers (`effect-place`), and a coupling none that looks for agents, draws, spawns, removes, transfers or changes a pen (`read-place`, `coupling-effect`). `all` of a patches kind and `byCell` of either are lists a rule may loop over, since they come from the cells of the space. A routine that reads a light delay, an orbit or the agents near a mote is called only in a tier with the space it reads (`space-block`).

TypeScript prints a routine as a function and Python as a `def`. Both annotate a routine's parameters and its result, which is how a parser reads their types back: `number`, `number[]`, `ReturnType<typeof kind.at>` for a mote and `ReturnType<typeof kind.all>` for a list of motes in TypeScript, and `float`, `list[float]`, the kind's variable and `list[kind]` in Python. A mote is annotated with its kind because the kind is a value and not a type. A reporter and the same expression written out give the same digest, which the corpus checks.

A loop with no guard on its iterations is not offered, since a world that never finished a tick could not be told from a slow one: `repeatUntil` has its `limit`.

Booleans are never stored, which `type-mismatch` enforces: a condition is the type of a comparison, `and`, `or`, `not`, `chance`, `true` and `false`, and no local, field or parameter holds one. A field is set from a `cond` with a number on each side.

## Stopping and leaving a loop

`stop` ends the rule, the setup or the procedure that holds it, so no later step runs, and prints as `return` in both languages. `break` leaves the nearest loop (`each` or `repeat`) and `continue` goes on to its next pass; both print as the language's own word. A routine is a separate body, so a `break` or a `continue` in a procedure that a loop calls is refused, since the loop it would leave is not in the procedure (`loop-control`). A metric and a reporter give a value, so a `stop` in them ends nothing and is refused (`stop-position`), while a `break` and a `continue` in a metric's loops are allowed.

The draws a rule takes depend on where it stops: a registered model that stops at the first neighbour that ignites takes fewer draws than one that tests them all, and the blocks keep that count because `stop`, `break` and `continue` skip the later steps exactly as the engine's `break` and `return` do.

## Repeating until a condition holds

`repeatUntil` runs its body until a condition holds, which is tested before each pass, as the engine's `while` tests its own. A draw in the condition happens once per test, so the draws match a registered model that rejection-samples. Its `limit` is mandatory, a whole number from 1 to `MAX_LOOP_COUNT` that the schema enforces, and it is the most passes: a condition still false after `limit` passes is an error in both languages, never a silent exit. The loop variable counts the passes from 0 and is never assigned.

It prints as the language's own `for` over the model API's `attempts(limit, condition)`, with the condition as an arrow function or a lambda, so `break`, `continue` and `stop` in the body are the language's own and keep their meaning. A body that runs `limit` times and then finds the condition true is not an error.

## The work budget of a tick

The bounds above limit what a document may ask of one loop. The runtime limits what a tick may do in all, because a loop whose count depends on the world (the cells of a kind, the length of a list) or a rule that runs many times is bounded by no constant. A tick has a budget of `TICK_WORK_BUDGET` steps, which equals `MAX_LOOP_PRODUCT`: 256 passes for each cell of the largest registered world, so a tick may do as much as one loop nest the validator accepts. The model API in TypeScript and Python counts a step for each pass of `attempts`, each integer `range` and `upto` make, each element a list helper scans (`ascending`, `includesValue`, `without`), each call of a helper that copies a list with one change (`withAppended`, `withItemAt`, `takeFirst`: a copy is native work that one step stands for, so a model that builds a long queue by appending, as the percolation model does, stays within the budget) and each mote a list of motes holds when `all`, `byCell`, `occupantsAt`, `neighbours`, `within` or `occupants` make it. The engine counts each mote a rule visits. Past the budget the tick fails with `a tick ran past its work budget of 16777216 steps`, a `RangeError` in TypeScript and a `ValueError` in Python, so the same document fails the same way in both. The setup, each tick and each reading of the metrics have a budget of their own.

The count is of work, never of time, and no digest depends on it: a tick that stays within the budget does what it did without one. It cannot count native code a single call runs, such as the noise functions given a huge number of octaves or the copy of an ever longer list. The app ends a runner whose tick has not finished within a watchdog (`TICK_WATCHDOG_MS` in `app/src/runtime/runner-watchdog.ts`: the budget's steps at a microsecond each, ten times over for a page that shares its machine, for each tick a request asks for) and says the model did not finish a tick.

## Text choices and computed sizes

A choice parameter whose choices are texts is read only through a test. `choice` is true when the parameter's value is the text it names (`rule.value === "majority"` in TypeScript and `rule.value == "majority"` in Python), and the text must be one of the parameter's choices (`choice-literal`). Reading such a parameter as a number is still refused, since it has none. The test is pure, so a generated field may use it, and the dialect has no other use of a string in an expression.

A size of the space is a whole number, an integer parameter, a [constant](#named-constants), or arithmetic and maths over them, so a ring of `size + 2` cells a side is `[size + 2, size + 2]`. A bare number, parameter or constant prints as itself; any other size prints as a function of no arguments that the model API calls when a world is built (`() => size.value + 2` in TypeScript and `lambda: size.value + 2.0` in Python), so each parameter is read with the values the world is built from.

A size that is not a whole number of at least 1 is refused when the world is built, in both languages, since a parameter's range cannot always prove it. A constant size is checked by the validator (`space-size`).

## The edge a parameter chooses and the period of a rule

The `edge` of a space is `torus` or `bounded`, or a `choice` test of a text choice parameter, which means a torus when the test holds and open edges when it does not (`{ "edge": { "k": "choice", "param": "boundary", "is": "periodic" } }`). The test is checked like any other `choice` (`choice-literal`, `unknown-parameter`), so a parameter with no text choices, or a text that is not one of its choices, is refused. Only that one test is an edge, never a general condition, since the engine's space has one wrap flag for every axis.

A fixed edge prints as `torus` or `bounded` as before. A chosen one prints as `space(() => boundary.value === "periodic", [size, size], "von-neumann")` in TypeScript and `space(lambda: boundary.value == "periodic", [size, size], "von-neumann")` in Python. The function is one the model API calls with the values a world is built from, as it does a computed size.

A rule has an optional `every`, a whole number of ticks of at least 1 (the schema enforces it) that says how often it runs: on the ticks that are a multiple of it, as the model API's `period` does. A rule with no `every` runs each tick, and `every` of 1 is the same schedule written out, which a document keeps as it was written. TypeScript prints a rule with an `every` as `{ mode: "synchronous", period: 3 }` in place of the mode string, and Python as the keyword `period=3`, since that is the model API's own name for it. A rule with none prints as before, so no earlier program changes.

The corpus checks both on the engine and on the wheel. `wrap-periodic` and `wrap-insulating` are one document that differs only in the default of the choice, and give the neighbours of a corner and of every cell on a torus and on open edges. `period` has three rules of period 3, 2 and 1 and counts how often each ran.

## Named constants

A constant is a number the model names once: `constants` lists them, each with an `id` and an `e`, and `const` reads one by its `name` wherever a number goes. A constant is worked out from numbers, numeric parameters, the constants listed before it, arithmetic and maths (`constant-value`, `unknown-constant`), so it is the same number everywhere in a world and no chain of them can go round. It shares its names with the parameters and the kinds, and it is not a slider: the panel, a link's values and a search see the parameters alone.

A size of a space and an end of a layer's range may be a constant, checked as what it stands for: one that is a number or a parameter as that number or parameter, and one that is computed as a computed size. A generated field may read one, since it depends on the parameters alone.

It prints after the parameters as `const side = life.constant("side", () => size.value + 2)` in TypeScript and `side = life.constant("side", lambda: size.value + 2.0)` in Python, a number, a parameter or another constant standing bare as a size does. It is read as `side.value` in a body and as `side` where a size goes. `constants` is absent from a document that has none, so a document written before there were any is the same document, with the same hash and the same link.

The corpus has `named-constants`, whose constants are the side of its space, the top of its layer's range and numbers its generated field, its rule and a metric read, and the same program with each written out, which give one digest on the engine and the wheel.

## A small-world network as the space

A space is a cubic lattice (`edge`, `nbr` and `sizes`), a geodesic sphere or a hexagonal lattice (see below) or a small-world network, which has `shape: "smallWorld"` in place of them and takes `nodes`, `reach`, `rewiring` and a `salt`. The three counts are sizes as an axis's is: a number, an integer or real parameter, or arithmetic and maths over parameters, which prints as a function the model API calls when a world is built. The network is a ring of `nodes` where each node is linked to the `reach` nodes either side, and then each link to a farther node is rewired to a random node with probability `rewiring` (the Watts and Strogatz construction the registered virus model uses).

The engine wires it from its own stream, seeded `seed ^ salt` with the world's seed, so the world's stream is untouched and a network is the same on the engine, in TypeScript and in Python. A cell is a node and a position is one coordinate, the node's index, so a document with a network has one axis for `coordinate` and `pos`, and `cellIndex` of a node is its slot. The printers write `smallWorld(nodes, reach, rewiring, 0x5eed0006)` in TypeScript and `small_world(...)` in Python.

The validator refuses a network only when no value can work (`network-space`): the most nodes a constant or a parameter's range allows is below four, below what the least reach needs (twice the reach plus two nodes), or the rewiring cannot be anywhere from 0 to 1. Parameters are independent, so a range that allows a ring too small for a reach another range allows is accepted, and the engine refuses that combination when the world is built, with an error that names the ring and its reach. A computed count is checked then too. Sizes keep their own rule (`space-size`).

The corpus has `small-world`, an epidemic that spreads along the links with the first node infected, and its metrics include the indices of the first node's neighbours, which only the rewired network can give. It is equal on the engine and the wheel, and the registered virus model, which is built on the same network, keeps its stored baseline.

## A geodesic sphere as the space

A space may also be a geodesic sphere, which has `shape: "sphere"` and a `frequency`, a size as an axis's is. Its cells are the vertices of an icosahedron with each edge divided into `frequency` segments and projected onto the unit sphere, so there are ten times the square of the frequency plus two of them, and the neighbours of a cell are those the subdivision gives it, in the engine's order. A position is a point of the unit sphere, so a document with a sphere has three coordinates for `coordinate` and `pos`, and `centreOf` gives the point at a cell's centre. `cellOf` of a point is the nearest cell, and `cellIndex` of a mote is the cell holding its position. The printers write `sphere(frequency)` in TypeScript and Python. A frequency is checked as a size is (`space-size`), so a constant or the least value of an integer parameter is a whole number of at least 1.

The corpus has `sphere`, whose metrics count the cells, read the first cell's neighbours and centre, and take the cell of a centre back, equal on the engine and the wheel.

## A hexagonal lattice as the space

A space may also be a hexagonal lattice, which has `shape: "hex"`, `columns` and `rows`, sizes as an axis's are, and an `edge` as a lattice's is: `torus`, `bounded` or the test of a choice parameter. Its cells are pointy-top hexagons of circumradius 1 in axial coordinates, `columns` along q and `rows` along r, cell `q + r * columns` centred at x = sqrt(3) (q + r / 2), y = 1.5 r, and the neighbours of a cell are the six hexagons around it, across the seams when the edge wraps. A position is a point of that plane, so a document with a hexagonal lattice has two coordinates for `coordinate` and `pos`; `cellOf` of a point is the hexagon holding it, and a point off an open lattice is a run-time error in both languages. The printers write `hex(columns, rows)` in TypeScript and Python, then `false` (`wrapped=False`) for a bounded edge or the test of the choice as a function. Each count is checked as a size is (`space-size`).

The corpus has `hex`, walkers that step between hexagons and drift across the seams with their pens down, whose metrics count the cells and the first cell's neighbours and take the cell of a centre back, equal on the engine and the wheel. The template `hex-trails` is a registered model on a hexagonal lattice whose side is a parameter.

## A continuous space

A space may also be continuous, which has `shape: "continuous"`, a number of `dimensions`, the `extent` of every axis, the side of a `bin` and an `edge`. The dimensions are a size as an axis's is, so a parameter can choose them; the extent and the bin are lengths, a number, a numeric parameter or arithmetic and maths over them, finite and positive (`space-size`). A position is any point with a coordinate per axis, held exactly: on a `torus` edge a point past an end of an axis is folded back in, and on a `bounded` edge it is refused, and a choice parameter can choose between them as it does for a lattice. The cells are the cubic bins the axes are cut into, so `cellOf`, `cellIndex` and `occupantsAt` work as on a lattice. The printers write `continuous(dimensions, extent, bin)` for wrapped axes, with a fourth argument of `false` in TypeScript and `wrapped=False` in Python for open ones, or a function that tests the choice parameter.

`near` is the free motes of a kind within a radius of a mote's position, `me.near(kind, radius)` in both languages: the distance is measured the shorter way round each wrapped axis, the boundary is included, a mote of the kind at the centre (the mote itself among them) is in the list, and the list is in slot order. It is only for a continuous space (`space-block`), the kind is a free one (`wrong-kind-class`), and a constant radius is finite and at least 0 (`repeat-count`). `within` keeps its meaning of whole steps between patches.

When a parameter chooses the dimensions, a `pos` may have any number of coordinates the parameter's range allows (`position-arity`), and a list of numbers is taken wherever a position goes, in `spawn`, `move`, `cellOf` and `coordinate`: both languages hold a position as the same array of numbers, so a program builds a point of any dimension with `withAppended` over `range` of the dimensions, and the engine checks its length when it reads it.

The corpus has `continuous`, which spawns motes at points built from lists of random numbers in a space whose dimensions are a parameter, moves them and passes a conserved quantity between the motes `near` finds. Its total stays what the setup gave, every coordinate stays inside the extent, and the pairs `near` finds equal the pairs a metric counts over every two motes from their wrapped coordinate differences, on the engine and the wheel.

## Motes of a kind, and the patch under a mote

A mote's type carries the fields of its own kind, so a value of one kind is not assignable to a variable of another, and a list of patches (`neighbours`, `within`, `all`, `emptyMotes(patches)`) is one type whichever way it was made. The patches a patch has are of its own kind, and the printers write the patch under a free mote as the patches kind's own `at` of the mote's cell (`patches.at(cellIndex(me))` in TypeScript, `me.cell` in Python), so that it has the fields of the kind in its type: the member `cell` of a mote has the fields of no kind in particular, which is right only for a model that never reads a field of it. The TypeScript parser reads `kind.at(cellIndex(mote))` for a patches kind as the `cell` block and refuses the member `cell` there, so a program has one spelling for it.

The first mote of a kind on a patch is `firstOccupant`, `me.firstOccupant(kind)` in TypeScript and `me.first_occupant(kind)` in Python. It gives the mote itself, never `undefined` or `None`, and is a run-time error (`RangeError`, `ValueError`) on a patch with none, so a program checks `occupantCount` first, which the validator does not require but every registered model does. The API's `first` is the form for a caller that wants `undefined` or `None` for none; the document has no block for it.

## Cells by index, and the engine's two analysis helpers

A model with no patches kind, or a free kind, has no patch to call `within`, `occupants` or `neighbours` on, so the space has its own forms that take a cell index. `cellOf` is the cell containing a point (a `pos` or an `at`), and a point outside a bounded space is a run-time error in both languages. `centreOf` is the position at a cell's centre, `neighboursOf` the cells that neighbour a cell in ascending order, and `cellsWithin` the cells within a whole number of steps of a cell, the cell first. `occupantsAt` is a kind's motes in a cell by index: a free kind's in slot order, and a patches kind's own patch. Every cell index is checked to be a whole number from 0 below the number of cells, and a constant radius is checked to be a non-negative whole number (`repeat-count`).

`meanNearestNeighbour` and `groupSizes` are the engine's own helpers, exported from the Rust core and reached the same way from TypeScript and from Python. Both take a list of free motes, summed in the order of the list (`byCell` for a model that visits cell by cell), the side of a square torus, and for `groupSizes` the link distance; they read the first two coordinates of each position. `meanNearestNeighbour` is 0 for fewer than two motes, and `groupSizes` gives the group sizes largest first. They are exported rather than written in the dialect because the order the sum is taken in decides the bits, and a union-find in blocks would be long and carry its own order risk. Connected components of a lattice are written in the dialect with `repeatUntil`.

A rule reads the position of any mote (`at` and `cellIndex`), as the model API does: in a synchronous rule another mote's position is where it was when the pass began, so every mote of a pass reads the same positions whatever order they are visited in.

## Tiers of one atlas

A model may be one world, or tiers of one atlas, each a world of its own with its space, kinds, setup and rules, stepped in order each tick with couplings between them. The first tier is the document's own `space`, `kinds`, `setup` and `rules`, named by `tier`; each tier after it is an entry of `tiers` with its `id`, `space`, `kinds`, `rules` and an optional `setup`. A kind's name is unique across the tiers, so a kind names its tier: `count`, `total`, `moteAt`, `set`, a layer and an agent layer reach the tier of the kind they name. A rule and a setup name only kinds of their own tier, a coupling those of its parent and child, and a metric any kind (`tier-kind`). Each tier has at most one patches kind (`patch-kind-count`). The printers declare every tier first, `const orbital = heavens_river.tier("orbital")`, and then each member on its tier: `orbital.patches(...)`, `macro.rule(...)`, `interior.setup(...)`. A setup's draws come from the stream seeded `seed ^ salt` with its own salt, so each tier's setup has a stream of its own.

A coupling (`couplings`) joins a `parent` tier to a `child`, runs every `every` ticks of the parent, and keeps `ledgers`, each a pair of conserved fields of one quantum, the parent's and the child's, whose total the engine keeps across the two tiers (`ledger-field`). Its `down` steps run before the child steps and its `up` steps after; they read and write any mote of its two tiers, record when a cell was last synchronised with `watermark`, and never draw, spawn, remove, move, transfer or change a pen, nor look for agents (`coupling-effect`, `read-place`, `watermark-place`). The printers write the coupling and its two hooks as three declarations: `coupling(name, { parent, child, period, ledgers })`, then `down(name, () => ...)` and `up(name, () => ...)`, decorated functions in Python.

Two spaces are a tier's: a `topopolis`, the engine's torus-knot ring of `segments` segments, each a cylinder of `axial`, `circ` and `shells` cells, in its canonical geometry, and a `ringSystem`, the star system of another tier's topopolis (`ring`), whose cells are its `bodies` (the star and the planets, each a name, a kind, a distance in astronomical units, an angle and a speed) followed by `sectors` sectors along the ring's centreline and a body at each of the ring's docks, the ring's bodies turning by `spin` each tick. The engine builds the ring's sectors and docks (`OrbitalSystemSpace::around_ring`), as the registered model does, so a document and the model place them the same. A ring has at least 3 segments, and 1 cell around it or a multiple of 4, for its four rivers. A constant that is neither, or a parameter with no value that is, is refused (`space-size`). A ring that is not a tier whose space is a topopolis is refused (`tier-structure`), as are tiers that are not all named, names used twice and a coupling of a tier to itself.

A `projection` says how a ring and the star system around it are drawn, so a document's world gives the same `orbitalFrame`, `segmentFrame` and `inspectSegmentCell` as a registered model's. It names the `ring`'s tier and, all optional, the `window`, a tier that simulates some of the ring's segments in detail, with the reporter of the ring's `segment` that each of the window's is and the parameter that chooses the `focus` in its middle; the fields holding each body's `temperature`, `alert` and `population`; and the reporters of a segment's `day`, `climate` and `template`. `elsewhere` pairs a field of the window with the reporter of what it is at a cell of any other segment, given the segment and the cell's axial, circumferential and radial place in it. The reporters give a number, never draw or write, and run only when something is drawn, so neither a snapshot nor a baseline depends on them (`projection-window`, `projection-field`, `projection-reporter`). What is left out is not shown, and a field with nothing said of it elsewhere has no value there. Without a projection a world whose first layer is of a ring, or of a star system around one, is drawn too: every segment from the ring's own cells. The printers write it last, `model.projection({ ring, window, ... })`, as keyword arguments in Python.

A generated field with an exponent `exp` is conserved, as a conserved field is: only a transfer and a ledger move it. A patches kind whose fields are all generated with one chunk size is sparse, so a segment of the ring that nothing has touched takes no memory. A tier that can have more cells than an engine system visits at once (`MAX_DENSE_VISIT`, a million cells, over the parameters' ranges) has its patches visited only by a rule with a `halo`, which visits the cells its setup's `focus` regions keep woken and those within the halo of them, and no block lists every patch of it (`dense-visit`).

A rule reads the signals delivered to the cell it visits on a channel (`received`), the cells and delays of a channel's links (`linkTargets`, `linkDelays`) and emits a signal (`emit`: its channel, its kind, the cell it leaves and the one it reaches, the tick it arrives and the value it carries); they exist only in a rule (`signal-place`). `lightDelay` is the light delay between two cells of a topopolis or two bodies of a star system on the running tick, and `orbitPosition` where a body is on the running tick (`space-block`). `woken` is the cells of a kind's tier woken for the next tick, in a metric (`woken-place`), `focus` adds a focus region in a setup (`focus-place`), `moteAt` is the mote of a kind in a slot (`kind.at(slot)`), and `slot` a mote's slot. The engine's cell numbering, dock segments and river quadrants are integer arithmetic of a topopolis's declared counts, so a document computes them with reporters rather than blocks of their own.

## Generated fields, noise and the engine's functions

These add no version to the format, because every document of version 2 keeps its meaning: they only add blocks. They let a model written in blocks use what the registered terrain and sugar models use.

`exp` and `log` are `math` blocks that call the engine's own functions, never the host language's, so they give the same bits in TypeScript, in Python and in the registered models. `exp(1)` is the engine's 2.7182818284590455, and `log(0)` is minus infinity and `log(-1)` is NaN in both languages, where Python's own `math.log` would raise. `infinity` is positive infinity, and `negative` makes it minus infinity: it prints as `INFINITY` and `-INFINITY`, and a fold that wants the least or the greatest of some numbers starts from it.

`xor` is a `math` block of two whole numbers that gives their exclusive or as unsigned 32-bit integers, which is how the engine combines a seed with a salt (`xor(seed, salt)` seeds the noise a setup lays out, as the registered planet's continents are). It prints as `xor` in both languages and throws for a number that is not whole.

`seed` is the world's seed as an unsigned 32-bit integer, readable in the setup, in a rule, in a metric and in a generated field. `valueNoise` and `fractalNoise` are the engine's noise, taking a seed, a list of numbers for the point (one coordinate per axis) and, for fractal noise, a number of octaves. The seed and the octaves are whole numbers, a constant number of octaves is at least 1 (`noise-octaves`), and the engine's default lacunarity and gain are used.

`coordinate` reads one coordinate of a position, such as `at` of a mote, along an axis counted from 0, and a constant axis outside the space's axes is refused (`axis-range`). `cellIndex` is the index of the cell a mote is in, in the space of its own tier: the slot of a patch, whatever place it shares with another body of a star system, and the cell holding the position of a free mote, the first of the bodies that share its place, which is how a model without a patches kind names the cell an agent stands in.

A field of a patches kind may be generated: its `t` is `generated`, and it has an `e` expression and a `chunk`, the number of consecutive cells the engine computes together when something first reads the chunk. The value in a cell is `e` with `me` the patch, so it is a function of the cell's position, the parameters and the seed. Because the engine realises chunks lazily and in any order, `e` may use only blocks that compute from values: no field read, no `tick`, no draw, no neighbours, no list of motes, and no call of a routine that does any of those (`generator-purity`). A generated field on an agents kind is refused (`generated-field`).

A rule or the setup may write a generated field like any other. A write is kept as an edit that replaces the generated value in that cell, so an agent that digs generated terrain changes only the cells it dug. A snapshot stores the edits, never the generated values nor which chunks were realised, so a restored world reads the same heights and a world that was never looked at is as small as one that was not generated.

The setup may also write a conserved field, with `set` or `change`, which establishes the total the rules then conserve (`conserved-write`): no rule has run yet, so no conservation property is broken, and the engine refuses a value that is not a multiple of the field's quantum. A rule, a procedure and a reporter still change a conserved field only through a `transfer`.

The corpus checks each block on both engines: `elementary` gives the values of `exp`, `log` and infinity, `noise` the noise, the seed, the coordinates and the cell indices, and `generated-terrain` a generated field that a rule digs, whose metric recomputes the generator and finds exactly the volume dug. `generated-terrain` and `generated-capacity` also reproduce, bit for bit, the generated height of the registered terrain-dig model and the generated capacity of the registered sugarscape model.

A layer draws a field of any kind: a patches kind has one value for each patch, and a free kind one for each living mote, in slot order, which is what the engine's layer readout gives for it. The ends of a cell layer's range are numbers, numeric parameters, constants or arithmetic and maths over them, the forms a size takes, so a range can follow a parameter (the registered traffic model's speed layer runs from 0 to `maxSpeed`). The model API evaluates each end when a world is built, so the layers of a world built with chosen values are the registered model's at those values, and the corpus compares them for every case that chooses values. An end that is a parameter prints as the parameter and any other expression as a function of no arguments (`() => 0 - speed_limit.value`, `lambda: 0.0 - speed_limit.value`), and the low end must be below the high end for each world built. The ranges of an agent layer's colour and size are the same: each end is a number, a parameter, a constant or an expression over them, evaluated for each world built.

A generated field is a number, so an integer field is generated with `nearest` or `floor`.

A snapshot records only the cells of a generated field that a rule or the setup wrote, so reading the field, for a metric or to draw it, never changes the digest of a world.

## Equality and the hash

`canonicalJson` writes a document with its members sorted by key (UTF-16 code unit order), no whitespace, and numbers and strings as ECMAScript prints them, so two documents with the same content give the same text in every engine. `-0` prints as `0`.

`identityJson` is the canonical text without `ui`, and `documentHash` is the FNV-1a 64-bit hash of its UTF-8 bytes as 16 hex digits. Moving a block never changes the hash, and a comment or a blank line does, because every printer prints them. The code views compare by it to decide whether their text is still current.

## In a link

`encodeDocumentPayload` writes the canonical JSON deflated and as base64url, the segment of a link that carries a document. `decodeDocumentPayload` reads it back through `checkDocument`. A link carries data, never code: the reader validates the document and prints the code itself.

The payload is bounded. `MAX_LINK_PAYLOAD_CHARACTERS` is 8000, the length RFC 9110 section 4.1 recommends every sender and recipient support for a URI, and encoding refuses a document that needs more. The three tiers of `heavens-river` need more, so the whole of that template cannot be a link's segment. Decoding refuses a longer payload before reading it, and that cap on the compressed bytes also bounds what inflates, since deflate cannot expand a byte past 1032 bytes. `payloadCharactersBound` gives, for a canonical size, the most characters any document of that size can take, from zlib's own `deflateBound`.

A document made from a template is linked relative to it, which keeps an edit of the largest template within the bound. A template is linked by its model's id alone. Once an edit makes the document mean something other than its template (`documentHash` differs), the app's address carries the model's id, the template's version and the edit (`ModelReference` of kind `document` in [`src/web/url-state.ts`](../src/web/url-state.ts)), so the link reopens the edited world. `templateEdit` gives the edit, `encodeTemplateEdit` writes it as the link's segment and `decodeTemplateEdit` reads it back ([how a link holds an edit](#how-a-link-holds-an-edit)).

`encodeTemplateEdit` refuses a segment longer than `MAX_LINK_PAYLOAD_CHARACTERS` with the message a whole document gets. `decodeTemplateEdit` checks the rebuilt document and accepts only the segment the encoder writes for it, so a document has one link. The document it rebuilds is bounded by `MAX_LINK_DOCUMENT_CHARACTERS`, the most a whole document's payload can inflate to.

`templateVersion` is the FNV-1a 64-bit hash of the template's canonical JSON, which the link carries beside the edit. A link whose template version is not the app's is refused with `UrlStateTemplateError`, as a link of another engine major version is refused, and the app says the link is from another version.

A document of a model the app has no template for is linked whole, as `encodeDocumentPayload` writes it, and links written whole before links were made relative to a template still open. A document of the user's own is linked whole too, and its link names no library model, so it opens as a model by itself even when its name is a library model's.

## Versions and migrations

`v` is the format version, `DOCUMENT_VERSION` the one the library writes. A change that makes an older document mean something else, or no longer valid, raises it, adds a step to `MIGRATIONS` and adds a fixture of the old version under `test/fixtures/document`, so any older document still opens. A change that only adds blocks leaves the version as it is, since every older document keeps its meaning. The step to version 2 gives every metric an empty `body` and the document an empty `routines` list, so a version 1 document means what it did. `migrateDocument` applies the steps in order, and a document from a newer library is refused with `DocumentVersionError`.

## The JSON Schema

`documentJsonSchema()` derives the JSON Schema (draft 2020-12) from the same definition. The package build writes it to `dist/document/document.schema.json`, which the `@mearman/motes/document/schema.json` export serves. It is a build output and is never committed.

## The printers

`printTypeScript` and `printPython` print a document as a program that calls the model API (`@mearman/motes-wasm/model` and `motes.model`, see [declaring models](model-api.md)): the same code path as a model written by hand. Both give `{ text, spans }`, and the same document gives the same bytes: the output depends on the document and on the `moduleSpecifier` option (where the API is imported from), on nothing else, and not on the order of the document's keys. The input must have passed `checkDocument`; the printers assume its names, types and modes are valid.

The program has a fixed shape: the import of the API names it uses, then the title as a comment, the model, the parameters, the constants, the space, the kinds, the routines, the setup, the rules, the metrics, the layers, the agent layers, and a last line that exports `build`.

A metric with a body is a function: an arrow function with a block in TypeScript and a `def` under `@model.metric("name")` in Python. Comments and blank lines are the document's trivia, printed in each language's comment syntax: comment lines above, the count of blank lines before, a comment after the statement on its first line.

A document is printed from tables, one entry per kind of block in each language, so a new kind is one entry in each language's table and its tests. `PRECEDENCE` is the one table of how tightly each form binds, which decides every parenthesis in both languages: an operand is parenthesised when it binds looser than its slot, a right operand of a left associative operator when it binds as loosely, and `and` beside `or` always.

Operands print in the document's order, so a draw in a condition keeps the engine's draw order and a short circuit skips the right draw in both languages. A `change` of a mote that draws, or that a reporter gives, first holds the mote in a local, so that whatever the mote takes to find happens once.

`API_SPELLINGS` is the one rename table for API members: the names that would shadow a Python builtin and snake case for camel case (`abs` is `absolute`, `moveTo` is `move_to`), which the model API's own member table must list. `renameIdentifier` renames a user's identifier that is, or is the name of, an API member or a reserved word in either language, by one trailing underscore, one to one, so a parser can undo it.

Python is held to the engine's arithmetic, never to its builtins. Every number is a float, so a whole number prints as `2.0` and no arithmetic is integer arithmetic. Division calls `divide` (a zero divisor gives an infinity or NaN as in TypeScript, where it is the operator `/`), and remainder calls `fmod` (the operator `%` in TypeScript), `abs`, `min`, `max`, `sqrt`, `floor` and `ceil` are the API's functions, and the sign of a zero is kept. The tests run these cases through both languages on the engine.

`spans` holds one range of the text for each declaration, statement, expression and comment, as UTF-16 offsets, each with the path of its node in the document; the imports and the last line have the empty path. Ranges nest and never partly overlap, every character that is not white space is in one, and every node a program prints a form of has one. `pathAt` gives the innermost node at an offset and `spansOf` the ranges of a node.

The corpus checks that a printed program means what its document means. `test/fixtures/document/corpus.json` lists the programs, and both language runs read it: vitest prints each as TypeScript and runs it on the WebAssembly engine, and `scripts/emit-corpus.ts` prints each as Python into a directory beside the TypeScript run's metrics and snapshot digest, which `crates/motes-py/tests` run on the wheel and compare. Nothing printed is committed.

The templates are cases of the corpus too, and each is compared with its registered model (see [The template documents](#the-template-documents)). The corpus also holds a program for each construct of the metric, list and routine extension, with results known without running anything (the sign of an empty sum, the order of a sort). A program using routines sits beside the same program with them written out, and the two must give the same digest.

## The template documents

A template is the document form of a registered model: one JSON file in `src/models/documents` named by the registry's id, so `predator-prey.json` is the document of the model registered as `predator-prey`, and its `name` is that id. The files are the current format version's fixtures, so every test that iterates the fixtures covers them, and the golden printed programs of `test/fixtures/document/print` hold each as TypeScript and as Python. When the format's version rises, the templates are migrated and the old ones move to a directory of that version.

A template reproduces the registered model, not an approximation of it. Its parameters have the registered ranges, defaults and order, and its layers and agent layers are the registered ones. Its setup and rules draw from the random stream in the order the Rust model does and add in the order it adds, so every metric and the snapshot digest are equal to the bit. A document carries a model's id and a title comment and nothing of its summary, category or baseline ticks, which stay the registry's, so the definition is compared in the members a document holds.

Every registered model has a template, a multi-tier atlas as well: `heavens-river` is a document of three tiers, and `test/heavens-river-template.unit.test.ts` and `crates/motes-py/tests/test_heavens_river_template.py` hold its printed programs to the registered model's snapshot tick by tick as well as to its stored baseline. `crates/motes/tests/model_documents.rs`, `test/model-documents.unit.test.ts` and `crates/motes-py/tests/test_model_documents.py` require a template for every registered model, so no model is shown without source.

The corpus lists each template as a case with the registered model it reproduces and the seed and ticks of its stored baseline. Each is checked three ways, in both languages:

- The printed TypeScript on the WebAssembly engine gives the metrics and snapshot digest of the registered model run live, and the printed Python on the wheel gives those of the TypeScript run.
- Both give the bits of every metric and the readout of every agent layer that `crates/motes/tests/golden/v3_manifest.json` holds, which is the stored baseline the engine's own tests keep equal to the shipped models.
- The definition each printed program exports, in both languages, has the parameters, defaults, layers and agent layers the registry lists for the model.

A case may also carry `values`, chosen over the model's defaults, for a branch the defaults never reach (the voting model's majority rule is a second case beside its default voter rule). It is compared with the live registered model run with the same values, in both languages; the stored baseline and the declaration are of the defaults, so such a case has neither check.

A model that cannot be matched bit for bit is not weakened to pass. The line where it diverges and the reason are written down, and the model is not given a template until it matches.

Three tests, one per engine binding (`crates/motes/tests/model_documents.rs`, `test/model-documents.unit.test.ts` and `crates/motes-py/tests/test_model_documents.py`), read the registered ids from their own registry and require them to be exactly the templates' ids, with no list that excuses one.

## The parsers

`parseTypeScript` and `parsePython` read a program into a document: the inverse of the printers. They accept exactly the dialect the printers write, in any formatting the dialect allows, keep its comments and blank lines as trivia, and refuse everything else with a diagnostic. The grammars are Lezer's (`@lezer/javascript` and `@lezer/python`), which run in the browser and in Node with no WebAssembly, so the app needs neither the TypeScript compiler nor tree-sitter to read a program.

This prints a small program in Python. Save it as `to-python.ts` and run `node to-python.ts`:

```ts
import { parseTypeScript, printPython } from "@mearman/motes/document";

const text = `import { chance, model, total, u8 } from "@mearman/motes-wasm/model";

const heads = model("heads");
heads.torus([8, 8], "moore");
const cell = heads.patches("cell", { up: u8(0) });

heads.setup(1, () => {
  for (const each of cell.all()) {
    each.set(cell.up, chance(0.5) ? 1 : 0);
  }
});

heads.metric("up", () => total(cell.up));

export const build = heads.build;
`;
const result = parseTypeScript(text);
if (result.ok) {
  process.stdout.write(printPython(result.document).text);
} else {
  for (const finding of result.diagnostics) {
    console.log(`${finding.line}:${finding.column}`, finding.construct, finding.reason);
  }
}
```

It prints:

```text
from motes.model import chance, model, total, u8

heads = model("heads")
heads.torus([8, 8], "moore")
cell = heads.patches("cell", up=u8(0))

@heads.setup(0x1)
def setup():
    for each in cell.all():
        each.set(cell.up, 1.0 if chance(0.5) else 0.0)

heads.metric("up", lambda: total(cell.up))
build = heads.build
```

### What a parse gives

A `ParseResult` is `{ ok: true, document, spans }` or `{ ok: false, diagnostics }`. A `ParseDiagnostic` has these members:

- `line` and `column` of its start, from 1, with the column in UTF-16 units, and the `from` and `to` offsets.
- `construct`, which names what is there as a person would.
- `reason`, which says why it is refused and gives the nearest form the dialect has.
- `origin`: `syntax` when the grammar could not read the text, `dialect` when it reads but is outside the dialect, and `document` when it reads as a document that breaks a rule of the validator. A `document` diagnostic carries the `rule` and points at the node nearest the finding.

A syntax error is reported at every place the grammar found one. A construct outside the dialect is reported at the first, since what follows depends on it.

`spans` are the printers' own representation (`Span`), so `pathAt` and `spansOf` work on a parsed program as on a printed one: the text a printer writes parses to the spans it printed with, and a position in an edited text maps to the path of a node. A document read from text has no `ui` member, since positions of blocks on the workspace are not in a program.

### The dialect

A program is one import of the model API's functions, the model, then the parameters, the constants, the space, the kinds, the routines, the setup, the rules, the metrics, the layers and the agent layers in that order, and the last line that exports `build`. Each declaration is a call of the model API, bound to a variable when it is a model, a parameter or a kind. The dialect is the printers' output and these variations of it:

- Any white space, line breaks inside brackets, tabs or spaces for indentation, carriage returns and line feeds, and a backslash continuation in Python.
- Single or double quotes, and the escapes JSON writes. Semicolons are optional in TypeScript and allowed in Python at the end of a line, and a stray semicolon is ignored.
- Trailing commas in calls, lists, tuples and objects. A tuple or a list for a range, and the options of a declaration in any order and either as an object (TypeScript) or as keywords (Python).
- Redundant parentheses anywhere in an expression, and `==` or `!=` for `===` or `!==` in TypeScript.
- A metric as a one-line lambda or arrow function or as a function that ends with `return`, and a list written `[a, b]` with a trailing comma or spaces inside the brackets. A salt in decimal or in hexadecimal, a number as `.5`, `1.0`, `5e-1` or `1e21`, and a whole number as a float or as an integer in Python (the printers write a float, since every number is one).
- A number is a finite decimal; a negative number is written with a minus sign directly before it.

Comments and blank lines are the document's trivia:

- A comment line directly above a statement or declaration is its comment line (`c`), the blank lines before it are its blank-line count (`b`), and a comment at the end of its first line is its trailing comment (`t`). The first line of a block is the line with its opening brace or colon.
- In a body, a comment line that stands apart from what follows (a blank line below it, or the end of the body) is a `comment` block of its own.
- In a declaration, every comment above it belongs to it, and the blank lines among them count in `b`.
- A block comment (`/* */`) on one line is read as a comment.

Some comments have no place in the document and are refused. One is a comment that spans more than one line. The other is a comment that is neither at the start of a line nor at the end of the first line of a statement or declaration: inside an argument list, between the clauses of an `if`, or after the export. Two statements on one line are refused for the same reason, since the comment after them would not say which it follows.

The validator's `change-form` and `comment-form` rules exist because two documents can print as the same text. A `set` of a field to the same field of the same mote plus an amount prints as a `change`, and a `comment` block directly above a block prints as that block's comment line. The document refuses the pair, so every valid document is read back as itself.

### What is refused

Everything else, each with the exact position and a reason that names what the dialect has in its place:

- Imports other than the one, and aliases.
- Function definitions other than a routine at the top of a program and a metric's decorated `def`, class definitions, lambdas outside a metric, decorators other than the model's setup, rule and metric, `async`, `await`, `yield` and generators.
- Loops other than a loop over a list and a repeat of a count, and `while`, `try`, `with`, `del`, `assert`, `switch` and `throw`.
- Calls of functions the model API does not have, keyword arguments in expressions, spread and starred arguments, comprehensions, the walrus operator, `eval`, `exec` and `new`.
- Assignments to a name that is not declared, to a member and to a field of a kind, and updates other than `+=`.
- Members the model API does not have, subscripts, optional chaining and computed members.
- A `return` with a value anywhere but at the end of a metric's body or a reporter (a bare `return` is a `stop`), a routine whose parameters or result carry no annotation of the dialect, and a list changed in place (`push`, `append`): a list is changed by `l = withAppended(l, v)` and `l = withItemAt(l, i, v)`.
- Strings, tuples, objects and `None` or `null` as values, except the text a choice parameter is compared with.
- Operators the document has no block for: `**`, the bit operators, `typeof`, `in`, `is`, a chained comparison, and in Python `/` and `%`, which are `divide` and `fmod`.
- Numbers in hexadecimal inside an expression, with a separator or as a big integer.
- Declarations out of order, a second setup or space, a rule of an unknown kind and an option the declaration does not take.

### How it is built

The grammar gives a syntax tree with exact offsets. The readers turn the tree into a small syntax of expressions, statements and calls (`parse-syntax.ts`), and tables turn that into the document:

- `EXPRESSION_RECOGNISERS` has one entry per kind of expression, with the call or method it is written as.
- `STATEMENT_FORMS` has one entry per kind of statement.
- `DECLARATION_RECOGNISERS` has one entry per kind of declaration. A routine is a function definition and not a call of the model API, so its entry has no methods and is chosen by the shape of the statement.

A routine's parameters and result are annotated in the printed program (`number`, `number[]`, `ReturnType<typeof kind.at>`, `ReturnType<typeof kind.all>` and `boolean` or `void` in TypeScript, `float`, `list[float]`, the kind's variable, `list[kind]` and `bool` or `None` in Python), and the parser reads the types from them, those of every routine before the first is read, since one may call another defined after it. The TypeScript grammar is Lezer's TypeScript dialect for that reason.

Each table is typed over the schema's kinds, so a kind without an entry does not compile. A new kind of block is an entry in each table and its tests, as it is in the printers'. The names a program binds for the model API are the printers' own (`API_SPELLINGS`, `renameIdentifier`), so a rename is undone one to one, and the kinds of locals are read by the scope the printers use (`MoteKinds`).

Lezer's Python grammar reports errors in valid programs once a comment or a blank line is read past about four thousand characters. A program of `x = 1` lines with a blank line between them shows it, and so does a long rule with comments. The Python reader therefore gives the grammar the program without its comments and blank lines, finds the comments itself with the strings scanned past, and maps every offset back to the program's text. The JavaScript grammar does not show the fault and gives a comment node at every position.

The JavaScript grammar does not read `0X` (an upper-case prefix) as a number, so a hexadecimal salt is written with `0x`.

## What the package exports

- Reading and checking: `checkDocument` and `CheckResult`, `validateDocument`, `Diagnostic`, `DocumentPath`, `RuleId` and `VALIDATION_RULES`.
- The schema: `documentSchema`, `declarationSchemas`, `triviaSchema`, `documentJsonSchema`, `DOCUMENT_VERSION`, `MAX_SALT`, `PALETTES`, `isSmallWorld`, `isSphere`, `isHex`, `isContinuous`, `isTopopolis`, `isRingSystem`, `tiersOf`, `MATH_FUNCTIONS`, `BINARY_MATH` and the types `MotesDocument`, `Expression`, `Statement`, `Parameter`, `Constant`, `Space`, `Lattice`, `SmallWorldSpace`, `SphereSpace`, `HexSpace`, `ContinuousSpace`, `Kind`, `Field`, `Setup`, `Rule`, `Metric`, `Layer`, `AgentLayer` and `Trivia`.
- The kinds: `BLOCK_KINDS`, `BLOCK_CATALOGUE`, `DECLARATION_KINDS`, `STATEMENT_KINDS`, `EXPRESSION_KINDS`, `VALIDATED_DECLARATION_KINDS`, `VALIDATED_STATEMENT_KINDS` and `VALIDATED_EXPRESSION_KINDS`, with their types.
- Equality: `canonicalJson`, `identityJson` and `documentHash`.
- Links: `encodeDocumentPayload`, `decodeDocumentPayload`, `templateEdit`, `encodeTemplateEdit`, `decodeTemplateEdit`, `templateVersion`, `LinkPayloadError`, `MAX_LINK_PAYLOAD_CHARACTERS`, `MAX_COMPRESSED_BYTES`, `MAX_LINK_DOCUMENT_CHARACTERS`, `deflateBound` and `payloadCharactersBound`.
- Versions: `MIGRATIONS`, `migrateDocument` and `DocumentVersionError`.
- Parsing: `parseTypeScript`, `parsePython`, `ParseResult`, `ParseDiagnostic`, `ParsedProgram` and `ParseOrigin`.
- Printing: `printTypeScript`, `printPython`, `PrintedProgram`, `PrintOptions`, `Span`, `pathAt`, `spansOf`, `PRECEDENCE`, `API_SPELLINGS` and `renameIdentifier`.
- Names: `IDENTIFIER_PATTERN`, `NAME_PATTERN`, `SLUG_PATTERN`, `SINGLE_LINE_PATTERN`, `RESERVED_IDENTIFIERS` and `RESERVED_FIELD_NAMES`.

## How a link holds an edit

This section explains the edit segment that [a link](#in-a-link) carries for a document made from a template. A caller of the package needs none of it.

An edit of a template is small beside the template itself, so the link stores the difference. `templateEdit` turns the template's canonical JSON into the document's as a list of steps. Each step is either a run of the template's text, written as `[start, length]`, or text the template does not have. From each place in the document it copies the longest run of the template that starts there. It tries first where the last copy left off, and then the earliest places with the same opening characters. A run is copied only when it is longer than the spelling of a copy step. A changed number, a renamed variable, an added or removed block, a moved rule or a comment therefore costs about what it changes.

`encodeTemplateEdit` writes the steps as JSON in base64url, uncompressed, so the segment depends on the template and the document alone and is the same in every engine. `decodeTemplateEdit` rebuilds the canonical JSON from the steps and the template.

A template can change between releases of the same engine major version, and an edit read against another text would rebuild another document. That is why a link carries `templateVersion` beside the edit.
