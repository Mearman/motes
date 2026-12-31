# The web app

> The web app is a workbench for running, exploring and editing motes models in the browser, built for anyone who uses the library without writing a host program. It lives in [`app`](../app) and works offline once installed.

The app is at <https://mearman.uk/motes/>. It is laid out like a code editor and behaves like one. The document never scrolls, and each pane scrolls inside itself when its content overflows.

## What the viewer shows

The viewer draws a model's patches as a cell layer through a palette. Free agents sit over the patches as dots, or as arrows where a model declares `heading` fields. The `colour` and `size` fields the model declares set how each agent looks. A model that gives its patches no layer is drawn as [empty cells](viewer.md) under its agents.

Each kind of space has its own view:

- A multi-scale topopolis / orbital system (`heavens-river`) opens in `orbital` view (Eta Leporis, planets, 3-strand torus knot, docks) and switches into a 3D curved `topopolis` cylinder (`Exterior`, `Cutaway`, `Interior`) or an unwrapped 4-river `slice`.
- A lattice of three axes opens as a `volume3d` box of cells to orbit, cut away and click.
- A lattice of four axes opens as a `volume4d` box with a slider that plays through the fourth axis.
- The planet's geodesic sphere opens as a `globe` of its own cells.
- A continuous space opens as the lattice of its bins: a box in three or four dimensions, a slice in one or two, with each free mote at its own coordinates.
- Every model also keeps its `slice`: a cut through two chosen axes, a sphere's map, or an unwrapped topopolis river grid.

[`viewer.md`](viewer.md) describes the modes and how they are drawn. A legend switches the patches and each agent layer on and off in every view. Clicking a cell or an agent reads out its coordinates and values in the `inspector` tab.

The world is a picker of cells from the keyboard too. Tab moves the focus to it, its keys are shown over its lower edge, and then:

- **In a slice:** the arrow keys move a cursor from cell to cell, ten at a time with Shift, and Enter reads out the cell under it.
- **In a view that turns** (a box, a globe, the orbital view or the topopolis): the arrow keys turn the view, Shift with an arrow key moves a crosshair, and Enter reads out the cell or the body the crosshair is on. On the ring of the orbital view, Enter opens the segment under the crosshair, as a click does, and a message says which one.

A library model opens from the short address `#/model/<id>`, on its first layer. If that is one flat colour before the model runs and no agents stand on it, the model opens on the layer that shows the most. As soon as its world is drawn, the address holds the whole reproducible state, and follows it: model, parameters, seed, tick, what is drawn and from where. A link such as `#/run/3.<payload>` therefore shares a running model as it was shown. A model is run to the link's tick from tick 0. While that takes more than a moment, as a move along the tick slider can too, the stage says how far it has got, and "Stop here" leaves the world at the tick reached.

Once the model's source is edited in any view, the address also carries the edit relative to the model's template (`#/run/3.<payload>.<edit>`, see [`document.md`](document.md#in-a-link)), so the link reopens the edited world, an edit of the largest template included. An edit too large for a link is not copied: every copy of the link (the stage's button, the status bar's and the palette's) says why instead. A link made from a template another release of the app had opens with a message saying it is from another version.

A link can also carry a model of the user's own, as a document or as TypeScript or Python code, whether or not its name is a library model's. A document, and code that reads as the block dialect of [`document.md`](document.md), opens as blocks, TypeScript and Python, all three editable, and runs on the stage at the link's seed, tick and values. The view of the code's language shows the code exactly as it was written, and the address keeps it so until an edit changes what the document says; from then on the address carries the document.

Code outside the dialect opens as code alone with a line saying where it leaves the dialect, and runs only when asked to: once "Run the code" on the stage or in the source panel is pressed, code written with the model API of either language that names its `build` ([`model-api.md`](model-api.md#an-example)) runs on the stage at the link's seed, tick and values, TypeScript on the page's engine and Python in Pyodide.

Code that builds a `World` with the engine alone has no layers for the stage to draw; its Python runs from the source panel. Once an edit brings it into the dialect, "Show as blocks and code" opens it as the three views.

The experiments page at `#/experiments` searches the parameters of a library model or of the user's own, blocks and code alike, on a pool of workers in the browser. It shows live charts, offers downloads identical to `motes search` and writes links that rerun an experiment. See [`experiments.md`](experiments.md).

## My models

`#/mine` lists the models the user keeps, which stay in the browser they were made in. A model begins in any of these ways:

- **From a small start:** "New block model", at `#/new`, opens "My model" on its blocks: a grid of cells with a `size`, one field drawn as a layer and an empty rule, with a hint on how to write that rule until the hint is closed. It is kept once "Save to My models" is pressed, and until then lives in its address alone.
- **From a template:** a copy of one of the library models listed under Templates ([`app/src/my-models/copies.ts`](../app/src/my-models/copies.ts)).
- **From a library model's page:** "Copy to My models" copies the model as it stands, with its edits and at the state shown, and opens the copy. The gallery marks the models that open this way "Blocks". A copy's title credits the library's model.
- **From code:** TypeScript or Python pasted into the page or imported from a file. Code of the block dialect is kept as a model, and other code opens as code alone from its address. "Written as code" lists the programs of [`examples`](../examples), which open the same way.
- **From a link:** a model a link carries opens unsaved, and "Save to My models" keeps it.

A saved model opens at `#/mine/<id>`, and the address adds the state shown after it (`#/mine/<id>/3.<payload>`). Every edit of a saved model is saved as it is made. That address opens in this browser alone, so every copy of the link gives the `#/run/` form, which carries the whole model.

Each model is one entry in local storage, `motes-my-model:<id>`. The document in it is checked when it is read, and one written by an older version of the format is migrated. An entry that cannot be read is listed with the reason until it is deleted, and what was saved can be downloaded as a file. Where the browser refuses to save, the page says why.

## The workbench

The workbench has these parts:

- **Activity bar:** opens the side panel's views (the models, the open model, the worked experiments, settings and help) and toggles the model's source.
- **Main area:** on a model page the world runs on the stage, drawn as large as the area allows while keeping its shape. The run controls sit above it: play, step back and forward, back to tick 0, the tick scrubber, the speed, the seed and the link.
- **Side panel:** its model view is the `left` dock, which holds the panels docked there as tabs: `parameters`, `layers` and `inspector` until they are moved.
- **Bottom panel:** the `bottom` dock, which holds the `plots` and `table` panels until they are moved, and the `events` tab, which stays.
- **Status bar:** shows the run state, the model, its tick, seed and engine version. A window too narrow for all of them leaves out whole items, the engine version first, and draws the offline state as its icon, whose words are still read out. It holds the bottom panel's toggle, the colour scheme toggle and the link copier.

An open model has six panels: `parameters`, `layers`, `inspector`, `plots`, `table` and `source`. The first three are:

- **`parameters`:** a filter and collapsible groups appear when there are many parameters. A parameter changed from its default is marked, and can be reset on its own or with "Reset defaults".
- **`layers`:** each layer is a card with its swatch, its count and its switch, and a colour bar with the range of its palette. A lattice of more than two dimensions gets its slice here, and topopolis models display **Segment navigator** for jumping segments (`0..1,799,999`), strands, cutaway modes, docks, and promoting a viewed segment to simulation focus.
- **`inspector`:** the cell under the pointer with every layer's value there, the world's tick, seed, kind of space with its sizes, segment count (for a topopolis) and digest (which can be copied), the metrics and the agents drawn. A selection can be dismissed, and a 3D view adds how it was rendered. With a cell of a block model picked, "Trace a rule" explains what a rule does there ([Tracing a rule](#tracing-a-rule)).

The gallery at `#/` filters its models by name or topic and by category. The `plots` tab draws a crosshair that reads out every series at the pointer, and its legend switches series on and off. The `table` tab exports its runs as CSV.

### Docking panels

Each panel docks in any of four places: the `left` (the side panel's model view), the `right` of the world, the `bottom` panel, or the `main` area as a tab beside the world. A first visit opens `parameters`, `layers` and `inspector` on the left, `plots` and `table` at the bottom and the source on the right (below the world in a window too narrow for it beside a usable stage). A dock shows its panels as tabs, one for each panel docked there, and holds none while it is empty.

A panel moves:

- **From its header:** the move button beside the tabs of the dock it is in lists the four docks.
- **By keyboard:** with a panel's tab focused, Alt+Shift with an arrow key sends it to the dock the arrow points at (Left, Right, Down for the bottom, Up for the main area); the focus stays on the panel.
- **From the command palette:** "Move Parameters to the bottom" and the like for every panel and dock, and "Show the plots" and the like to reveal a panel where it is. Settings has a select for each panel too.
- **Back to the first arrangement:** the "Reset the layout" command.

A moved panel keeps its state. The source keeps its edits and undo history, and the others show what the running model shows. Each dock resizes by its separator, by pointer or keyboard, and the right dock stops short of the least width the world keeps.

The layout is one entry in local storage, `motes-layout`, checked against a schema when it is read. An entry that is not a valid layout (edited by hand, truncated or from another version of the app) is discarded for the first-visit layout, and the events say so. It holds only what the user chose, so the defaults still follow the window. The share link's view state is separate and unaffected: the address holds the model's state, the layout stays on the device.

### The source panel

The Source panel is a panel like the others, so it docks in any of the four places. Its "Run model" button plays or stops the model. The program shows as blocks, as code, or as blocks and code side by side.

### Resizing and small screens

The docks resize by pointer or keyboard, and they collapse. A source panel too narrow for the toolbox and the blocks opens with the toolbox put away, and "Toolbox" brings it back. Their sizes, tabs and the panels' places are kept in local storage on the device.

Below Mantine's `sm` breakpoint the layout changes:

- The side panel becomes a drawer from the header.
- The bottom panel becomes a drawer from the bottom.
- The model page shows the world, the model's panels as tabs under it and the source one at a time; the docks do not apply, and the arrangement returns when the window widens.

Every route keeps its address format, so links made before the workbench still open.

## Editing a model as blocks or code

The Source panel shows a model's program and lets you edit it. Open it with "Source": in a wide window the button in the activity bar, on a phone the choice in the row under the run controls, and in either Ctrl+Shift+E. Every model opens its template document in [`src/models/documents`](../src/models/documents) as blocks, TypeScript and Python, a multi-tier atlas such as `heavens-river` as well: its tiers, couplings, signals and how its ring is drawn are blocks of the dialect.

The panel has these controls:

- **Blocks, TypeScript and Python:** the view switch. "Blocks" draws the program as blocks, "TypeScript" and "Python" as text in a code editor. A panel wide enough for several views shows a toggle for each and the views that are on sit side by side; a narrower one shows one view at a time. In both, the selected view is the raised one, and the others are flat on the track.
- **Split:** shows the blocks beside the code, which is the code view read most recently, the TypeScript before any was. Pressed once more it puts back what the first press changed: the view shown, the panels' widths and the panels it hid or moved. A phone, which shows one view at a time, has no such button. The command palette offers the source as blocks, as code and as both side by side.
- **Run model:** plays the model on the stage, as "Play" above the world does. It reads "Stop model" while the model plays, and is disabled after a failure until the model is built again, as "Play" is. An edit needs no button: the world is built again from tick 0 as soon as the edit is accepted.
- **Save to My models:** keeps the model, a model that fails as it runs included.

Where the panel is too narrow for two views, "Split" and the palette make the room with the first of these changes that gives enough:

1. Widening the panel into the world.
2. Hiding the side panel.
3. Moving the source to the main area, where it shows in turn with the world.
4. Moving it there with the side panel hidden too.

The hint of "Split" says which of them a press makes, and a toggle whose view does not fit asks before it makes one. In a window too narrow for two views however the panels are laid out, "Split" cannot be pressed and says why, and the palette shows the blocks with a message in the events.

Under each view is the first problem it marks, in words: the reason an edit is refused, the failure of the running model or an error of types, with its line in the code views. While one view holds an edit that is refused, the others say that they show the last accepted model.

The wheel scrolls the blocks as it does the code, sideways with `Shift` held, and zooms them with `Ctrl` or `Cmd` held. A new block takes a name the model does not use yet, and one that reads a constant, a parameter or a kind takes one the model has. The `+` and `−` on a block add and take away what it lists, as the parameters of a routine.

Blocks and code are two views of one document, the format of [`document.md`](document.md), so a change in either view prints back without losing the comments and spacing around it.

What is selected in one view is marked in the others. A caret in the TypeScript or the Python marks the lines of the same node of the document in the other language and outlines its block, and a selected block marks its lines in both. Each view scrolls to its mark, and the keyboard stays where the selection was made. While a view holds an edit that is refused, its text stands for no document, so nothing is marked from it or in it.

A model can still fail as it runs, as a rule that picks from an empty list does. The stage then stops and says which rule, setup, metric, coupling or generated field failed and why, and that the model is built again once its source, seed or a parameter changes. A model that cannot be built did not start, and the stage says which constant, space or layer is at fault: a size that a constant works out to a fraction is the fault of the constant, which is named. The world an earlier version left there stays, greyed, and is said to be of that version. The source marks that declaration and the step it failed at, in a routine the rule calls as well, and scrolls each view that is open to the mark. "Show in source" on the stage's message opens the source at the failure. The marks go once a world is built again. [How the failed step is found](source-reference.md#how-a-failed-step-is-found) says what each browser gives.

A block whose words and sockets would run wider than a phone's Source view breaks them onto further lines, and a long text in a block wraps between words, so the blocks' first screen reads whole at a readable scale in the narrowest panel. The breaks are drawing only: the program the blocks stand for is the same.

The blocks show as soon as those of the first screen are drawn, and the ones below follow while you read, with a count at the foot of the view until every block is there. Pressing in the blocks, typing or moving the focus there, "Find a block" and "Centre the blocks" draw what is left first, so an edit or a search always works on the whole program.

The Python of a block model can also run in the page. The "Run in Python" form takes a `Seed` and a number of `Ticks`, then runs the module in Pyodide on the motes engine. It reports the world's tick and the digest of its snapshot, which equal the registered model's for the same seed. An exception the module raises is marked on its line.

"Check in Python" ("Check" where the panel is narrow) compares that module with the stage. It runs the Python at the stage's seed and parameter values to the stage's tick. The form then says "Same world as the stage" with the tick and the digest of the snapshot both gave, or names the tick the two worlds part at: they are identical the tick before and differ there. The stage keeps its tick and goes on playing.

The result is of the seed, the values and the world it compared, so it goes once any of them changes, and stays while another pane is open. A model that has failed on the stage, or an edit that is refused, leaves nothing to compare, so the button is disabled until there is.

### Tracing a rule

"Trace a rule", in the `inspector` tab once a cell is picked, lists what one rule does in the next tick for the motes in that cell. Choose the `Rule`, of those that visit the cell's tier, and press "Trace the next tick". The steps are listed in the order the rule took them: each statement it came to, without the statements inside it, and each value its expressions gave, those of the routines it calls included. Each step is worded as the view of the source shows it: as its block while the blocks are open, and otherwise as its line of the code. A number or a word that shows its own value is left out.

Where the cell holds several motes the rule visits, `Mote` picks one. The rule stays chosen as you pick other cells, and the steps of the last cell are cleared.

The step chosen is marked in all three views of the source, as a selection is. A click chooses a step, and so do the arrow keys, `Home` and `End` once the list has the focus. "Show in source" opens the source at the step where it is hidden.

The stage stays where it is while a rule is traced. A tick that fails is traced up to the step it failed at. Where it failed at another cell, the message says which and whether the rule had reached the cell picked by then, and "Pick cell" goes there. [How a rule is traced](source-reference.md#how-a-rule-is-traced) describes the program that runs.

## Commands and shortcuts

The command palette opens with Ctrl+K, or Cmd+K on a Mac. It reaches every model, worked example and command. The commands include:

- Play, pause and step a running model.
- Copy the link.
- Switch the colour scheme.
- Show the program as `blocks`, `code` or `split`.
- Move a panel to another dock, open a panel's tab and reset the layout.

Press `?` to list the keyboard shortcuts:

| Shortcut        | Action                                                                          |
| --------------- | ------------------------------------------------------------------------------- |
| Ctrl+B          | Toggle the side panel                                                           |
| Ctrl+J          | Toggle the bottom panel                                                         |
| Ctrl+Shift+E    | Toggle the source                                                               |
| Ctrl+Shift+L    | Switch the colour scheme                                                        |
| Space           | Play or pause, on a model page                                                  |
| Arrow keys      | Step the model, on a model page                                                 |
| Shift+Arrow     | Move ten cells, or the crosshair, with the world focused                        |
| Enter           | Read out or open what the cursor or the crosshair is on, with the world focused |
| Alt+Shift+Arrow | Move the focused panel's tab to another dock                                    |

A `slider`, a field, a separator or the world keeps the arrow keys for itself while it has focus. Tab reaches every control in order.

A separator between two panes moves the way the arrow points: the arrow along its line (Left and Right for a vertical one, Up and Down for a horizontal one) moves the line by 16 px, so it grows the pane the line moves away from and shrinks the pane it moves towards. Page Up and Page Down grow and shrink the pane by 64 px, and Home and End take it to its least and greatest size.

A slider of an integer parameter counts in the parameter's own values: an arrow key steps it by 1, Page Up and Page Down by a tenth of its range (at least 1), Home and End go to its ends. A slider of a real parameter has a thousand steps along its range, which Page Up and Page Down take ten at a time.
