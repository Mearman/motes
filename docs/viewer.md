# The model viewer

> The viewer draws a model's space in the way that suits it: a `slice`, a box of cells, a `globe`, or the hierarchical `orbital` and `topopolis` views for multi-scale worlds. It is for people reading a running model in the app and for contributors changing how it is drawn.

Each space offers a set of view modes. A model opens in the first mode in the table, and the mode switch offers the rest.

A model of tiers has a space for each, and a layer is drawn on the space of its own tier: the tier its kind lives on. The mode switch, the axes, the inspector's readouts and its **Space** row are those of the layer shown. Choosing a layer whose space is of another kind, or has another number of axes, opens the view a link to that space opens with; between spaces alike in both, the view is kept and its coordinates are clamped. The `window` of a model's [`projection`](model-api.md#how-a-ring-is-drawn) and its `ring` are drawn as one space, the ring's segments.

| Space                                   | Modes                                               |
| --------------------------------------- | --------------------------------------------------- |
| A topopolis (a ring)                    | `orbital`, `topopolis`, `slice` (unwrapped 4-river) |
| The star system around a ring           | `orbital`, `slice` (a strip of its bodies)          |
| A lattice of four or more axes          | `volume4d`, `volume3d`, `slice`                     |
| A lattice of three axes                 | `volume3d`, `slice`                                 |
| A geodesic sphere                       | `globe`, `slice` (the equirectangular map)          |
| A lattice of one or two axes, a network | `slice`                                             |
| A hexagonal lattice                     | `slice` (its hexagons)                              |

A continuous space is drawn as the lattice of its bins, which are its cells: one of four or more dimensions offers `volume4d`, `volume3d` and `slice`, one of three `volume3d` and `slice`, and one of one or two dimensions the `slice`, never the `globe` of a sphere whatever its number of dimensions. The slice and the box choose their axes and hold every other axis at a bin, as on a lattice, and the link keeps the mode, the axes, the held bins and the camera. A free mote is drawn at its own coordinates in units of a bin, so the motes of one bin keep their places within it.

A hexagonal lattice is drawn as hexagons, corner up, where the engine places them: the cells of a row lie side by side, and each row lies half a cell to the right of the row above it, so a cell's six neighbours are at equal distances and the whole is a parallelogram ([`app/src/model/picture-shape.ts`](../app/src/model/picture-shape.ts)). A click picks the hexagon under it. A free mote is drawn where it is within its cell, the shorter way round a wrapped axis, with its heading as it is on the plane, and a stroke from one of its ends to the other, so the two pieces the engine splits a move across a seam into end on opposite edges of the picture. The slice of [`src/web`](../src/web/index.ts) itself stays the lattice's axial grid, `columns` values across and `rows` down, with the cell of axial coordinates (q, r) at column q and row r and its marks and strokes in those coordinates; the app takes them to the hexagons. The registered model `hex-trails` runs on one.

A parameter can change the space the view is drawn on: a model's number of dimensions, a size, a bin's side, or the cells of a planet or a network. When the rebuilt world has another number of axes, the view becomes the one a link to those parameters opens with (the first two axes through the middle of the others, and the space's preferred mode); when only the number of cells along an axis changes, the view keeps its axes and mode, and each held position is moved into its axis. The worker fits every view to the world it draws (`normaliseView` and `normaliseWorldView` of [`src/web`](../src/web/index.ts)), so a view made for the last build never stops the run. `e2e/parameter-shape.e2e.spec.ts` changes every such parameter of every model in the viewer and compares the rebuilt world's digest when it is built and after two steps with the one `motes digest` prints (`app/test/fixtures/cli/parameter-shape.json`, written by `node scripts/parameter-shape-digests.ts <motes binary>`).

The modes are:

- `slice` is the flat picture of [`src/web/slice.ts`](../src/web/slice.ts). It shows two chosen axes, with a slider for the position along every other axis, or an unwrapped four-river segment grid on a topopolis.
- `volume3d` draws three chosen axes as a box of cells, with the other axes held at one position each.
- `volume4d` is the same box. The first held axis is offered as a slider that also plays through its positions.
- `globe` draws the sphere as one polygon per cell.
- `orbital` draws the Eta Leporis star system, planets (including dead Quin and the mined orbital gap), light-speed relay signals, spin-transfer docks, and the 3-strand `(3, 2)` torus-knot megastructure; clicking along the torus knot jumps directly into `topopolis` at that segment.
- `topopolis` draws one 560-mile topopolis segment in 3D as a curved cylinder with `Exterior`, `Cutaway`, and `Interior` sections, showing its four counter-flowing braided rivers (`Arcadia`, `Utopia`, `Paradise`, `Nirvana`), hollow mountain end walls, iris diaphragms, central light baffle, axial stays, and projected interior agents.

Agents are drawn in every mode from the same `agentLayers`, with the same switches, each with the cell layers of its own tier. They appear as marks in the box, on the globe, or inside the curved topopolis cylinder, and among the bodies of the `orbital` view at the places their motes have in the star system, with a short line for a `heading` except in a ring's segments. The `orbital` view draws them over the bodies, so a mote on a body is seen. The motes of a ring and those of the window that simulates some of its segments in detail are both drawn in the ring's segments, the ring's own at the place in the segment's grid that their cells cover. A free kind that no layer of either sort draws has an agent layer of its own, named for the kind and in the first class no other agent layer has, so every mote of a world has a picture. In a box, as in a `slice`, an agent is shown when the cell it is in lies in the box.

A tier that holds a kind and has no cell layer is offered after the model's cell layers as its bare cells, those with agents first. They are named for the agents on them (`Cells under Walkers`), or for the tier when it has none and there are other pictures (`Cells of ground`), so every model that builds has a picture and every tier with patches or motes is in one. Bare cells take every mode of their space, are drawn empty under the agents and strokes, and can be clicked wherever an empty cell of a layer can; the inspector then names the cell and has no value to list. A star system around a ring that is drawn belongs to the ring's picture, whose orbital view shows its bodies and its agents, and is not offered apart. It is offered as bare cells of its own when it is not the first star system declared around its ring, since an orbital view shows one, or when it has agents and its ring has no layer of either sort.

A world's drawing, the strokes its motes made with their pens down, is drawn under the agents. On a `slice` each stroke is a line in its pen's class of the categorical palette and its pen's width, at least a CSS pixel, with the halo and outline agent marks have, so it stands apart from any patch palette in either colour scheme; on three or more axes only the strokes whose midpoint lies in a cell of the slice are drawn, as an agent is, and a sphere's map draws a stroke across its edge from both sides. On a continuous space a stroke is drawn over its bins at its own coordinates and width in units of a bin, as a mote is placed, and on a network's strip a stroke joins the cells of the two nodes it links. In a box and on a globe a stroke is a line one pixel wide in its colour, since WebGL draws no wider line. A move across a wrapped edge is drawn as the two strokes the engine splits it into, one at each edge. Strokes are drawn with the layers of the tier they were made on. The unwrapped slice of a ring's segment shows the strokes of the ring and those of the window that simulates the segment, each scaled from its own tier's cells, taken the shorter way round and cut where it leaves the segment or crosses the seam around it. The `topopolis` and `orbital` views draw no strokes. The overlay's text alternative counts the strokes shown and the strokes the tier holds.

On multi-scale topopolis models (`heavens-river`), the `layers` tab also mounts **Segment navigator**. It jumps to any segment `0..1,799,999`, switches strands (`1–3`) or cutaway modes, and jumps between focus and spin-transfer docks. It shows the climate and day-night state the model gives for the segment. Reading them changes nothing in the simulation. **Simulate this segment** promotes the viewed segment into the parameter the model says chooses the focus, and is absent when it names none. A registered model's world and one built from its document give the same views, through [`projection`](model-api.md#how-a-ring-is-drawn), so an edited model keeps its pictures.

## Turning and inspecting

Drag to turn, and use the wheel or a pinch to zoom. You can also focus the picture and use these keys:

- `ArrowLeft`, `ArrowRight`, `ArrowUp` and `ArrowDown` turn the view.
- `+` and `-` zoom.
- `Home` resets the view.

Nothing turns on its own, so the `prefers-reduced-motion` setting needs nothing switched off. A box can be cut away along any of its drawn axes.

Clicking a cell (or an orbital body), or [picking it from the keyboard](app.md#what-the-viewer-shows), asks the worker for its readout. Looking never changes the run, and neither does [tracing a rule](app.md#tracing-a-rule) in the cell: the world, its snapshot and its random numbers stay as they were. The readout appears in the `inspector` tab of the side panel and with the world: under a slice's picture, over the corner of a box, a globe, the orbital view or the topopolis, and under those too on a narrow screen, where it would hide the drawing.

The background, the box's edges and floor grid, the axis gizmo and the outline of agent marks take the theme's colours. They are read from its CSS variables in [`app/src/theme/theme.ts`](../app/src/theme/theme.ts), so they follow the colour scheme.

Cells keep their palette colours in either scheme, so they match the legend and the `slice`. A layer in the water palette is drawn over the model's terrain layer, on the slice and on the globe, so the shape the water runs over is seen: where there is no water the terrain shows alone, and the deeper it is the less of the terrain shows through. The `globe` and `topopolis` surfaces are drawn without lighting for the same reason. A box shades its faces by a fixed amount per side so it reads as a solid.

## How the box, globe, orbital, and topopolis scenes are drawn

All are drawn with WebGL2, with no library.

A box is drawn as instanced cubes over only the cells that are visible:

- A cell at the low end of its layer's range (a dead cell in `life-cubic`, empty ground) or with no value is left out.
- A cell at the high end is opaque.
- Cells between fade in with their value.

The opaque cells are drawn first with depth writes. The translucent ones are blended over them. The work stays proportional to what is shown. This suits the sparse volumes of the `life-cubic` and `life-hypercubic` models, where a ray-marched volume texture would read every cell of the box for every pixel.

A globe is one triangle fan per cell, built in [`src/web/globe.ts`](../src/web/globe.ts) from the engine's own centres and neighbour lists. Each polygon's corners are the centroids of the triangles around its cell. The three cells sharing a corner compute it identically, so neighbouring polygons share their edges exactly and the polygons cover the sphere. The worker builds the mesh from `createGeodesicSphere` at the world's size. It refuses a sphere whose centres differ from the world's.

Orbital and topopolis scenes are built purely in [`src/web/orbital.ts`](../src/web/orbital.ts) and [`src/web/topopolis.ts`](../src/web/topopolis.ts) from read-only `orbitalFrame()` and `segmentFrame(segment, field, kind)` projections without eagerly materialising the `1,800,000` sparse segments.

Moving the camera redraws without uploading anything. Cell and agent data are uploaded to the GPU when a frame changes. The camera stays in the page rather than going to the Web Worker.

The picture reports the work of its last frame in a caption and in `data-` attributes that the browser checks read. The figures are draw calls, cells, agents and bytes uploaded.

The pure parts are deterministic, because they use the engine's correctly rounded functions (`sin`, `cos`, `log` and the rest of `@mearman/motes-wasm`). They live in [`src/web/volume.ts`](../src/web/volume.ts), [`src/web/camera.ts`](../src/web/camera.ts), [`src/web/globe.ts`](../src/web/globe.ts), [`src/web/orbital.ts`](../src/web/orbital.ts), and [`src/web/topopolis.ts`](../src/web/topopolis.ts).

A browser without WebGL2 shows the slice (or the unwrapped 4-river slice on topopolis models), with a notice saying why. It keeps the link's three-dimensional view, so the link still opens in 3D elsewhere.

## In the link

The view's `g` key holds the three-dimensional view (`WORLD_VIEW_VERSION = 2`), and topopolis views may also store `s` (the viewed segment index) and `u` (the cutaway mode) on `v`:

| Key | Holds                                                                                           |
| --- | ----------------------------------------------------------------------------------------------- |
| `m` | The mode (`orbital`, `topopolis`, `volume3d`, `volume4d`, `globe`, `slice`).                    |
| `d` | The three drawn axes.                                                                           |
| `k` | The clip plane, a drawn axis and the last position kept, when there is one.                     |
| `c` | The camera's yaw, pitch, distance and target, as integers in thousandths of a radian or a unit. |
| `n` | The version of the 3D view format (`2`).                                                        |
| `s` | Viewed topopolis segment index (`0..1,799,999`) when set on `v`.                                |
| `u` | Cutaway mode (`exterior`, `cutaway`, `interior`) when set on `v`.                               |

The position along every axis that is not drawn, the fourth axis included, is the slice's `f`.

`g` is written for every model that offers more than the slice, with the mode `slice` when that is what is drawn, so a link reopens what was shown. A model with nothing but the slice has a link without `g`. A link without `g`, or whose `g` has another version, names no way to draw the model and opens as the model's own address does: a sphere as the globe, a lattice of three axes as a box. One that names a segment of a ring (`s`), or a plane of a lattice other than the one a slice opens with, opens as that slice. The command line's `motes link` writes no `g` (it uses `ENGINE_MAJOR_VERSION = 3`), and encodes `s` / `u` on `v` when requested.
