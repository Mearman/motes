# The model viewer

The viewer draws a model's space in the way that suits it. Each space offers a set of view modes, the first of which a model opens in; the mode switch offers the rest.

| Space                                   | Modes                                      |
| --------------------------------------- | ------------------------------------------ |
| A lattice of four or more axes          | `volume4d`, `volume3d`, `slice`            |
| A lattice of three axes                 | `volume3d`, `slice`                        |
| A geodesic sphere                       | `globe`, `slice` (the equirectangular map) |
| A lattice of one or two axes, a network | `slice`                                    |

`slice` is the flat picture of [`src/web/slice.ts`](../src/web/slice.ts): two chosen axes, with a slider for the position along every other axis. `volume3d` draws three chosen axes as a box of cells, the other axes held at a position each. `volume4d` is the same box with the first held axis offered as a slider that also plays through its positions. `globe` draws the sphere as one polygon per cell. Agents are drawn in every mode from the same agent layers, with the same switches: as marks in the box or on the globe, with a short line for a heading. In a box, as in a cut, an agent is shown when the cell it is in lies in the box.

## Turning and inspecting

Drag to turn, use the wheel or a pinch to zoom, or focus the picture and use the arrow keys to turn, plus and minus to zoom and Home to reset. Nothing turns on its own, so a preference for reduced motion needs nothing switched off. A box can be cut away along any of its drawn axes. Clicking a cell asks the worker for the cell, its coordinates and every layer's value there; clicking an agent reads out its layer and position. The `Viewer` component also passes each readout to an `onInspect` callback for an inspector panel.

The background, the box's edges and floor grid, the axis gizmo and the outline of agent marks take the theme's colours, read from its CSS variables, so they follow the colour scheme. Cells keep their palette colours in either scheme, so they match the legend and the slice; the globe is drawn without lighting for the same reason, and a box shades its faces by a fixed amount per side so it reads as a solid.

## How the box and the globe are drawn

Both are drawn with WebGL2, with no library. A box is drawn as instanced cubes over only the cells that are visible: a cell at the low end of its layer's range (a dead cell, empty ground) or with no value is left out, a cell at the high end is opaque, and cells between fade in with their value. The opaque cells are drawn first with depth writes, then the translucent ones blended over them. This keeps the work proportional to what is shown, which suits the sparse volumes of the life models, where a ray-marched volume texture would read every cell of the box for every pixel. A globe is one triangle fan per cell, built in [`src/web/globe.ts`](../src/web/globe.ts) from the engine's own centres and neighbour lists: each polygon's corners are the centroids of the triangles around its cell, computed identically for the three cells sharing each corner, so neighbouring polygons share their edges exactly and the polygons cover the sphere. The worker builds the mesh from the engine's geodesic sphere of the world's size and refuses one whose centres differ from the world's.

Moving the camera redraws without uploading anything: cell and agent data are uploaded when a frame changes, and the camera stays in the page rather than going to the worker. The picture reports the work of its last frame (draw calls, cells, agents and bytes uploaded) in a caption and in `data-` attributes the browser checks read. The pure parts (layouts, instances, clipping, picking, the camera, the polygons) are in [`src/web/volume.ts`](../src/web/volume.ts), [`src/web/camera.ts`](../src/web/camera.ts) and [`src/web/globe.ts`](../src/web/globe.ts), and are deterministic: they use the engine's correctly rounded functions.

A browser without WebGL2 shows the slice, with a notice saying why, and keeps the link's three-dimensional view so the link still opens in 3D elsewhere.

## In the link

The view's `g` key holds the three-dimensional view: `m` the mode, `d` the three drawn axes, `k` the clip plane (a drawn axis and the last position kept) when there is one, `c` the camera's yaw, pitch, distance and target as integers in thousandths (of a radian or a unit), and `n` its version. The position along every axis that is not drawn, the fourth axis included, is the slice's `f`. `g` is written only when the model is not drawn as the slice, so a slice's link is unchanged from earlier revisions, and a link without `g`, or whose `g` has another version, opens as the slice. The command line's `motes link` writes no `g`, so its links open as the slice.
