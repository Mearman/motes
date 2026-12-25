# How the source views work

> What the app's Source panel does behind its marks, its checks and its traces, for people who work on the app or need to know what a mark or a result rests on. [`app.md`](app.md#editing-a-model-as-blocks-or-code) says how to use the panel.

## One document, three views

Blocks, TypeScript and Python are printed from one document, the format of [`document.md`](document.md), and the block dialect's parsers read both languages back into it ([`@mearman/motes/blocks`](../src/blocks)). The TypeScript view's types are checked by the TypeScript language service, in a worker, against the library's declarations. The breaks in a wide block are made by the renderer in [`app/src/blocks/renderer.ts`](../app/src/blocks/renderer.ts).

## How a failed step is found

The place comes from the stack the browser gives the error, mapped from the program that ran to the text the views show ([`app/src/runtime/printed-model.ts`](../app/src/runtime/printed-model.ts)).

- A browser that gives no stack leaves the declaration marked alone.
- Safari takes a routine off the stack as it makes the call the routine returns, so there the step that called the routine is marked.

## How a rule is traced

The tick is computed in a world of its own, which starts from the stage's snapshot, so the stage, its snapshot and its random numbers stay as they were. The program that runs is the TypeScript the view shows with a call around each step that passes its value on ([`app/src/runtime/traced-program.ts`](../app/src/runtime/traced-program.ts)), so it computes the same world.

## How the Python is checked

"Check in Python" compares the digests of two snapshots, the stage's and one the Python module gives at the same seed, values and tick. Where they differ, the first tick they part at is found by bisection ([`app/src/runtime/python-check.ts`](../app/src/runtime/python-check.ts)): the worlds are identical the tick before and differ there.
