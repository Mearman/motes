import type { Values } from "@mearman/motes-wasm";
import type { PythonDigestRequest, PythonDigestResult } from "./python.ts";

/** The stage's run a program is checked against. */
export interface CheckedStage {
  readonly seed: number;
  /** The tick to compare at. */
  readonly tick: number;
  /** The value of each parameter the stage's world was built with. */
  readonly values: Values;
  /**
   * The digest of the stage's world at a tick.
   * @param tick - The tick.
   * @returns The digest, or a rejection when the stage no longer has that world.
   */
  readonly digestAt: (tick: number) => Promise<string>;
}

/** What a check finds: the worlds are identical at the stage's tick, the first tick they differ at, or why one of them gave no world. */
export type PythonCheckResult =
  | {
      readonly type: "differs";
      readonly tick: number;
      readonly python: string;
      readonly stage: string;
    }
  | { readonly type: "failed"; readonly message: string; readonly line?: number | undefined }
  | { readonly type: "identical"; readonly tick: number; readonly digest: string };

/** The digests of the two worlds at a tick. */
interface Compared {
  readonly tick: number;
  readonly python: string;
  readonly stage: string;
}

/** The exception the Python model raised, with its line. */
class Raised extends Error {
  readonly line: number | undefined;

  /**
   * Records an exception.
   * @param message - What it says.
   * @param line - The line of the model it points at, or undefined when it points at none.
   */
  constructor(message: string, line: number | undefined) {
    super(message);
    this.line = line;
  }
}

/** The tick before the first, at which nothing differs yet since there is no world. */
const BEFORE_THE_FIRST = -1;

/**
 * Checks a Python program against the stage: it is run at the stage's seed and values to the stage's tick and the digests of the two snapshots compared. When they differ, the tick they part at is found by bisection: they differ there and are identical the tick before. It is the first such tick unless the two parted earlier and met again, which bisection does not see.
 * @param source - The Python program.
 * @param stage - The stage's run.
 * @param digestIn - Runs a Python program to a tick and gives the digest there.
 * @returns What it finds.
 */
export async function checkInPython(
  source: string,
  stage: CheckedStage,
  digestIn: (request: PythonDigestRequest) => Promise<PythonDigestResult>,
): Promise<PythonCheckResult> {
  const { seed, tick: last, values } = stage;
  const comparedAt = async (tick: number): Promise<Compared> => {
    const [python, onStage] = await Promise.all([
      digestIn({ seed, source, tick, values }),
      stage.digestAt(tick),
    ]);
    if (python.type === "failed") {
      throw new Raised(python.message, python.line);
    }

    return { python: python.digest, stage: onStage, tick };
  };
  const firstOf = async (alike: number, apart: Compared): Promise<Compared> => {
    if (apart.tick - alike === 1) {
      return apart;
    }
    const middle = await comparedAt(Math.floor((alike + apart.tick) / 2));

    return middle.python === middle.stage ? firstOf(middle.tick, apart) : firstOf(alike, middle);
  };
  try {
    const compared = await comparedAt(last);
    if (compared.python === compared.stage) {
      return { digest: compared.python, tick: last, type: "identical" };
    }

    return { ...(await firstOf(BEFORE_THE_FIRST, compared)), type: "differs" };
  } catch (error) {
    return {
      line: error instanceof Raised ? error.line : undefined,
      message: error instanceof Error ? error.message : String(error),
      type: "failed",
    };
  }
}
