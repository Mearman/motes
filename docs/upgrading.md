# Upgrading

> What to change in code written against an earlier release. It is for users of the packages. The [GitHub releases](https://github.com/Mearman/motes/releases) list every change.

## Opening a link another release made

A link to a library model whose source was edited holds only the edit, so it opens in the releases that have the model as it was. The app shows "This link is from another version" in any other, and offers the model as it is now. A link of another engine version, the number a link starts with after `#/run/`, is refused in the same way.

The release that made the link still opens it. To run the app of that release, check out its tag, follow the [setup](development.md#setup) as that tag has it, and open the link's part from `#` on at the address the development server prints:

```sh
git clone --branch v6.7.0 https://github.com/Mearman/motes
```

The [releases](https://github.com/Mearman/motes/releases) are listed with their dates. To take the model to the current app, copy the TypeScript of its source panel and paste it in My models there: it is then a whole model, which later changes to the library leave alone.

## To 8.0

### Heaven's River steps its focus window and docks (8.0.1)

The ring's tier of `heavens-river` now steps only the chunks of segments that hold the focus window or a dock, each run of them closing its river and heat flows on itself, and the rest of the ring stands as it was generated. It used to take in a chunk more beside each of them at every tick, so the cost of a tick grew with the ticks run. A world whose ring is covered by those chunks, as the ring of 360 segments is, is unchanged. On a longer ring, segments away from the focus and the docks no longer change, a signal that reaches one is lost, and a snapshot saved by an earlier release carries on under the new rule.

### A stopped search leaves its rows in `FILE.partial` (8.0.1)

`motes search --out FILE` used to write `FILE` as its runs finished, so a search that was stopped left its rows in `FILE`. It now writes them to `FILE.partial`, which becomes `FILE` when the search is done. The search says so on standard error before it starts, with the `--resume` that carries on from the file it is writing, since a search a signal stops can say nothing afterwards. Resume a stopped search with `--resume FILE.partial --out FILE` (`--resume FILE` names the file that got furthest when more than one was left), without `--force`: a script that ran `--resume FILE --out FILE --force` finds no `FILE` to read. A CSV written with `--csv` grows in `FILE.partial` in the same way, and is no log to resume from: a search that is stopped leaves the rows of its CSV there, and the next search writes them again.

### An observation needs two samples (8.0.0)

A search, a check or a run whose observation samples each run once is refused, in every package and in the command line: the spread, the drift and the crossings of one sample are 0, which reads as a metric that stands still. Start the observation earlier or sample more often.

### Judging by the worst needs two replicates (8.0.0)

A search that judges its candidates by the worst replicate (`--aggregate worst`, or `aggregate` in Python, npm and Rust) is refused when `replicates` is 1, as one run is both the worst and the mean. Run two replicates or more, or leave the setting out, which gives the same results as before.

### Rust: a search and a check are made with `new` (8.0.0)

`SearchOptions` gained `aggregate`, how a candidate's replicates become the value of each objective, and is now `#[non_exhaustive]`, so a later setting breaks no program. A program that writes one as a literal (`SearchOptions { .. }`) no longer compiles: call `SearchOptions::new` and set the rest with `with_executor`, `with_batch_size` and `with_aggregate`, or through the fields. `aggregate` starts as the mean, which is how every search judged a candidate before.

`CheckOptions` is `#[non_exhaustive]` too: make it with `CheckOptions::new` and set the rest with its `with_` methods or through the fields.

`Work`, the work an `Executor` is given, now has a lifetime. An executor that spells its `map` with `work: &Work` still compiles; write `&Work<'_>` where the lint `elided_lifetimes_in_paths` is on.

### Declarations are checked where they are written (8.0.0)

The model API refuses a constant, a size or an end of a range that is not a number, a parameter, a constant or a function, on the line that declares it. TypeScript throws a `RangeError` and Python raises a `TypeError`. A boolean is refused too: write 0 or 1. The words of a refusal have changed, both here and in the model editor, so match on the type of an error and not on its text.

The `ModelCallback` that `callbackOf` gives in TypeScript has three more roles, `constant`, `space` and `layer`, for a world that could not be built with the value of one. A `switch` over the role that is checked to be exhaustive needs a case for each.

In Python `motes.search` is a module, so `import motes.search` and `from motes.search import run` work. Its functions are the same.

### Links to a slice (8.0.0)

A link to a model that opens in three dimensions now names the slice when the slice is shown. An older link names nothing, so one to the slice a model of a cube or a sphere opens with opens as the box or the globe; choose Slice to see it as before. One to another plane of a cube still opens on that plane.

## To 7.0

### The command line keeps a file that exists

`motes run`, `search`, `search merge`, `analyse` and `analyse merge` exit with status 2, before they run anything, when a file named by `--out`, `--csv` or `--snapshot` exists. Add `--force` where a script means to replace it. Mistakes in the flags start with `motes: ` like every other error, no longer with `error: `.

### Models have new defaults

The defaults of these models have moved to the middle of the region where each does what it is meant to at every seed tried. A program that names a parameter keeps its value. One that leaves it out runs the new default, so give the old value to get the same world as before.

| Model                | Parameter            | Before   | Now     |
| -------------------- | -------------------- | -------- | ------- |
| `droplets`           | `capacity`           | 1        | 3       |
| `fire-succession`    | `lightning`          | 0.000002 | 0.00001 |
|                      | `spread`             | 0.6      | 0.54    |
| `flocking`           | `alignment`          | 0.3      | 0.8     |
|                      | `separation`         | 0.4      | 0.7     |
|                      | `count`              | 60       | 75      |
| `heavens-river`      | `surveillance`       | 0.65     | 0.51    |
| `life-cubic`         | `birth_min`          | 7        | 5       |
| `life-hypercubic`    | `survive_min`        | 6        | 14      |
|                      | `survive_max`        | 12       | 24      |
|                      | `birth_max`          | 7        | 8       |
| `percolation`        | `occupation`         | 0.6      | 0.68    |
| `planet`             | `size`               | 6        | 10      |
|                      | `evaporation`        | 1        | 6       |
|                      | `mutation`           | 0.1      | 0.25    |
|                      | `soil`               | 12       | 15      |
| `predator-prey`      | `sheep_gain`         | 4        | 6.5     |
|                      | `wolf_gain`          | 30       | 14      |
|                      | `sheep_reproduction` | 0.05     | 0.14    |
|                      | `regrowth_time`      | 30       | 25      |
| `rain-flow`          | `rain`               | 0.01     | 0.002   |
| `reaction-diffusion` | `feed`               | 0.035    | 0.042   |
|                      | `kill`               | 0.065    | 0.0615  |
| `seed-dispersal`     | `fecundity`          | 0.5      | 0.25    |
|                      | `mortality`          | 0.02     | 0.05    |
|                      | `founders`           | 12       | 60      |
| `traffic`            | `density`            | 0.2      | 0.38    |
| `watershed`          | `rain`               | 0.01     | 0.002   |

[`checks`](../checks/README.md) says what each model is held to at its defaults.

### Four models follow other rules

The same parameters and seed give another world in these models, and nothing brings the old one back:

- `fire-succession` with the `moore` neighbourhood spreads fire to each of eight neighbours half as readily as `von-neumann` does to each of four. The forest used to burn for ever.
- `heavens-river` takes the resistance a crackdown breaks, the wear maintenance mends and the people a worn segment loses as shares of what there is of each. The resistance used to be driven to nothing wherever surveillance was high. The wear went to nothing or to its full, and the people of a segment grew without end or fell to the fewest there can be.
- `reservoir-valley` has a wall at the head of its valley. The lake used to drain off the upstream edge.
- `termites` walk on for 20 ticks after they take a chip or set one down before they mind another. The piles used to stop growing early.

### Links

- A share link (`#/run/3.…`) and an experiment link hold every parameter's value, so they open the same world as before, except for the four models above.
- The short address of a model (`#/model/<id>`) opens the new defaults.
- A link to a library model whose source was edited holds the edit against the text of the model it was made from. For every model named on this page it is refused as a link from another version, which the [release that made it](#opening-a-link-another-release-made) can still open. Models saved under My models, and links that hold a whole model, are not affected.

## To 6.2

### The validator refuses more documents the engine could not run

`checkDocument` in `@mearman/motes/document` now refuses a document that breaks one of these rules. The engine already refused each of them when the world was built or ticked, so no model that ran is affected. A program that checks, prints or keeps documents without running them sees the finding earlier.

| Rule           | What it newly refuses                                                                                                                                                  | Since |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| `read-place`   | A rule that counts a kind, totals a field over one or lists all its agents, and a coupling that reads anything but fields and totals, also through a routine it calls. | 6.1.0 |
| `effect-place` | An agent removed or a conserved field transferred anywhere but in a rule, also through a routine it calls.                                                             | 6.1.0 |
| `space-size`   | A topopolis that can never have three segments, or whose cells around the tube can be neither one nor a multiple of four.                                              | 6.2.0 |

[What the validator checks](document.md#what-the-validator-checks) says what each place may do instead.

## To 6.0

### Python 3.9 is no longer supported

The package `motes` on PyPI needs Python 3.10 or later. On Python 3.9, `pip` keeps installing a 5.x release.

### Worlds built with the model API, coming from 5.12 or earlier

These changes to a world built from a model you declare (`@mearman/motes-wasm/model` and `motes.model`) arrived in 5.13.0 without a breaking-change mark. A registered model's world is not affected.

| Member                     | Up to 5.12                          | Now                                                                    |
| -------------------------- | ----------------------------------- | ---------------------------------------------------------------------- |
| `space()`                  | Described the first tier's space.   | Describes the space the world is drawn in (see below).                 |
| `strokes()`                | Gave the drawing of the first tier. | Gives the drawing of the tier that `space()` describes.                |
| `centres` of a description | Listed the centre of every cell.    | Is empty for a space of more than 65,536 cells. Ask for one at a time. |

The space the world is drawn in is the ring its `projection` declares. Without a projection it is the space of the first layer's kind, or the ring when that kind lives in the star system around one. A model with no layers is drawn in its first tier, or in the ring when that tier is the star system around one.

- For the first tier's space, call `tierSpace(0)` (`tier_space(0)` in Python).
- For a cell's centre in a large space, call `centreOf(cell)` (`centre_of(cell)` in Python). For another tier's, take that tier's view with `tierView(kind)` (`tier_view(kind)`), which 5.15.0 added.

See [declaring models](model-api.md) for the members of a world.
