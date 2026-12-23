import type {
  AgentData,
  LayerData,
  Metrics,
  ModelDefinition,
  ModelWorld,
  OrbitalFrame,
  SegmentFrame,
  SpaceDescription,
  Stroke,
  Values,
} from "@mearman/motes-wasm";
import type { PyodideAPI } from "pyodide";
import type { PyCallable, PyProxy } from "pyodide/ffi";
import type { LoadedProgram } from "./printed-model.ts";
import { failureOf, MODEL_FILE, MODULE } from "./python-module.ts";

/**
 * The Python side of a model world: one function that calls the others by name, each of which gives the page plain JavaScript data, so the only Python objects the page holds are a program's module and its worlds. The numbers of a layer cross as typed arrays.
 */
const BRIDGE = `
import json, sys, types
from array import array
from js import Object
from pyodide.ffi import to_js

def reals(data, *names):
    return {**data, **{name: array("d", data[name]) for name in names}}

def load(source):
    # The module is listed while it runs, since a dataclass it declares looks itself up there.
    module = types.ModuleType(${JSON.stringify(MODULE)})
    sys.modules[module.__name__] = module
    exec(compile(source, ${JSON.stringify(MODEL_FILE)}, "exec"), module.__dict__)
    return module

def declares(module, name):
    return callable(getattr(module, name, None))

def definition(module):
    return module.definition()

def build(module, seed, values):
    # A program that declares no parameters may write its build with the seed alone.
    chosen = json.loads(values)
    return module.build(seed, chosen) if chosen else module.build(seed)

def about(world):
    return {
        "agentLayers": world.agent_layers,
        "id": world.id,
        "layers": world.layers,
        "seed": world.seed,
        "tierCount": world.tier_count,
        "values": world.values,
    }

def tick(world):
    return world.tick

def run(world, ticks):
    world.run(ticks)

def metrics(world):
    return world.metrics()

def serialise(world):
    return world.serialise()

def restore(world, snapshot):
    world.restore(snapshot.to_bytes())

def space(world):
    return reals(world.space(), "centres")

def tier_space(world, tier):
    return reals(world.tier_space(tier), "centres")

def orbital(world):
    return world.orbital_frame()

def segment(world, index, layer, kind):
    return world.segment_frame(index, layer, kind)

def segment_cell(world, index, layer, cell, kind):
    return world.inspect_segment_cell(index, layer, cell, kind)

def containing(world, point):
    return world.cell_containing(point.to_py())

def centre(world, cell):
    return world.centre_of(cell)

def layer(world, kind, field):
    return reals(world.layer(kind, field), "values", "positions")

def agents(world, index):
    data = reals(world.agents(index), "positions", "colour", "size", "heading")
    return {**data, "slots": array("I", data["slots"])}

def strokes(world):
    return [
        {
            "colour": stroke.colour,
            "end": stroke.end,
            "mote": stroke.mote,
            "start": stroke.start,
            "tick": stroke.tick,
            "width": stroke.width,
        }
        for stroke in world.strokes()
    ]

def close(world):
    world.close()

def call(name, *given):
    result = globals()[name](*given)
    # A module and a world stay in Python, and the page holds them by reference.
    return result if name in ("load", "build") else to_js(result, dict_converter=Object.fromEntries)
`;

type Shape = Readonly<Record<string, unknown>>;

function isShape(value: unknown): value is Shape {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

function isNumber(value: unknown): value is number {
  return typeof value === "number";
}

function isBytes(value: unknown): value is Uint8Array {
  return value instanceof Uint8Array;
}

function isDefinition(value: unknown): value is ModelDefinition {
  return isShape(value) && typeof value.id === "string" && isShape(value.parameters);
}

/** What a world says of itself once, when it is built. */
type About = Pick<ModelWorld, "agentLayers" | "id" | "layers" | "seed" | "values"> & {
  readonly tierCount: number;
};

function isAbout(value: unknown): value is About {
  return isShape(value) && Array.isArray(value.layers) && Array.isArray(value.agentLayers);
}

function isMetrics(value: unknown): value is Metrics {
  return isShape(value) && Object.values(value).every(isNumber);
}

function isSpace(value: unknown): value is SpaceDescription {
  return isShape(value) && value.centres instanceof Float64Array && isShape(value.spaceKind);
}

function isLayerData(value: unknown): value is LayerData {
  return isShape(value) && value.values instanceof Float64Array && Array.isArray(value.slots);
}

function isAgentData(value: unknown): value is AgentData {
  return isShape(value) && value.slots instanceof Uint32Array;
}

function isStrokes(value: unknown): value is readonly Stroke[] {
  return Array.isArray(value);
}

function isOrbitalFrame(value: unknown): value is OrbitalFrame | undefined {
  return value === undefined || (isShape(value) && Array.isArray(value.bodies));
}

function isSegmentFrame(value: unknown): value is SegmentFrame | undefined {
  return value === undefined || (isShape(value) && Array.isArray(value.values));
}

function isCell(value: unknown): value is number | undefined {
  return value === undefined || isNumber(value);
}

function isPlace(value: unknown): value is readonly number[] {
  return Array.isArray(value) && value.every(isNumber);
}

function isNothing(value: unknown): value is undefined {
  return value === undefined;
}

/**
 * An exception of the model as the page reports it: its last line, with the line of the model it was raised on.
 * @param error - What calling Python threw.
 * @returns The error.
 */
function raised(error: unknown): Error {
  const { line, message } = failureOf(error);

  return new Error(line === undefined ? message : `${message} (line ${String(line)})`, {
    cause: error,
  });
}

/**
 * Loads models written in Python with the model API in a Pyodide that has the motes engine, giving worlds with the surface of the TypeScript model API's, so the stage and the experiments run either alike.
 * @param pyodide - A Pyodide with the motes wheel installed.
 * @returns Loads a program, as `loadProgram` loads a TypeScript one: it throws what the program raised, naming its line, or when it defines no `build`.
 */
export function createPythonPrograms(pyodide: PyodideAPI): (source: string) => LoadedProgram {
  const isProxy = (value: unknown): value is PyProxy => value instanceof pyodide.ffi.PyProxy;
  // The bridge has a namespace of its own, so its names never meet those of the code pages run.
  const bridge: unknown = pyodide.runPython(
    `exec(${JSON.stringify(BRIDGE)}, _motes_bridge := {}) or _motes_bridge["call"]`,
  );
  const isCallable = (value: unknown): value is PyCallable =>
    value instanceof pyodide.ffi.PyCallable;
  if (!isCallable(bridge)) {
    throw new TypeError("the Python bridge is not a function");
  }
  const ask = <T>(
    is: (value: unknown) => value is T,
    name: string,
    ...given: readonly unknown[]
  ): T => {
    let result: unknown;
    try {
      result = bridge(name, ...given);
    } catch (error) {
      throw raised(error);
    }
    if (!is(result)) {
      throw new TypeError(`the Python model's ${name} is not what the page reads`);
    }

    return result;
  };
  const worldOf = (world: PyProxy): ModelWorld => {
    const { agentLayers, id, layers, seed, tierCount, values } = ask(isAbout, "about", world);
    const run = (ticks: number): void => {
      ask(isNothing, "run", world, ticks);
    };
    const layerData = (kind: string, field: string): LayerData =>
      ask(isLayerData, "layer", world, kind, field);

    return {
      agentData: (index) => ask(isAgentData, "agents", world, index),
      agentLayers,
      cellContaining: (point) => ask(isCell, "containing", world, point),
      centreOf: (cell) => ask(isPlace, "centre", world, cell),
      id,
      inspectSegmentCell: (segment, layer, cell, kind) =>
        ask(isNumber, "segment_cell", world, segment, layer, cell, kind),
      layerBytes: (kind, field) => Uint8Array.from(layerData(kind, field).values),
      layerData,
      layers,
      metrics: () => ask(isMetrics, "metrics", world),
      orbitalFrame: () => ask(isOrbitalFrame, "orbital", world),
      restore: (bytes) => {
        ask(isNothing, "restore", world, bytes);
      },
      run,
      seed,
      segmentFrame: (segment, layer, kind) =>
        ask(isSegmentFrame, "segment", world, segment, layer, kind),
      serialise: () => ask(isBytes, "serialise", world),
      space: () => ask(isSpace, "space", world),
      step: (ticks = 1) => {
        run(ticks);
      },
      strokes: () => ask(isStrokes, "strokes", world),
      [Symbol.dispose]: () => {
        ask(isNothing, "close", world);
        world.destroy();
      },
      get tick() {
        return ask(isNumber, "tick", world);
      },
      tierCount: () => tierCount,
      tierSpace: (tier) => ask(isSpace, "tier_space", world, tier),
      values,
    };
  };

  return (source) => {
    const module = ask(isProxy, "load", source);
    if (!ask(isBoolean, "declares", module, "build")) {
      throw new Error("the program defines no build");
    }

    return {
      build: (seed: number, values: Values = {}) =>
        worldOf(ask(isProxy, "build", module, seed, JSON.stringify(values))),
      definition: ask(isBoolean, "declares", module, "definition")
        ? () => ask(isDefinition, "definition", module)
        : undefined,
    };
  };
}
