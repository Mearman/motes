import { isShownAt, moteIdentity } from "@mearman/motes-wasm";
import type { ModelWorld, ShownCell } from "@mearman/motes-wasm";
import type { Trace, TracedStep, TracedVisit } from "@mearman/motes/web";
import { loadTracedProgram } from "./printed-model.ts";
import type { Probes } from "./traced-program.ts";

/** The most steps an answer holds, so a rule that loops over a whole world is not listed for ever; the rest are counted. */
export const MOST_STEPS = 1000;
/** The most entries of a list a value names, the rest being counted. */
const MOST_ENTRIES = 8;

/** What the page says of a trace asked for with no cell to follow. */
export const NOTHING_INSPECTED = "No cell of the model on the stage is picked.";

/** The world a rule is traced in: the stage's, at the tick before the one computed. */
export interface TracedWorld {
  readonly seed: ModelWorld["seed"];
  readonly values: ModelWorld["values"];
  /** The world's snapshot. */
  readonly snapshot: Uint8Array;
}

function isIterable(value: unknown): value is Iterable<unknown> {
  return typeof value === "object" && value !== null && Symbol.iterator in value;
}

/**
 * What an expression gave, as text: a number in full, a mote by its kind and slot, and a list or a position by its entries.
 * @param value - The value.
 * @returns The text.
 */
export function valueText(value: unknown): string {
  const mote = moteIdentity(value);
  if (mote !== undefined) {
    return `${mote.kind} ${String(mote.slot)}`;
  }
  if (isIterable(value)) {
    const entries = [...value];
    const shown = entries.slice(0, MOST_ENTRIES).map(valueText);
    const more = entries.length - shown.length;

    return `[${[...shown, ...(more === 0 ? [] : [`${String(more)} more`])].join(", ")}]`;
  }

  return String(value);
}

/** The listener of a traced program that keeps the visits to the motes in one cell. */
interface Recorder {
  readonly probes: Probes;
  /** What it has heard so far. */
  readonly heard: () => Pick<
    Extract<Trace, { outcome: "traced" }>,
    "omitted" | "visited" | "visits"
  >;
}

/**
 * Makes the listener.
 * @param cell - The cell.
 * @returns The listener.
 */
function recorderAt(cell: ShownCell): Recorder {
  const visits: TracedVisit[] = [];
  /** The steps of the visit being made to a mote in the cell, or undefined outside one. */
  let steps: TracedStep[] | undefined;
  let visited = 0;
  let kept = 0;
  let omitted = 0;
  const keep = (step: TracedStep): void => {
    if (kept === MOST_STEPS) {
      omitted += 1;
    } else {
      kept += 1;
      steps?.push(step);
    }
  };

  return {
    heard: () => ({ omitted, visited, visits }),
    probes: {
      enter: (mote) => {
        const identity = moteIdentity(mote);
        visited += 1;
        if (identity !== undefined && isShownAt(mote, cell)) {
          steps = [];
          visits.push({ ...identity, steps });
        }
      },
      exit: () => {
        steps = undefined;
      },
      expression: (probe, value) => {
        if (steps !== undefined) {
          keep({ probe, value: valueText(value) });
        }
      },
      statement: (probe) => {
        if (steps !== undefined) {
          keep({ probe });
        }
      },
    },
  };
}

/**
 * Traces a rule over the tick after a world's: the traced program builds a world of its own, which takes the snapshot and computes the one tick, so the world the snapshot is of is untouched.
 * @param program - The traced program (`tracedProgram`).
 * @param world - The world.
 * @param cell - The cell whose motes are followed.
 * @returns What the rule did for each mote there, or as much of it as came before the tick failed.
 */
export async function traceStep(
  program: string,
  world: TracedWorld,
  cell: ShownCell,
): Promise<Trace> {
  const { build, listen } = await loadTracedProgram(program);
  const { heard, probes } = recorderAt(cell);
  // The setup may call a routine whose steps are told, so the listener is there before the world is built.
  listen(probes);
  using traced = build(world.seed, world.values);
  traced.restore(world.snapshot);
  const { tick } = traced;
  let failure: string | undefined;
  try {
    traced.step();
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }

  return { ...heard(), outcome: "traced", tick, ...(failure === undefined ? {} : { failure }) };
}
