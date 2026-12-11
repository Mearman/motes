import type { ReactElement } from "react";
import { createRng } from "@mearman/motes";

/** The seed of the sample draw shown by the shell. */
const SAMPLE_SEED = 1;

/**
 * The application shell.
 * @returns The page content.
 */
export function App(): ReactElement {
  const rng = createRng(SAMPLE_SEED);

  return (
    <main>
      <h1>motes</h1>
      <p>
        Agent-based modelling with blocks or TypeScript. First draw of seed {SAMPLE_SEED}:{" "}
        {rng.nextU32()}
      </p>
    </main>
  );
}
