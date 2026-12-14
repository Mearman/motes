# The web app

> The web app is a workbench for running, exploring and editing motes models in the browser, built for anyone who uses the library without writing a host program. It lives in [`app`](../app) and works offline once installed.

The app is at <https://mearman.github.io/motes/>. It is laid out like a code editor and behaves like one. The document never scrolls, and each pane scrolls inside itself when its content overflows.

## What the viewer shows

The viewer draws a model's patches as a cell layer through a palette. Free agents sit over the patches as dots, or as arrows where a model declares `heading` fields. The `colour` and `size` fields the model declares set how each agent looks.

Each kind of space has its own view:

- A multi-scale topopolis / orbital system (`heavens-river`) opens in `orbital` view (Eta Leporis, planets, 3-strand torus knot, docks) and switches into a 3D curved `topopolis` cylinder (`Exterior`, `Cutaway`, `Interior`) or an unwrapped 4-river `slice`.
- A lattice of three axes opens as a `volume3d` box of cells to orbit, cut away and click.
- A lattice of four axes opens as a `volume4d` box with a slider that plays through the fourth axis.
- The planet's geodesic sphere opens as a `globe` of its own cells.
- Every model also keeps its `slice`: a cut through two chosen axes, a sphere's map, or an unwrapped topopolis river grid.

[`viewer.md`](viewer.md) describes the modes and how they are drawn. A legend switches the patches and each agent layer on and off in every view. Clicking a cell or an agent reads out its coordinates and values in the `inspector` tab.

The address always holds the whole reproducible state: model, parameters, seed, tick, what is drawn and from where. A link such as `#/run/3.<payload>` therefore shares a running model as it was shown.

The experiments page at `#/experiments` searches a model's parameters on a pool of workers in the browser. It shows live charts, offers downloads identical to `motes search` and writes links that rerun an experiment. See [`experiments.md`](experiments.md).

## The workbench

The workbench has these parts:

- **Activity bar:** opens the side panel's views (the models, the open model, the worked experiments, settings and help) and toggles the model's source.
- **Main area:** on a model page the world runs on the stage, drawn as large as the area allows while keeping its shape. The run controls sit above it: play, step back and forward, back to tick 0, the tick scrubber, the speed, the seed and the link.
- **Side panel:** its model view holds the `parameters`, `layers` and `inspector` tabs.
- **Bottom panel:** holds the `plots`, `table` and `events` tabs, and the `source` tab when the source is docked there.
- **Status bar:** shows the run state, the model, its tick, seed and engine version. It holds the bottom panel's toggle, the colour scheme toggle and the link copier.

The side panel's model view has three tabs:

- **`parameters`:** a filter and collapsible groups appear when there are many parameters. A parameter changed from its default is marked, and can be reset on its own or with "Reset defaults".
- **`layers`:** each layer is a card with its swatch, its count and its switch, and a colour bar with the range of its palette. A lattice of more than two dimensions gets its slice here, and topopolis models display **Segment navigator** for jumping segments (`0..1,799,999`), strands, cutaway modes, docks, and promoting a viewed segment to simulation focus.
- **`inspector`:** the cell under the pointer with every layer's value there, the world's tick, seed, lattice or segment count and digest (which can be copied), the metrics and the agents drawn. A selection can be dismissed, and a 3D view adds how it was rendered.

The gallery at `#/` filters its models by name or topic and by category. The `plots` tab draws a crosshair that reads out every series at the pointer, and its legend switches series on and off. The `table` tab exports its runs as CSV.

### The source panel

The Source panel docks on the `right` of the world, in the `bottom` panel or as a tab of the `main` area. Use its dock menu or the command palette to move it. The panel keeps its edits and undo history as it moves.

Its Run button plays or stops the model. The program shows as `blocks`, as `code` or as `split`, with both side by side.

### Resizing and small screens

The side and bottom panels and the source pane resize by pointer or keyboard, and they collapse. Their sizes, tabs and the dock are kept in local storage on the device.

Below Mantine's `sm` breakpoint the layout changes:

- The side panel becomes a drawer from the header.
- The bottom panel becomes a drawer from the bottom.
- The model page shows the world, the model's panels and the source one at a time.

Every route keeps its address format, so links made before the workbench still open.

## Editing a model as blocks or code

The Source panel shows a model's program and lets you edit it. Open it with the "Source" button in the activity bar or with Ctrl+Shift+E. Every model opens its template document in [`src/models/documents`](../src/models/documents) as blocks, TypeScript and Python.

The panel has these controls:

- **Blocks, Code and Split:** the view switch. "Blocks" draws the program as blocks, "Code" as text in a code editor, and "Split" shows both side by side. The command palette offers the same three views.
- **Run:** plays or stops the model on the stage. It reads "Stop" while the model plays.
- **Restore the shipped source:** appears once you have edited a module, and puts the original back.

Blocks and code are two views of one program. The block model in [`@mearman/motes/blocks`](../src/blocks) is built from a lossless syntax tree, so a change in either view prints back without losing the comments and spacing around it.

TypeScript is parsed by the TypeScript compiler and checked by its language service against the library's declarations. Python is parsed as Python 3.12 by tree-sitter's grammar compiled to WebAssembly and checked against the package's stubs.

A Python module can also run in the page. The "Run in Python" form takes a `Seed` and a number of `Ticks`, then runs the module in Pyodide on the motes engine. It reports the world's tick and the digest of its snapshot, which equal the registered model's for the same seed. An exception the module raises is marked on its line.

## Commands and shortcuts

The command palette opens with Ctrl+K, or Cmd+K on a Mac. It reaches every model, worked example and command. The commands include:

- Play, pause and step a running model.
- Copy the link.
- Switch the colour scheme.
- Show the program as `blocks`, `code` or `split`.
- Dock the source, open a panel's tab and arrange the panes.

Press `?` to list the keyboard shortcuts:

| Shortcut     | Action                          |
| ------------ | ------------------------------- |
| Ctrl+B       | Toggle the side panel           |
| Ctrl+J       | Toggle the bottom panel         |
| Ctrl+Shift+E | Toggle the source               |
| Ctrl+Shift+L | Switch the colour scheme        |
| Space        | Play or pause, on a model page  |
| Arrow keys   | Step the model, on a model page |

A `slider`, a field or a separator keeps the arrow keys for itself while it has focus. Tab reaches every control in order.

## Styling

The interface is built with [Mantine](https://mantine.dev) and styled with its vanilla-extract integration. Every colour, face, radius and spacing comes from one theme, [`app/src/theme/theme.ts`](../app/src/theme/theme.ts). The `*.css.ts` files read its `vars` and `workbench` tokens.

The scheme follows the system until the user picks one. The choice is kept in local storage and applied before the first paint.

The code view's CodeMirror theme and highlighting ([`app/src/theme/code-theme.ts`](../app/src/theme/code-theme.ts)) and the block view's Blockly themes ([`app/src/theme/blockly-theme.ts`](../app/src/theme/blockly-theme.ts)) are built from the same tokens for each scheme. They switch with the scheme in place and keep the editor's text, blocks and undo history. The world's canvases read the theme's CSS variables when they draw, so a switch repaints them.

## Checks on the interface

A test, [`app/test/styling-guard.unit.test.ts`](../app/test/styling-guard.unit.test.ts), fails on any of these:

- A colour literal outside the theme.
- An inline `style` with a colour.
- Another styling system.
- A stylesheet.

Its allowlist, [`app/test/legacy-styles.txt`](../app/test/legacy-styles.txt), is empty.

The end-to-end checks in [`e2e`](../e2e) render every page and the Source panel's views in both schemes with no console error. They run axe on each. They also check three things at window sizes from a phone to a wide desktop, in both schemes and with the source in each dock:

- The document does not scroll.
- Every control the model needs is in view.
- No control is covered.
