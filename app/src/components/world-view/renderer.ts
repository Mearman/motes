import {
  boxPlacement,
  BYTES_PER_INSTANCE,
  eyeOf,
  project,
  viewProjection,
} from "@mearman/motes/web";
import type {
  AgentMarks,
  GlobeMesh,
  LayerInfo,
  Matrix4,
  OrbitCamera,
  OrbitalScene,
  StrokeMarks,
  TopopolisMesh,
  Vector3,
  VolumeInstances,
} from "@mearman/motes/web";
import type { SchemeColours } from "./scheme-colours.ts";
import { layerPixels } from "../../model/layer-pixels.ts";
import { pushLine, pushStrokeLines, rgbaBytes } from "./scene-lines.ts";
import type { Lines } from "./scene-lines.ts";
import {
  CUBE_FRAGMENT,
  CUBE_VERTEX,
  GLOBE_FRAGMENT,
  GLOBE_VERTEX,
  LINE_FRAGMENT,
  LINE_VERTEX,
  POINT_FRAGMENT,
  POINT_VERTEX,
  program,
  uniform,
} from "./shaders.ts";

/**
 * The work one drawn frame did, counted rather than timed: what a test bounds and the debug readout shows.
 */
export interface RenderWork {
  /** Draw calls issued. */
  readonly drawCalls: number;
  /** Cells drawn: cube instances of a box, polygons of a globe or topopolis, bodies of orbital view. */
  readonly cells: number;
  /** Agent marks drawn. */
  readonly agents: number;
  /** Bytes uploaded to the GPU for this frame; zero when only the camera moved. */
  readonly bytesUploaded: number;
}

/** What the scene shows: a box of cells, a globe, an orbital overview, or a topopolis segment. */
export type SceneCells =
  | {
      readonly kind: "box";
      readonly size: readonly [number, number, number];
      readonly instances: VolumeInstances;
    }
  | {
      readonly kind: "globe";
      readonly mesh: GlobeMesh;
      readonly values: Float32Array;
      /** The values of the layer beneath, for a layer drawn over another. */
      readonly ground: Float32Array | undefined;
      readonly layer: LayerInfo;
    }
  | {
      readonly kind: "orbital";
      readonly scene: OrbitalScene;
    }
  | {
      readonly kind: "topopolis";
      readonly mesh: TopopolisMesh;
      readonly values: Float32Array;
      readonly layer: LayerInfo;
    };

/** The agent marks and the world's drawing in scene placement: box coordinates for a box, unit-sphere points for a globe. */
export interface SceneAgents {
  readonly marks: readonly AgentMarks[];
  /** The strokes, drawn as lines one pixel wide in their colours, since WebGL draws no wider line. */
  readonly strokes: StrokeMarks;
}

/** Labels of the gizmo's three axes, and where each lands on the canvas, in CSS pixels from the top left. */
export interface GizmoLabel {
  readonly text: string;
  readonly x: number;
  readonly y: number;
}

/** A renderer bound to one canvas. */
export interface SceneRenderer {
  /**
   * Replaces the cells drawn, uploading their data.
   * @param cells - The box or globe, or `undefined` for none.
   */
  readonly setCells: (cells: SceneCells | undefined) => void;
  /**
   * Replaces the agent marks drawn, uploading them.
   * @param agents - The marks.
   */
  readonly setAgents: (agents: SceneAgents) => void;
  /**
   * Draws a frame.
   * @param camera - The camera.
   * @param colours - The scheme's colours.
   * @returns The frame's work and the gizmo's labels.
   */
  readonly draw: (
    camera: OrbitCamera,
    colours: SchemeColours,
  ) => { readonly work: RenderWork; readonly labels: readonly GizmoLabel[] };
  /** Frees every GPU resource. */
  readonly dispose: () => void;
}

/** Unit cube triangles: per vertex a corner in [0, 1] and a face shade, so the faces read as a solid without lighting. */
const CUBE_FACES: readonly { readonly corners: readonly number[]; readonly shade: number }[] = [
  { corners: [0, 1, 0, 0, 1, 1, 1, 1, 1, 1, 1, 0], shade: 1 },
  { corners: [0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1], shade: 0.86 },
  { corners: [1, 0, 0, 0, 0, 0, 0, 1, 0, 1, 1, 0], shade: 0.86 },
  { corners: [1, 0, 1, 1, 0, 0, 1, 1, 0, 1, 1, 1], shade: 0.72 },
  { corners: [0, 0, 0, 0, 0, 1, 0, 1, 1, 0, 1, 0], shade: 0.72 },
  { corners: [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1], shade: 0.58 },
];
/** The fourth corner of a face, the last in each face's list. */
const LAST_CORNER = 3;
/** The two triangles of a face, as indices of its four corners. */
const QUAD = [0, 1, 2, 0, 2, LAST_CORNER];
const XYZ = 3;
const CUBE_FLOATS = XYZ + 1;
const CUBE_VERTICES = CUBE_FACES.length * QUAD.length;

/** The share of a cell's side its cube fills, so neighbouring cubes read as separate cells. */
const CUBE_GAP = 0.9;
/** Depth cue: the fog starts at the box's near side and reaches this share of the background at its far side. */
const FOG_STRENGTH = 0.55;
const FOG_HALF_DEPTH = 0.75;
/** How strongly the globe darkens the rim of each cell. */
const GLOBE_OUTLINE = 0.18;
/** The widest row of the globe's colour texture. */
const TEXTURE_ROW = 1024;
const CHANNELS = 4;
const OPAQUE = 255;
/** An agent mark's diameter in CSS pixels at mid size. */
const POINT_PIXELS = 7;
/** The heading line's length, in box cells or a fraction of the globe's radius. */
const HEADING_BOX_CELLS = 0.9;
const HEADING_GLOBE = 0.05;
/** Marks on the globe float just above its surface, so the cells do not hide them. */
const GLOBE_LIFT = 1.006;
/** The gizmo: a corner viewport of this many CSS pixels, its camera at this distance. */
const GIZMO_PIXELS = 84;
const GIZMO_DISTANCE = 3.4;
const GIZMO_INSET = 8;
const GIZMO_LABEL_REACH = 1.28;
const HALF = 0.5;
const BYTES_PER_FLOAT = 4;
const BOX_CORNERS = 8;
/** The bit of a box corner's index that selects its far side along each axis. */
const CORNER_BITS = Array.from({ length: XYZ }, (_, axis) => 1 << axis);
/** Where the red and green bytes sit in a packed 0xRRGGBB colour. */
const RED_SHIFT = 16;
const GREEN_SHIFT = 8;
/** The floor grid has at most this many squares along a side, so a large box's grid stays faint. */
const GRID_SQUARES = 16;
/** The floor grid's opacity over the stage. */
const GRID_ALPHA = 0.35;

/** Where each kind of attribute lives in a program, matching the shaders' `layout(location)`. */
const LOCATION = { first: 0, fourth: 3, second: 1, third: 2 } as const;

/** A buffer read as one vertex attribute. */
interface AttributeSource {
  readonly buffer: WebGLBuffer;
  readonly size: number;
  readonly type: number;
  readonly normalised: boolean;
}

function cubeVertices(): Float32Array {
  const data: number[] = [];
  for (const face of CUBE_FACES) {
    for (const corner of QUAD) {
      const start = corner * XYZ;
      data.push(...face.corners.slice(start, start + XYZ), face.shade);
    }
  }

  return Float32Array.from(data);
}

/** A pair of GPU buffers holding lines: positions and colours. */
interface LineBuffers {
  readonly positions: WebGLBuffer;
  readonly colours: WebGLBuffer;
}

/** A set of GPU buffers holding points: positions, colours, sizes. */
interface PointBuffers {
  readonly positions: WebGLBuffer;
  readonly colours: WebGLBuffer;
  readonly sizes: WebGLBuffer;
}

function boxEdges(lines: Lines, low: Vector3, high: Vector3, colour: readonly number[]): void {
  const corner = (index: number): Vector3 => [
    (index & (CORNER_BITS[0] ?? 0)) === 0 ? low[0] : high[0],
    (index & (CORNER_BITS[1] ?? 0)) === 0 ? low[1] : high[1],
    (index & (CORNER_BITS[2] ?? 0)) === 0 ? low[2] : high[2],
  ];
  for (let index = 0; index < BOX_CORNERS; index++) {
    for (const bit of CORNER_BITS) {
      if ((index & bit) === 0) {
        pushLine(lines, corner(index), corner(index | bit), colour);
      }
    }
  }
}

/**
 * Whether this browser can draw the three-dimensional views.
 * @returns Whether a canvas gives a WebGL2 context.
 */
export function supportsWebGL2(): boolean {
  return document.createElement("canvas").getContext("webgl2") !== null;
}

/**
 * The WebGL2 context of a canvas.
 * @param canvas - The canvas.
 * @returns The context, antialiased with premultiplied alpha.
 * @throws Error when the browser gives none.
 */
function webgl2(canvas: HTMLCanvasElement): WebGL2RenderingContext {
  const context = canvas.getContext("webgl2", { antialias: true, premultipliedAlpha: true });
  if (context === null) {
    throw new Error("this browser has no WebGL2");
  }

  return context;
}

/**
 * Creates a renderer drawing into a canvas.
 * @param canvas - The canvas, sized by its owner in device pixels.
 * @returns The renderer.
 * @throws Error when the canvas has no WebGL2 context or a shader fails to build.
 */
export function createSceneRenderer(canvas: HTMLCanvasElement): SceneRenderer {
  const gl = webgl2(canvas);
  const cubes = program(gl, CUBE_VERTEX, CUBE_FRAGMENT);
  const globe = program(gl, GLOBE_VERTEX, GLOBE_FRAGMENT);
  const lines = program(gl, LINE_VERTEX, LINE_FRAGMENT);
  const points = program(gl, POINT_VERTEX, POINT_FRAGMENT);
  const buffers: WebGLBuffer[] = [];
  const makeBuffer = (): WebGLBuffer => {
    const buffer = gl.createBuffer();
    buffers.push(buffer);

    return buffer;
  };
  const cubeShape = makeBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, cubeShape);
  gl.bufferData(gl.ARRAY_BUFFER, cubeVertices(), gl.STATIC_DRAW);
  const instanceOffsets = makeBuffer();
  const instanceColours = makeBuffer();
  const globePositions = makeBuffer();
  const globeCells = makeBuffer();
  const globeRims = makeBuffer();
  const linePositions = makeBuffer();
  const lineColours = makeBuffer();
  const pointPositions = makeBuffer();
  const pointColours = makeBuffer();
  const pointSizes = makeBuffer();
  const orbitalLinePositions = makeBuffer();
  const orbitalLineColours = makeBuffer();
  const orbitalPointPositions = makeBuffer();
  const orbitalPointColours = makeBuffer();
  const orbitalPointSizes = makeBuffer();
  const structureLinePositions = makeBuffer();
  const structureLineColours = makeBuffer();
  const gizmoPositions = makeBuffer();
  const gizmoColours = makeBuffer();
  const colourTexture = gl.createTexture();
  const vao = gl.createVertexArray();

  let cells: SceneCells | undefined;
  let agentMarks: readonly AgentMarks[] = [];
  let pendingBytes = 0;
  let agentCount = 0;
  let orbitalLineVertices = 0;
  let orbitalPointCount = 0;
  let structureLineVertices = 0;
  let headings: Lines = { colours: [], positions: [] };
  /** What the uploaded line buffers were built from; they are rebuilt only when it changes, so a frame that only moves the camera uploads nothing. */
  let linesKey = "";
  let lineVertices = 0;
  let gizmoKey = "";
  let linesVersion = 0;

  function uploadColourTexture(
    values: Float32Array,
    layer: LayerInfo,
    ground?: Float32Array,
  ): void {
    const pixels = layerPixels({ ground, layer, values });
    const width = Math.min(TEXTURE_ROW, Math.max(1, values.length));
    const rows = Math.max(1, Math.ceil(values.length / width));
    const texels = new Uint8Array(width * rows * CHANNELS);
    texels.set(pixels.subarray(0, texels.length));
    gl.bindTexture(gl.TEXTURE_2D, colourTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, texels);
    pendingBytes += texels.byteLength;
  }

  function setCells(next: SceneCells | undefined): void {
    cells = next;
    linesVersion += 1;
    if (next === undefined) {
      return;
    }
    if (next.kind === "box") {
      gl.bindBuffer(gl.ARRAY_BUFFER, instanceOffsets);
      gl.bufferData(gl.ARRAY_BUFFER, next.instances.offsets, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, instanceColours);
      gl.bufferData(gl.ARRAY_BUFFER, next.instances.colours, gl.DYNAMIC_DRAW);
      pendingBytes += next.instances.count * BYTES_PER_INSTANCE;

      return;
    }
    if (next.kind === "orbital") {
      const {
        bodyColours,
        bodyPositions,
        bodySizes,
        knotColours,
        knotPositions,
        orbitColours,
        orbitPositions,
        signalColours,
        signalPositions,
      } = next.scene;
      const linePos = new Float32Array(
        orbitPositions.length + knotPositions.length + signalPositions.length,
      );
      linePos.set(orbitPositions, 0);
      linePos.set(knotPositions, orbitPositions.length);
      linePos.set(signalPositions, orbitPositions.length + knotPositions.length);
      const lineCol = new Uint8Array(
        orbitColours.length + knotColours.length + signalColours.length,
      );
      lineCol.set(orbitColours, 0);
      lineCol.set(knotColours, orbitColours.length);
      lineCol.set(signalColours, orbitColours.length + knotColours.length);
      gl.bindBuffer(gl.ARRAY_BUFFER, orbitalLinePositions);
      gl.bufferData(gl.ARRAY_BUFFER, linePos, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, orbitalLineColours);
      gl.bufferData(gl.ARRAY_BUFFER, lineCol, gl.DYNAMIC_DRAW);
      orbitalLineVertices = linePos.length / XYZ;
      gl.bindBuffer(gl.ARRAY_BUFFER, orbitalPointPositions);
      gl.bufferData(gl.ARRAY_BUFFER, bodyPositions, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, orbitalPointColours);
      gl.bufferData(gl.ARRAY_BUFFER, bodyColours, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, orbitalPointSizes);
      gl.bufferData(gl.ARRAY_BUFFER, bodySizes, gl.DYNAMIC_DRAW);
      orbitalPointCount = bodySizes.length;
      pendingBytes +=
        linePos.byteLength +
        lineCol.byteLength +
        bodyPositions.byteLength +
        bodyColours.byteLength +
        bodySizes.byteLength;

      return;
    }
    if (next.kind === "topopolis") {
      const { mesh } = next;
      gl.bindBuffer(gl.ARRAY_BUFFER, globePositions);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, globeCells);
      gl.bufferData(gl.ARRAY_BUFFER, Float32Array.from(mesh.cells), gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, globeRims);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.rims, gl.STATIC_DRAW);
      pendingBytes += mesh.positions.byteLength + mesh.cells.byteLength + mesh.rims.byteLength;
      uploadColourTexture(next.values, next.layer);
      gl.bindBuffer(gl.ARRAY_BUFFER, structureLinePositions);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.structurePositions, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, structureLineColours);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.structureColours, gl.DYNAMIC_DRAW);
      structureLineVertices = mesh.structurePositions.length / XYZ;
      pendingBytes += mesh.structurePositions.byteLength + mesh.structureColours.byteLength;

      return;
    }
    const { mesh } = next;
    const vertexCount = mesh.cells.length;
    gl.bindBuffer(gl.ARRAY_BUFFER, globePositions);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, globeCells);
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.from(mesh.cells), gl.STATIC_DRAW);
    // The first vertex of each fan triangle is the cell's centre, the other two its rim.
    const rims = new Float32Array(vertexCount).map((_, index) => (index % XYZ === 0 ? 0 : 1));
    gl.bindBuffer(gl.ARRAY_BUFFER, globeRims);
    gl.bufferData(gl.ARRAY_BUFFER, rims, gl.STATIC_DRAW);
    uploadColourTexture(next.values, next.layer, next.ground);
  }

  function scenePoint(marks: AgentMarks, index: number): Vector3 {
    return sceneAt(marks.x[index] ?? 0, marks.y[index] ?? 0, marks.z[index] ?? 0);
  }

  /**
   * Where a point of a frame's box or globe lands in the scene.
   * @param x - Its first coordinate.
   * @param y - Its second coordinate.
   * @param z - Its depth.
   * @returns The scene point.
   */
  function sceneAt(x: number, y: number, z: number): Vector3 {
    if (cells?.kind === "box") {
      const { corner, unit } = boxPlacement(cells.size);

      return [corner[0] + x * unit, corner[1] + y * unit, corner[2] + z * unit];
    }
    if (cells?.kind === "orbital" || cells?.kind === "topopolis") {
      return [x, y, z];
    }

    return [x * GLOBE_LIFT, y * GLOBE_LIFT, z * GLOBE_LIFT];
  }

  function setAgents(next: SceneAgents): void {
    agentMarks = next.marks;
    linesVersion += 1;
    const positions: number[] = [];
    const colours: number[] = [];
    const sizes: number[] = [];
    headings = { colours: [], positions: [] };
    const reach =
      cells?.kind === "box" ? HEADING_BOX_CELLS * boxPlacement(cells.size).unit : HEADING_GLOBE;
    for (const marks of agentMarks) {
      for (let index = 0; index < marks.x.length; index++) {
        const point = scenePoint(marks, index);
        const packed = marks.colour[index] ?? 0;
        // A packed 0xRRGGBB colour, unpacked byte by byte.
        const rgb: Vector3 = [
          (packed >> RED_SHIFT) & OPAQUE,
          (packed >> GREEN_SHIFT) & OPAQUE,
          packed & OPAQUE,
        ];
        positions.push(...point);
        colours.push(...rgbaBytes(rgb, OPAQUE));
        sizes.push(marks.size[index] ?? HALF);
        if (marks.dz.length > 0) {
          const direction: Vector3 = [
            marks.dx[index] ?? 0,
            marks.dy[index] ?? 0,
            marks.dz[index] ?? 0,
          ];
          pushLine(
            headings,
            point,
            [
              point[0] + direction[0] * reach,
              point[1] + direction[1] * reach,
              point[2] + direction[2] * reach,
            ],
            rgbaBytes(rgb, OPAQUE),
          );
        }
      }
    }
    pushStrokeLines(headings, next.strokes, sceneAt);
    agentCount = sizes.length;
    gl.bindBuffer(gl.ARRAY_BUFFER, pointPositions);
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.from(positions), gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, pointColours);
    gl.bufferData(gl.ARRAY_BUFFER, Uint8Array.from(colours), gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, pointSizes);
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.from(sizes), gl.DYNAMIC_DRAW);
    pendingBytes +=
      positions.length * BYTES_PER_FLOAT + colours.length + sizes.length * BYTES_PER_FLOAT;
  }

  function attribute(
    location: number,
    source: AttributeSource,
    instanced: Readonly<{ divisor: number; offset: number }>,
  ): void {
    gl.bindBuffer(gl.ARRAY_BUFFER, source.buffer);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(
      location,
      source.size,
      source.type,
      source.normalised,
      0,
      instanced.offset,
    );
    gl.vertexAttribDivisor(location, instanced.divisor);
  }

  const PER_VERTEX = { divisor: 0, offset: 0 };

  /**
   * Uploads lines into a pair of buffers.
   * @param target - The position and colour buffers.
   * @param data - The lines.
   * @returns The number of vertices uploaded.
   */
  function uploadLines(target: LineBuffers, data: Readonly<Lines>): number {
    const positions = Float32Array.from(data.positions);
    const colours = Uint8Array.from(data.colours);
    gl.bindBuffer(gl.ARRAY_BUFFER, target.positions);
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, target.colours);
    gl.bufferData(gl.ARRAY_BUFFER, colours, gl.DYNAMIC_DRAW);
    pendingBytes += positions.byteLength + colours.byteLength;

    return positions.length / XYZ;
  }

  function drawLines(matrix: Matrix4, source: LineBuffers, vertices: number): number {
    if (vertices === 0) {
      return 0;
    }
    gl.useProgram(lines.program);
    gl.uniformMatrix4fv(uniform(gl, lines, "uViewProjection"), false, matrix);
    // Lines blend, so the floor grid's faint colour lets the stage show through.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    attribute(
      LOCATION.first,
      { buffer: source.positions, normalised: false, size: XYZ, type: gl.FLOAT },
      PER_VERTEX,
    );
    attribute(
      LOCATION.second,
      { buffer: source.colours, normalised: true, size: CHANNELS, type: gl.UNSIGNED_BYTE },
      PER_VERTEX,
    );
    gl.drawArrays(gl.LINES, 0, vertices);
    gl.disable(gl.BLEND);
    resetAttributes();

    return 1;
  }

  function resetAttributes(): void {
    for (const location of Object.values(LOCATION)) {
      gl.disableVertexAttribArray(location);
      gl.vertexAttribDivisor(location, 0);
    }
  }

  function drawBox(
    matrix: Matrix4,
    camera: OrbitCamera,
    colours: SchemeColours,
    box: Extract<SceneCells, { readonly kind: "box" }>,
  ): number {
    const { corner, unit } = boxPlacement(box.size);
    const { count, opaque } = box.instances;
    if (count === 0) {
      return 0;
    }
    gl.useProgram(cubes.program);
    gl.uniformMatrix4fv(uniform(gl, cubes, "uViewProjection"), false, matrix);
    gl.uniform3fv(uniform(gl, cubes, "uCorner"), corner);
    gl.uniform1f(uniform(gl, cubes, "uUnit"), unit);
    gl.uniform1f(uniform(gl, cubes, "uGap"), CUBE_GAP);
    gl.uniform3fv(uniform(gl, cubes, "uEye"), eyeOf(camera));
    gl.uniform3fv(
      uniform(gl, cubes, "uBackground"),
      colours.stage.map((channel) => channel / OPAQUE),
    );
    gl.uniform3f(
      uniform(gl, cubes, "uFog"),
      camera.distance - FOG_HALF_DEPTH,
      camera.distance + FOG_HALF_DEPTH,
      FOG_STRENGTH,
    );
    gl.bindBuffer(gl.ARRAY_BUFFER, cubeShape);
    gl.enableVertexAttribArray(LOCATION.first);
    gl.vertexAttribPointer(LOCATION.first, XYZ, gl.FLOAT, false, CUBE_FLOATS * BYTES_PER_FLOAT, 0);
    gl.enableVertexAttribArray(LOCATION.second);
    gl.vertexAttribPointer(
      LOCATION.second,
      1,
      gl.FLOAT,
      false,
      CUBE_FLOATS * BYTES_PER_FLOAT,
      XYZ * BYTES_PER_FLOAT,
    );
    let calls = 0;
    const pass = (first: number, instances: number): void => {
      attribute(
        LOCATION.third,
        { buffer: instanceOffsets, normalised: false, size: XYZ, type: gl.UNSIGNED_SHORT },
        {
          divisor: 1,
          offset: first * XYZ * Uint16Array.BYTES_PER_ELEMENT,
        },
      );
      attribute(
        LOCATION.fourth,
        { buffer: instanceColours, normalised: true, size: CHANNELS, type: gl.UNSIGNED_BYTE },
        {
          divisor: 1,
          offset: first * CHANNELS,
        },
      );
      gl.drawArraysInstanced(gl.TRIANGLES, 0, CUBE_VERTICES, instances);
      calls += 1;
    };
    if (opaque > 0) {
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      pass(0, opaque);
    }
    if (count > opaque) {
      // Translucent cells blend over what is behind them and do not hide each other.
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      pass(opaque, count - opaque);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    resetAttributes();

    return calls;
  }

  function drawGlobe(
    matrix: Matrix4,
    sphere: Extract<SceneCells, { readonly kind: "globe" }>,
  ): number {
    gl.useProgram(globe.program);
    gl.uniformMatrix4fv(uniform(gl, globe, "uViewProjection"), false, matrix);
    gl.uniform1i(uniform(gl, globe, "uWidth"), Math.min(TEXTURE_ROW, sphere.values.length));
    gl.uniform1f(uniform(gl, globe, "uOutline"), GLOBE_OUTLINE);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, colourTexture);
    gl.uniform1i(uniform(gl, globe, "uColours"), 0);
    attribute(
      LOCATION.first,
      { buffer: globePositions, normalised: false, size: XYZ, type: gl.FLOAT },
      PER_VERTEX,
    );
    attribute(
      LOCATION.second,
      { buffer: globeCells, normalised: false, size: 1, type: gl.FLOAT },
      PER_VERTEX,
    );
    attribute(
      LOCATION.third,
      { buffer: globeRims, normalised: false, size: 1, type: gl.FLOAT },
      PER_VERTEX,
    );
    gl.enable(gl.CULL_FACE);
    gl.drawArrays(gl.TRIANGLES, 0, sphere.mesh.cells.length);
    gl.disable(gl.CULL_FACE);
    resetAttributes();

    return 1;
  }

  function drawTopopolis(
    matrix: Matrix4,
    topo: Extract<SceneCells, { readonly kind: "topopolis" }>,
  ): number {
    let calls = 0;
    if (topo.mesh.cells.length > 0 && topo.values.length > 0) {
      gl.useProgram(globe.program);
      gl.uniformMatrix4fv(uniform(gl, globe, "uViewProjection"), false, matrix);
      gl.uniform1i(
        uniform(gl, globe, "uWidth"),
        Math.min(TEXTURE_ROW, Math.max(1, topo.values.length)),
      );
      gl.uniform1f(uniform(gl, globe, "uOutline"), GLOBE_OUTLINE);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, colourTexture);
      gl.uniform1i(uniform(gl, globe, "uColours"), 0);
      attribute(
        LOCATION.first,
        { buffer: globePositions, normalised: false, size: XYZ, type: gl.FLOAT },
        PER_VERTEX,
      );
      attribute(
        LOCATION.second,
        { buffer: globeCells, normalised: false, size: 1, type: gl.FLOAT },
        PER_VERTEX,
      );
      attribute(
        LOCATION.third,
        { buffer: globeRims, normalised: false, size: 1, type: gl.FLOAT },
        PER_VERTEX,
      );
      gl.disable(gl.CULL_FACE);
      gl.drawArrays(gl.TRIANGLES, 0, topo.mesh.cells.length);
      resetAttributes();
      calls += 1;
    }

    return (
      calls +
      drawLines(
        matrix,
        { colours: structureLineColours, positions: structureLinePositions },
        structureLineVertices,
      )
    );
  }

  function drawPointBuffers(
    matrix: Matrix4,
    colours: SchemeColours,
    source: PointBuffers,
    count: number,
  ): number {
    if (count === 0) {
      return 0;
    }
    gl.useProgram(points.program);
    gl.uniformMatrix4fv(uniform(gl, points, "uViewProjection"), false, matrix);
    gl.uniform1f(uniform(gl, points, "uPointPixels"), POINT_PIXELS * window.devicePixelRatio);
    gl.uniform3fv(
      uniform(gl, points, "uOutline"),
      colours.ink.map((channel) => channel / OPAQUE),
    );
    attribute(
      LOCATION.first,
      { buffer: source.positions, normalised: false, size: XYZ, type: gl.FLOAT },
      PER_VERTEX,
    );
    attribute(
      LOCATION.second,
      { buffer: source.colours, normalised: true, size: CHANNELS, type: gl.UNSIGNED_BYTE },
      PER_VERTEX,
    );
    attribute(
      LOCATION.third,
      { buffer: source.sizes, normalised: false, size: 1, type: gl.FLOAT },
      PER_VERTEX,
    );
    gl.drawArrays(gl.POINTS, 0, count);
    resetAttributes();

    return 1;
  }

  function drawPoints(matrix: Matrix4, colours: SchemeColours): number {
    return drawPointBuffers(
      matrix,
      colours,
      { colours: pointColours, positions: pointPositions, sizes: pointSizes },
      agentCount,
    );
  }

  function frameLines(colours: SchemeColours): Lines {
    const frame: Lines = { colours: [], positions: [] };
    if (cells?.kind === "box") {
      const { corner, unit } = boxPlacement(cells.size);
      const far: Vector3 = [
        corner[0] + cells.size[0] * unit,
        corner[1] + cells.size[1] * unit,
        corner[2] + cells.size[2] * unit,
      ];
      boxEdges(frame, corner, far, rgbaBytes(colours.frame, OPAQUE));
      // A faint grid on the floor of the box (its low side along the second axis), in whole cells.
      const grid = rgbaBytes(colours.frame, Math.round(GRID_ALPHA * OPAQUE));
      const [across, , deep] = cells.size;
      const step = Math.max(1, Math.ceil(Math.max(across, deep) / GRID_SQUARES));
      for (let x = step; x < across; x += step) {
        const at = corner[0] + x * unit;
        pushLine(frame, [at, corner[1], corner[2]], [at, corner[1], far[2]], grid);
      }
      for (let z = step; z < deep; z += step) {
        const at = corner[2] + z * unit;
        pushLine(frame, [corner[0], corner[1], at], [far[0], corner[1], at], grid);
      }
    }

    return {
      colours: [...frame.colours, ...headings.colours],
      positions: [...frame.positions, ...headings.positions],
    };
  }

  function drawGizmo(camera: OrbitCamera, colours: SchemeColours): readonly GizmoLabel[] {
    const ratio = window.devicePixelRatio;
    const side = Math.round(GIZMO_PIXELS * ratio);
    const inset = Math.round(GIZMO_INSET * ratio);
    gl.viewport(inset, inset, side, side);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    const gizmo: OrbitCamera = { ...camera, distance: GIZMO_DISTANCE, target: [0, 0, 0] };
    const matrix = viewProjection(gizmo, 1);
    const axes: readonly Vector3[] = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
    const key = JSON.stringify(colours.axes);
    if (key !== gizmoKey) {
      const data: Lines = { colours: [], positions: [] };
      for (const [index, axis] of axes.entries()) {
        pushLine(data, [0, 0, 0], axis, rgbaBytes(colours.axes[index] ?? colours.frame, OPAQUE));
      }
      uploadLines({ colours: gizmoColours, positions: gizmoPositions }, data);
      gizmoKey = key;
    }
    drawLines(matrix, { colours: gizmoColours, positions: gizmoPositions }, axes.length * 2);
    const cssHeight = canvas.height / ratio;
    const labels: GizmoLabel[] = [];
    for (const [index, axis] of axes.entries()) {
      const tip = project(matrix, [
        axis[0] * GIZMO_LABEL_REACH,
        axis[1] * GIZMO_LABEL_REACH,
        axis[2] * GIZMO_LABEL_REACH,
      ]);
      if (tip !== undefined) {
        labels.push({
          text: String(index),
          x: GIZMO_INSET + (tip.x + 1) * HALF * GIZMO_PIXELS,
          y: cssHeight - GIZMO_INSET - (tip.y + 1) * HALF * GIZMO_PIXELS,
        });
      }
    }

    return labels;
  }

  function draw(
    camera: OrbitCamera,
    colours: SchemeColours,
  ): { readonly work: RenderWork; readonly labels: readonly GizmoLabel[] } {
    gl.bindVertexArray(vao);
    gl.viewport(0, 0, canvas.width, canvas.height);
    const [red, green, blue] = colours.stage.map((channel) => channel / OPAQUE);
    gl.clearColor(red ?? 0, green ?? 0, blue ?? 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    const matrix = viewProjection(camera, canvas.width / Math.max(1, canvas.height));
    let drawCalls = 0;
    let cellCount = 0;
    if (cells?.kind === "box") {
      drawCalls += drawBox(matrix, camera, colours, cells);
      cellCount = cells.instances.count;
    } else if (cells?.kind === "globe") {
      drawCalls += drawGlobe(matrix, cells);
      cellCount = cells.mesh.centres.length / XYZ;
    } else if (cells?.kind === "orbital") {
      drawCalls += drawLines(
        matrix,
        { colours: orbitalLineColours, positions: orbitalLinePositions },
        orbitalLineVertices,
      );
      drawCalls += drawPointBuffers(
        matrix,
        colours,
        {
          colours: orbitalPointColours,
          positions: orbitalPointPositions,
          sizes: orbitalPointSizes,
        },
        orbitalPointCount,
      );
      cellCount = orbitalPointCount;
    } else if (cells?.kind === "topopolis") {
      drawCalls += drawTopopolis(matrix, cells);
      cellCount = cells.values.length;
    }
    const key = `${String(linesVersion)} ${JSON.stringify(colours.frame)}`;
    if (key !== linesKey) {
      lineVertices = uploadLines(
        { colours: lineColours, positions: linePositions },
        frameLines(colours),
      );
      linesKey = key;
    }
    if (cells?.kind === "orbital") {
      // A body is a point with no solid surface to hide a mark, and a mote may stand on one, so the agents and their headings are drawn over the bodies. The next draw enables the test again.
      gl.disable(gl.DEPTH_TEST);
    }
    drawCalls += drawLines(
      matrix,
      { colours: lineColours, positions: linePositions },
      lineVertices,
    );
    drawCalls += drawPoints(matrix, colours);
    const labels = cells?.kind === "box" ? drawGizmo(camera, colours) : [];
    drawCalls += labels.length > 0 ? 1 : 0;
    const work = { agents: agentCount, bytesUploaded: pendingBytes, cells: cellCount, drawCalls };
    pendingBytes = 0;

    return { labels, work };
  }

  function dispose(): void {
    for (const buffer of buffers) {
      gl.deleteBuffer(buffer);
    }
    gl.deleteTexture(colourTexture);
    gl.deleteVertexArray(vao);
    for (const shader of [cubes, globe, lines, points]) {
      gl.deleteProgram(shader.program);
    }
  }

  return { dispose, draw, setAgents, setCells };
}
