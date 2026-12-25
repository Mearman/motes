# Upgrading

> What to change in code written against an earlier release. It is for users of the packages. The [GitHub releases](https://github.com/Mearman/motes/releases) list every change.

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
