# The model viewer

> The viewer draws a model's space in the way that suits it: a `slice`, a box of cells or a `globe`. It is for people reading a running model in the app and for contributors changing how it is drawn.

Each space offers a set of view modes. A model opens in the first mode in the table, and the mode switch offers the rest.

| Space                                   | Modes                                      |
| --------------------------------------- | ------------------------------------------ |
| A lattice of four or more axes          | `volume4d`, `volume3d`, `slice`            |
| A lattice of three axes                 | `volume3d`, `slice`                        |
| A geodesic sphere                       | `globe`, `slice` (the equirectangular map) |
| A lattice of one or two axes, a network | `slice`                                    |

The modes are:

- `slice` is the flat picture of [`src/web/slice.ts`](../src/web/slice.ts). It shows two chosen axes, with a slider for the position along every other axis.
- `volume3d` draws three chosen axes as a box of cells, with the other axes held at one position each.
- `volume4d` is the same box. The first held axis is offered as a slider that also plays through its positions.
- `globe` draws the sphere as one polygon per cell.

Agents are drawn in every mode from the same `agentLayers`, with the same switches. They appear as marks in the box or on the globe, with a short line for a `heading`. In a box, as in a `slice`, an agent is shown when the cell it is in lies in the box.

## Turning and inspecting

Drag to turn, and use the wheel or a pinch to zoom. You can also focus the picture and use these keys:

- `ArrowLeft`, `ArrowRight`, `ArrowUp` and `ArrowDown` turn the view.
- `+` and `-` zoom.
- `Home` resets the view.

Nothing turns on its own, so the `prefers-reduced-motion` setting needs nothing switched off. A box can be cut away along any of its drawn axes.

Clicking a cell asks the worker for the cell, its coordinates and every layer's value there. Clicking an agent reads out its layer and position. The readout appears in the `inspector` tab of the side panel.

The background, the box's edges and floor grid, the axis gizmo and the outline of agent marks take the theme's colours. They are read from its CSS variables in [`app/src/theme/theme.ts`](../app/src/theme/theme.ts), so they follow the colour scheme.

Cells keep their palette colours in either scheme, so they match the legend and the `slice`. The `globe` is drawn without lighting for the same reason. A box shades its faces by a fixed amount per side so it reads as a solid.

## How the box and the globe are drawn

Both are drawn with WebGL2, with no library.

A box is drawn as instanced cubes over only the cells that are visible:

- A cell at the low end of its layer's range (a dead cell in `life-cubic`, empty ground) or with no value is left out.
- A cell at the high end is opaque.
- Cells between fade in with their value.

The opaque cells are drawn first with depth writes. The translucent ones are blended over them. The work stays proportional to what is shown. This suits the sparse volumes of the `life-cubic` and `life-hypercubic` models, where a ray-marched volume texture would read every cell of the box for every pixel.

A globe is one triangle fan per cell, built in [`src/web/globe.ts`](../src/web/globe.ts) from the engine's own centres and neighbour lists. Each polygon's corners are the centroids of the triangles around its cell. The three cells sharing a corner compute it identically, so neighbouring polygons share their edges exactly and the polygons cover the sphere. The worker builds the mesh from `createGeodesicSphere` at the world's size. It refuses a sphere whose centres differ from the world's.

Moving the camera redraws without uploading anything. Cell and agent data are uploaded to the GPU when a frame changes. The camera stays in the page rather than going to the Web Worker.

The picture reports the work of its last frame in a caption and in `data-` attributes that the browser checks read. The figures are draw calls, cells, agents and bytes uploaded.

The pure parts are deterministic, because they use the engine's correctly rounded functions (`sin`, `cos` and the rest of `@mearman/motes-wasm`). They are the layouts, instances, clipping, picking, the camera and the polygons. They live in [`src/web/volume.ts`](../src/web/volume.ts), [`src/web/camera.ts`](../src/web/camera.ts) and [`src/web/globe.ts`](../src/web/globe.ts).

A browser without WebGL2 shows the slice, with a notice saying why. It keeps the link's three-dimensional view, so the link still opens in 3D elsewhere.

## In the link

The view's `g` key holds the three-dimensional view. Its fields are these keys:

| Key | Holds                                                                                           |
| --- | ----------------------------------------------------------------------------------------------- |
| `m` | The mode.                                                                                       |
| `d` | The three drawn axes.                                                                           |
| `k` | The clip plane, a drawn axis and the last position kept, when there is one.                     |
| `c` | The camera's yaw, pitch, distance and target, as integers in thousandths of a radian or a unit. |
| `n` | The version of the format.                                                                      |

The position along every axis that is not drawn, the fourth axis included, is the slice's `f`.

`g` is written only when the model is not drawn as the slice, so a slice's link is unchanged from earlier revisions. A link without `g`, or whose `g` has another version, opens as the slice. The command line's `motes link` writes no `g`, so its links open as the slice.
